import asyncio
import json
import logging
import uuid
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from typing import Any, Dict, Optional

from app.core.config import settings
from app.core.database import get_db

_LOGGING_INITIALIZED = False


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _build_json_file_handler(filename: str) -> RotatingFileHandler:
    settings.LOGS_DIR.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(
        settings.LOGS_DIR / filename,
        maxBytes=10 * 1024 * 1024,  # 10 MB per file
        backupCount=5,
        encoding="utf-8",
    )
    handler.setFormatter(logging.Formatter("%(message)s"))
    return handler


_app_file_logger = logging.getLogger("al.file.app")
_access_file_logger = logging.getLogger("al.file.access")
_audit_file_logger = logging.getLogger("al.file.audit")


def _safe_schedule(coro_factory) -> None:
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(coro_factory())
    except RuntimeError:
        pass


class _SQLiteSystemLogHandler(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        if record.name.startswith("al.file.") or record.name.startswith("aiosqlite"):
            return
        message = self.format(record)
        payload = {
            "time": _utc_now(),
            "level": record.levelname,
            "logger": record.name,
            "module": f"{record.module}:{record.lineno}",
            "message": message,
        }
        _app_file_logger.info(json.dumps(payload, ensure_ascii=False))
        if record.levelno >= logging.INFO:
            level = record.levelname
            logger_name = record.name
            module = f"{record.module}:{record.lineno}"
            _safe_schedule(
                lambda: write_system_log(
                    level=level,
                    logger_name=logger_name,
                    message=message[:4000],
                    module=module,
                )
            )


def setup_logging() -> None:
    global _LOGGING_INITIALIZED
    if _LOGGING_INITIALIZED:
        return

    level = getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO)

    for logger_obj, fname in (
        (_app_file_logger, "app.log"),
        (_access_file_logger, "access.log"),
        (_audit_file_logger, "audit.log"),
    ):
        logger_obj.setLevel(logging.INFO)
        logger_obj.propagate = False
        if not logger_obj.handlers:
            logger_obj.addHandler(_build_json_file_handler(fname))

    root_logger = logging.getLogger()
    root_logger.setLevel(level)

    if not any(isinstance(h, _SQLiteSystemLogHandler) for h in root_logger.handlers):
        db_handler = _SQLiteSystemLogHandler()
        db_handler.setLevel(level)
        db_handler.setFormatter(logging.Formatter("%(message)s"))
        root_logger.addHandler(db_handler)

    if not any(isinstance(h, logging.StreamHandler) and not isinstance(h, _SQLiteSystemLogHandler) and not isinstance(h, RotatingFileHandler) for h in root_logger.handlers):
        console = logging.StreamHandler()
        console.setLevel(level)
        console.setFormatter(
            logging.Formatter("[%(asctime)s] %(levelname)s %(name)s: %(message)s")
        )
        root_logger.addHandler(console)

    _LOGGING_INITIALIZED = True


async def write_system_log(
    level: str,
    logger_name: str,
    message: str,
    module: str = "",
    extra: Optional[Dict[str, Any]] = None,
) -> None:
    try:
        async with get_db() as db:
            await db.execute(
                """
                INSERT INTO system_logs (id, level, logger_name, message, module, extra, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    level.upper(),
                    logger_name,
                    message[:4000],
                    module,
                    json.dumps(extra or {}, ensure_ascii=False),
                    _utc_now(),
                ),
            )
            await db.commit()
    except Exception:
        # 避免日志写入失败造成递归异常
        pass


async def write_access_log(
    *,
    request_id: str,
    user_id: str = "",
    username: str = "",
    method: str,
    path: str,
    query: str = "",
    status_code: int,
    duration_ms: float,
    ip: str = "",
    user_agent: str = "",
) -> None:
    now = _utc_now()
    entry = {
        "time": now,
        "request_id": request_id,
        "user_id": user_id,
        "username": username,
        "method": method,
        "path": path,
        "query": query,
        "status_code": status_code,
        "duration_ms": round(duration_ms, 2),
        "ip": ip,
        "user_agent": user_agent[:300],
    }
    _access_file_logger.info(json.dumps(entry, ensure_ascii=False))
    try:
        async with get_db() as db:
            await db.execute(
                """
                INSERT INTO access_logs
                (id, request_id, user_id, username, method, path, query, status_code, duration_ms, ip, user_agent, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    request_id,
                    user_id,
                    username,
                    method,
                    path,
                    query[:500],
                    status_code,
                    round(duration_ms, 2),
                    ip,
                    user_agent[:300],
                    now,
                ),
            )
            await db.commit()
    except Exception:
        pass


async def record_audit_log(
    *,
    action: str,
    resource_type: str,
    summary: str,
    resource_id: str = "",
    user_id: str = "",
    username: str = "",
    detail: Optional[Dict[str, Any]] = None,
    ip: str = "",
    status: str = "success",
) -> None:
    now = _utc_now()
    entry = {
        "time": now,
        "user_id": user_id,
        "username": username,
        "action": action,
        "resource_type": resource_type,
        "resource_id": resource_id,
        "summary": summary,
        "detail": detail or {},
        "ip": ip,
        "status": status,
    }
    _audit_file_logger.info(json.dumps(entry, ensure_ascii=False))
    try:
        async with get_db() as db:
            await db.execute(
                """
                INSERT INTO audit_logs
                (id, user_id, username, action, resource_type, resource_id, summary, detail, ip, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    user_id,
                    username,
                    action,
                    resource_type,
                    resource_id,
                    summary[:500],
                    json.dumps(detail or {}, ensure_ascii=False)[:4000],
                    ip,
                    status,
                    now,
                ),
            )
            await db.commit()
    except Exception:
        pass
