import csv
import io
import json
import time
from datetime import datetime, timedelta, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse

from app.core.config import settings
from app.core.database import get_db
from app.core.logging_system import record_audit_log
from app.core.security import CurrentUser, get_client_ip, require_admin

router = APIRouter(prefix="/api/logs", tags=["logs"])

_START_TIME = time.time()


@router.get("/overview")
async def logs_overview(_: CurrentUser = Depends(require_admin)):
    since_24h = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    async with get_db() as db:
        access_total = (await (await db.execute("SELECT COUNT(*) FROM access_logs")).fetchone())[0]
        access_24h = (
            await (
                await db.execute("SELECT COUNT(*) FROM access_logs WHERE created_at >= ?", (since_24h,))
            ).fetchone()
        )[0]
        error_24h = (
            await (
                await db.execute(
                    "SELECT COUNT(*) FROM access_logs WHERE created_at >= ? AND status_code >= 400",
                    (since_24h,),
                )
            ).fetchone()
        )[0]
        avg_latency = (
            await (
                await db.execute(
                    "SELECT AVG(duration_ms) FROM access_logs WHERE created_at >= ?", (since_24h,)
                )
            ).fetchone()
        )[0] or 0.0
        audit_total = (await (await db.execute("SELECT COUNT(*) FROM audit_logs")).fetchone())[0]
        audit_24h = (
            await (
                await db.execute("SELECT COUNT(*) FROM audit_logs WHERE created_at >= ?", (since_24h,))
            ).fetchone()
        )[0]
        sys_warn_err = (
            await (
                await db.execute(
                    "SELECT COUNT(*) FROM system_logs WHERE level IN ('WARNING', 'ERROR', 'CRITICAL')"
                )
            ).fetchone()
        )[0]
        models_count = (await (await db.execute("SELECT COUNT(*) FROM model_configs")).fetchone())[0]
        kb_count = (await (await db.execute("SELECT COUNT(*) FROM knowledge_bases")).fetchone())[0]
        conv_count = (await (await db.execute("SELECT COUNT(*) FROM conversations")).fetchone())[0]
        msg_count = (await (await db.execute("SELECT COUNT(*) FROM messages")).fetchone())[0]

    db_size = settings.DB_PATH.stat().st_size if settings.DB_PATH.exists() else 0
    logs_size = sum(
        p.stat().st_size for p in settings.LOGS_DIR.glob("*") if p.is_file()
    ) if settings.LOGS_DIR.exists() else 0

    return {
        "uptime_seconds": int(time.time() - _START_TIME),
        "access_total": access_total,
        "access_24h": access_24h,
        "error_24h": error_24h,
        "avg_latency_ms": round(float(avg_latency), 1),
        "audit_total": audit_total,
        "audit_24h": audit_24h,
        "sys_warn_err": sys_warn_err,
        "models_count": models_count,
        "kb_count": kb_count,
        "conv_count": conv_count,
        "msg_count": msg_count,
        "db_size_bytes": db_size,
        "logs_size_bytes": logs_size,
    }


@router.get("/access")
async def list_access_logs(
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=200),
    method: str = "",
    status_code: Optional[int] = None,
    keyword: str = "",
    _: CurrentUser = Depends(require_admin),
):
    clauses = []
    params = []
    if method.strip():
        clauses.append("method = ?")
        params.append(method.strip().upper())
    if status_code is not None:
        if status_code == 400:
            clauses.append("status_code >= 400")
        elif status_code == 200:
            clauses.append("status_code < 400")
        else:
            clauses.append("status_code = ?")
            params.append(status_code)
    if keyword.strip():
        kw = f"%{keyword.strip()}%"
        clauses.append("(path LIKE ? OR username LIKE ? OR ip LIKE ? OR request_id LIKE ?)")
        params.extend([kw, kw, kw, kw])

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    offset = (page - 1) * page_size

    async with get_db() as db:
        total = (await (await db.execute(f"SELECT COUNT(*) FROM access_logs {where}", params)).fetchone())[0]
        cursor = await db.execute(
            f"SELECT * FROM access_logs {where} ORDER BY created_at DESC LIMIT ? OFFSET ?",
            params + [page_size, offset],
        )
        rows = await cursor.fetchall()

    return {"total": total, "page": page, "page_size": page_size, "items": [dict(r) for r in rows]}


@router.get("/audit")
async def list_audit_logs(
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=200),
    action: str = "",
    resource_type: str = "",
    keyword: str = "",
    _: CurrentUser = Depends(require_admin),
):
    clauses = []
    params = []
    if action.strip():
        clauses.append("action LIKE ?")
        params.append(f"%{action.strip()}%")
    if resource_type.strip():
        clauses.append("resource_type = ?")
        params.append(resource_type.strip())
    if keyword.strip():
        kw = f"%{keyword.strip()}%"
        clauses.append("(summary LIKE ? OR username LIKE ? OR action LIKE ? OR ip LIKE ?)")
        params.extend([kw, kw, kw, kw])

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    offset = (page - 1) * page_size

    async with get_db() as db:
        total = (await (await db.execute(f"SELECT COUNT(*) FROM audit_logs {where}", params)).fetchone())[0]
        cursor = await db.execute(
            f"SELECT * FROM audit_logs {where} ORDER BY created_at DESC LIMIT ? OFFSET ?",
            params + [page_size, offset],
        )
        rows = await cursor.fetchall()

    items = []
    for r in rows:
        item = dict(r)
        try:
            item["detail"] = json.loads(item["detail"] or "{}")
        except json.JSONDecodeError:
            item["detail"] = {}
        items.append(item)
    return {"total": total, "page": page, "page_size": page_size, "items": items}


@router.get("/system")
async def list_system_logs(
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=200),
    level: str = "",
    keyword: str = "",
    _: CurrentUser = Depends(require_admin),
):
    clauses = []
    params = []
    if level.strip():
        clauses.append("level = ?")
        params.append(level.strip().upper())
    if keyword.strip():
        kw = f"%{keyword.strip()}%"
        clauses.append("(message LIKE ? OR logger_name LIKE ? OR module LIKE ?)")
        params.extend([kw, kw, kw])

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    offset = (page - 1) * page_size

    async with get_db() as db:
        total = (await (await db.execute(f"SELECT COUNT(*) FROM system_logs {where}", params)).fetchone())[0]
        cursor = await db.execute(
            f"SELECT * FROM system_logs {where} ORDER BY created_at DESC LIMIT ? OFFSET ?",
            params + [page_size, offset],
        )
        rows = await cursor.fetchall()

    return {"total": total, "page": page, "page_size": page_size, "items": [dict(r) for r in rows]}


@router.get("/export/{log_type}")
async def export_logs_csv(log_type: str, _: CurrentUser = Depends(require_admin)):
    table_map = {
        "access": (
            "access_logs",
            ["created_at", "request_id", "username", "method", "path", "status_code", "duration_ms", "ip", "user_agent"],
        ),
        "audit": (
            "audit_logs",
            ["created_at", "username", "action", "resource_type", "resource_id", "summary", "status", "ip"],
        ),
        "system": (
            "system_logs",
            ["created_at", "level", "logger_name", "module", "message"],
        ),
    }
    if log_type not in table_map:
        raise HTTPException(status_code=400, detail="不支持的日志类型")

    table, cols = table_map[log_type]
    async with get_db() as db:
        cursor = await db.execute(
            f"SELECT {', '.join(cols)} FROM {table} ORDER BY created_at DESC LIMIT 5000"
        )
        rows = await cursor.fetchall()

    buf = io.StringIO()
    buf.write("\ufeff")  # UTF-8 BOM for Excel
    writer = csv.writer(buf)
    writer.writerow(cols)
    for r in rows:
        writer.writerow([r[c] for c in cols])
    buf.seek(0)

    filename = f"al_{log_type}_logs_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.delete("/cleanup")
async def cleanup_logs(
    request: Request,
    days: int = Query(default=30, ge=0, le=3650),
    admin: CurrentUser = Depends(require_admin),
):
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    async with get_db() as db:
        c1 = await db.execute("DELETE FROM access_logs WHERE created_at < ?", (cutoff,))
        c2 = await db.execute("DELETE FROM audit_logs WHERE created_at < ?", (cutoff,))
        c3 = await db.execute("DELETE FROM system_logs WHERE created_at < ?", (cutoff,))
        await db.commit()
        deleted = {
            "access_logs": c1.rowcount or 0,
            "audit_logs": c2.rowcount or 0,
            "system_logs": c3.rowcount or 0,
        }

    await record_audit_log(
        action="logs.cleanup",
        resource_type="logs",
        summary=f"清理 {days} 天前的历史日志",
        detail=deleted,
        user_id=admin.id,
        username=admin.username,
        ip=get_client_ip(request),
    )
    return {"days": days, "deleted": deleted}
