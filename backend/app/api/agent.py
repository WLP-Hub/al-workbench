import json
from pathlib import Path
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.agent.runner import run_agent_loop
from app.api.workspace import _ensure_allowed_path
from app.core.config import settings
from app.core.database import get_db
from app.core.logging_system import record_audit_log
from app.core.security import CurrentUser, get_client_ip, get_current_user
from app.providers.base import ModelRuntimeConfig

router = APIRouter(prefix="/api/agent", tags=["agent"])


class AgentRunRequest(BaseModel):
    root: str
    goal: str
    active_file_path: str = ""
    active_file_content: str = ""
    history: List[dict] = []
    model_config_id: Optional[str] = None
    read_only: bool = False


@router.post("/run")
async def run_engineering_agent(
    payload: AgentRunRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    root_path: Path = _ensure_allowed_path(payload.root)
    if not root_path.exists() or not root_path.is_dir():
        raise HTTPException(status_code=400, detail="工程目录不存在")

    effective_read_only = payload.read_only or (not settings.WORKSPACE_ENABLE_EXEC)

    async with get_db() as db:
        if payload.model_config_id:
            cursor = await db.execute(
                "SELECT * FROM model_configs WHERE id = ?", (payload.model_config_id,)
            )
        else:
            cursor = await db.execute(
                "SELECT * FROM model_configs ORDER BY is_default DESC, created_at DESC LIMIT 1"
            )
        model_row = await cursor.fetchone()

    if not model_row:
        raise HTTPException(status_code=400, detail="请先在「模型设置」中配置至少一个大模型")

    runtime_cfg = ModelRuntimeConfig(
        provider=model_row["provider"],
        model_id=model_row["model_id"],
        base_url=model_row["base_url"],
        api_key=model_row["api_key"],
        temperature=model_row["temperature"],
        max_tokens=model_row["max_tokens"],
    )

    await record_audit_log(
        action="agent.run",
        resource_type="agent",
        summary=f"启动工程 Agent ({'只读' if effective_read_only else '自主'}): {payload.goal[:80]}",
        detail={"root": str(root_path), "model": model_row["model_id"]},
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )

    async def event_stream():
        try:
            async for evt in run_agent_loop(
                config=runtime_cfg,
                root=root_path,
                goal=payload.goal,
                active_file_path=payload.active_file_path,
                active_file_content=payload.active_file_content,
                history=payload.history,
                read_only=effective_read_only,
            ):
                yield f"data: {json.dumps(evt, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'message': str(exc)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")
