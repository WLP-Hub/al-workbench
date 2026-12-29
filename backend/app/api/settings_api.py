import json
from datetime import datetime, timezone
from typing import Any, Dict
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from app.core.database import get_db
from app.core.logging_system import record_audit_log
from app.core.security import CurrentUser, get_client_ip, get_current_user

router = APIRouter(prefix="/api/settings", tags=["settings"])

DEFAULT_PREFERENCES: Dict[str, Any] = {
    "theme": "dark",                 # 'dark' | 'light' | 'system'
    "accent": "blue",                # 'blue' | 'violet' | 'emerald' | 'amber'
    "font_size": "md",               # 'sm' | 'md' | 'lg'
    "default_home": "dashboard",     # 'dashboard' | 'chat' | 'team'
    "sidebar_compact": False,
    "auto_title": True,
    "show_timestamps": True,
    "default_system_prompt": "你是我的个人 AI 工作台智能助手，回答清晰、结构化、务实且可直接落地。",
    "max_context_messages": 20,
    "rag_top_k": 4,
    "rag_score_threshold": 0.05,
    "send_on_enter": True,
    "sound_notify": False,
}


class PreferencesUpdate(BaseModel):
    values: Dict[str, Any]


@router.get("/preferences")
async def get_preferences():
    merged = dict(DEFAULT_PREFERENCES)
    async with get_db() as db:
        cursor = await db.execute("SELECT key, value FROM user_preferences")
        rows = await cursor.fetchall()
    for row in rows:
        try:
            merged[row["key"]] = json.loads(row["value"])
        except json.JSONDecodeError:
            merged[row["key"]] = row["value"]
    return merged


@router.put("/preferences")
async def update_preferences(
    payload: PreferencesUpdate,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    now = datetime.now(timezone.utc).isoformat()
    safe_updates = {
        k: v for k, v in payload.values.items() if k in DEFAULT_PREFERENCES
    }
    async with get_db() as db:
        for k, v in safe_updates.items():
            await db.execute(
                """
                INSERT INTO user_preferences (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (k, json.dumps(v, ensure_ascii=False), now),
            )
        await db.commit()

    await record_audit_log(
        action="settings.preferences_update",
        resource_type="settings",
        summary=f"更新个人偏好设置: {', '.join(safe_updates.keys())}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return await get_preferences()


@router.get("/dashboard")
async def dashboard_summary():
    async with get_db() as db:
        models_count = (await (await db.execute("SELECT COUNT(*) FROM model_configs")).fetchone())[0]
        conv_count = (await (await db.execute("SELECT COUNT(*) FROM conversations")).fetchone())[0]
        msg_count = (await (await db.execute("SELECT COUNT(*) FROM messages")).fetchone())[0]
        kb_count = (await (await db.execute("SELECT COUNT(*) FROM knowledge_bases")).fetchone())[0]
        doc_count = (await (await db.execute("SELECT COUNT(*) FROM kb_documents")).fetchone())[0]
        prompt_count = (await (await db.execute("SELECT COUNT(*) FROM prompt_templates")).fetchone())[0]
        wf_count = (await (await db.execute("SELECT COUNT(*) FROM workflows")).fetchone())[0]
        agent_count = (await (await db.execute("SELECT COUNT(*) FROM agent_profiles WHERE enabled = 1")).fetchone())[0]
        team_run_count = (await (await db.execute("SELECT COUNT(*) FROM team_runs")).fetchone())[0]
        todo_open_count = (await (await db.execute("SELECT COUNT(*) FROM notes_todos WHERE kind = 'todo' AND is_done = 0")).fetchone())[0]

        recent_convs = [
            dict(r)
            for r in await (
                await db.execute(
                    "SELECT id, title, updated_at FROM conversations ORDER BY updated_at DESC LIMIT 5"
                )
            ).fetchall()
        ]
        recent_runs = [
            dict(r)
            for r in await (
                await db.execute(
                    "SELECT id, goal, status, total_duration_ms, created_at FROM team_runs ORDER BY created_at DESC LIMIT 5"
                )
            ).fetchall()
        ]

    return {
        "counts": {
            "models": models_count,
            "conversations": conv_count,
            "messages": msg_count,
            "knowledge_bases": kb_count,
            "documents": doc_count,
            "prompts": prompt_count,
            "workflows": wf_count,
            "agents": agent_count,
            "team_runs": team_run_count,
            "todos_open": todo_open_count,
        },
        "recent_conversations": recent_convs,
        "recent_team_runs": recent_runs,
    }


@router.get("/export")
async def export_workspace_backup(
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    """导出个人工作台数据快照（不包含 API Key 密钥明文）。"""
    async with get_db() as db:
        prefs = await get_preferences()
        conversations = [dict(r) for r in await (await db.execute("SELECT * FROM conversations")).fetchall()]
        messages = [dict(r) for r in await (await db.execute("SELECT * FROM messages")).fetchall()]
        prompts = [dict(r) for r in await (await db.execute("SELECT * FROM prompt_templates")).fetchall()]
        agents = [dict(r) for r in await (await db.execute("SELECT * FROM agent_profiles")).fetchall()]
        notes = [dict(r) for r in await (await db.execute("SELECT * FROM notes_todos")).fetchall()]
        workflows = [dict(r) for r in await (await db.execute("SELECT * FROM workflows")).fetchall()]
        models = [
            dict(r)
            for r in await (
                await db.execute(
                    "SELECT id, name, provider, model_id, base_url, temperature, max_tokens, is_default, created_at FROM model_configs"
                )
            ).fetchall()
        ]

    await record_audit_log(
        action="settings.export_backup",
        resource_type="backup",
        summary="导出个人工作台 JSON 数据备份（已脱敏 API Key）",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "version": "0.2.0",
        "preferences": prefs,
        "models_meta": models,
        "conversations": conversations,
        "messages": messages,
        "prompts": prompts,
        "agent_profiles": agents,
        "notes_todos": notes,
        "workflows": workflows,
    }
