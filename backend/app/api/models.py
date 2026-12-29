import uuid
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from app.core.database import get_db
from app.core.logging_system import record_audit_log
from app.core.security import CurrentUser, get_client_ip, get_current_user
from app.providers import create_provider
from app.providers.base import ModelRuntimeConfig

router = APIRouter(prefix="/api/models", tags=["models"])


class ModelConfigCreate(BaseModel):
    name: str
    provider: str  # 'openai' | 'gemini' | 'ollama'
    model_id: str
    base_url: str = ""
    api_key: str = ""
    temperature: float = 0.7
    max_tokens: int = 4096
    is_default: bool = False


class ModelConfigUpdate(BaseModel):
    name: Optional[str] = None
    provider: Optional[str] = None
    model_id: Optional[str] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None
    temperature: Optional[float] = None
    max_tokens: Optional[int] = None
    is_default: Optional[bool] = None


def _mask_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 8:
        return "****"
    return f"{key[:4]}****{key[-4:]}"


@router.get("")
async def list_models():
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM model_configs ORDER BY is_default DESC, created_at DESC"
        )
        rows = await cursor.fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item["has_api_key"] = bool(item["api_key"])
            item["api_key_masked"] = _mask_key(item["api_key"])
            del item["api_key"]
            item["is_default"] = bool(item["is_default"])
            result.append(item)
        return result


@router.post("")
async def create_model(
    payload: ModelConfigCreate,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    model_uuid = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    async with get_db() as db:
        if payload.is_default:
            await db.execute("UPDATE model_configs SET is_default = 0")
        await db.execute(
            """
            INSERT INTO model_configs
            (id, name, provider, model_id, base_url, api_key, temperature, max_tokens, is_default, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                model_uuid,
                payload.name,
                payload.provider.lower(),
                payload.model_id,
                payload.base_url,
                payload.api_key,
                payload.temperature,
                payload.max_tokens,
                1 if payload.is_default else 0,
                now,
            ),
        )
        await db.commit()

    await record_audit_log(
        action="model.create",
        resource_type="model_config",
        resource_id=model_uuid,
        summary=f"新增模型配置: {payload.name} ({payload.provider}/{payload.model_id})",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": model_uuid, "status": "created"}


@router.put("/{model_uuid}")
async def update_model(
    model_uuid: str,
    payload: ModelConfigUpdate,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    allowed_fields = {
        "name",
        "provider",
        "model_id",
        "base_url",
        "api_key",
        "temperature",
        "max_tokens",
        "is_default",
    }
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM model_configs WHERE id = ?", (model_uuid,))
        existing = await cursor.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Model config not found")

        updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if k in allowed_fields}
        if updates.get("is_default"):
            await db.execute("UPDATE model_configs SET is_default = 0")
        if "is_default" in updates:
            updates["is_default"] = 1 if updates["is_default"] else 0
        if "provider" in updates and updates["provider"]:
            updates["provider"] = updates["provider"].lower()
        if "api_key" in updates and updates["api_key"] == "":
            del updates["api_key"]

        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
            values = list(updates.values()) + [model_uuid]
            await db.execute(f"UPDATE model_configs SET {set_clause} WHERE id = ?", values)
            await db.commit()

    await record_audit_log(
        action="model.update",
        resource_type="model_config",
        resource_id=model_uuid,
        summary=f"更新模型配置: {existing['name']}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": model_uuid, "status": "updated"}


@router.delete("/{model_uuid}")
async def delete_model(
    model_uuid: str,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    async with get_db() as db:
        await db.execute("DELETE FROM model_configs WHERE id = ?", (model_uuid,))
        await db.commit()
    await record_audit_log(
        action="model.delete",
        resource_type="model_config",
        resource_id=model_uuid,
        summary=f"删除模型配置: {model_uuid}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": model_uuid, "status": "deleted"}


@router.post("/{model_uuid}/test")
async def test_model_connection(
    model_uuid: str,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM model_configs WHERE id = ?", (model_uuid,))
        row = await cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Model config not found")

    cfg = ModelRuntimeConfig(
        provider=row["provider"],
        model_id=row["model_id"],
        base_url=row["base_url"],
        api_key=row["api_key"],
        temperature=row["temperature"],
        max_tokens=row["max_tokens"],
    )
    provider = create_provider(cfg)
    ok, message = await provider.test_connection()
    await record_audit_log(
        action="model.test",
        resource_type="model_config",
        resource_id=model_uuid,
        summary=f"测试模型连接: {row['name']} ({'成功' if ok else '失败'})",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
        status="success" if ok else "failed",
    )
    return {"ok": ok, "message": message}
