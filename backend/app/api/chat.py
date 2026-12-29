import asyncio
import json
import logging
import uuid
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.api.rag import search_kb_chunks
from app.core.database import get_db
from app.core.logging_system import record_audit_log
from app.core.security import CurrentUser, get_client_ip, get_current_user
from app.providers import create_provider
from app.providers.base import ChatMessage, ModelRuntimeConfig

logger = logging.getLogger("al.chat")
router = APIRouter(prefix="/api/chat", tags=["chat"])


class ConversationCreate(BaseModel):
    title: str = "新对话"
    model_config_id: str = ""
    system_prompt: str = ""
    kb_id: str = ""


class ConversationUpdate(BaseModel):
    title: Optional[str] = None
    model_config_id: Optional[str] = None
    system_prompt: Optional[str] = None
    kb_id: Optional[str] = None


class ChatStreamRequest(BaseModel):
    conversation_id: str
    content: str
    model_config_id: Optional[str] = None
    kb_id: Optional[str] = None
    system_prompt: Optional[str] = None


@router.get("/conversations")
async def list_conversations():
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM conversations ORDER BY updated_at DESC"
        )
        rows = await cursor.fetchall()
        return [dict(r) for r in rows]


@router.post("/conversations")
async def create_conversation(
    payload: ConversationCreate,
    user: CurrentUser = Depends(get_current_user),
):
    conv_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO conversations
            (id, user_id, title, model_config_id, system_prompt, kb_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                conv_id,
                user.id,
                payload.title,
                payload.model_config_id,
                payload.system_prompt,
                payload.kb_id,
                now,
                now,
            ),
        )
        await db.commit()
    return {"id": conv_id, "title": payload.title}


@router.put("/conversations/{conv_id}")
async def update_conversation(conv_id: str, payload: ConversationUpdate):
    allowed_fields = {"title", "model_config_id", "system_prompt", "kb_id"}
    async with get_db() as db:
        cursor = await db.execute("SELECT id FROM conversations WHERE id = ?", (conv_id,))
        if not await cursor.fetchone():
            raise HTTPException(status_code=404, detail="Conversation not found")

        updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if k in allowed_fields}
        updates["updated_at"] = datetime.now(timezone.utc).isoformat()
        set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
        values = list(updates.values()) + [conv_id]
        await db.execute(f"UPDATE conversations SET {set_clause} WHERE id = ?", values)
        await db.commit()
    return {"id": conv_id, "status": "updated"}


@router.delete("/conversations/{conv_id}")
async def delete_conversation(
    conv_id: str,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    async with get_db() as db:
        await db.execute("DELETE FROM conversations WHERE id = ?", (conv_id,))
        await db.commit()
    await record_audit_log(
        action="chat.conversation_delete",
        resource_type="conversation",
        resource_id=conv_id,
        summary=f"删除对话: {conv_id}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": conv_id, "status": "deleted"}


@router.get("/conversations/{conv_id}/messages")
async def list_messages(conv_id: str):
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC",
            (conv_id,),
        )
        rows = await cursor.fetchall()
        result = []
        for r in rows:
            item = dict(r)
            item["citations"] = json.loads(item["citations"] or "[]")
            result.append(item)
        return result


@router.post("/stream")
async def stream_chat(payload: ChatStreamRequest):
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM conversations WHERE id = ?", (payload.conversation_id,)
        )
        conv = await cursor.fetchone()
        if not conv:
            raise HTTPException(status_code=404, detail="Conversation not found")

        model_id = payload.model_config_id or conv["model_config_id"]
        if model_id:
            m_cursor = await db.execute(
                "SELECT * FROM model_configs WHERE id = ?", (model_id,)
            )
            model_row = await m_cursor.fetchone()
        else:
            m_cursor = await db.execute(
                "SELECT * FROM model_configs ORDER BY is_default DESC, created_at DESC LIMIT 1"
            )
            model_row = await m_cursor.fetchone()

        if not model_row:
            raise HTTPException(status_code=400, detail="请先在「模型设置」中配置至少一个大模型")

        now = datetime.now(timezone.utc).isoformat()
        user_msg_id = str(uuid.uuid4())
        await db.execute(
            """
            INSERT INTO messages (id, conversation_id, role, content, citations, created_at)
            VALUES (?, ?, 'user', ?, '[]', ?)
            """,
            (user_msg_id, payload.conversation_id, payload.content, now),
        )

        if conv["title"] == "新对话" and payload.content.strip():
            new_title = payload.content.strip()[:28]
            await db.execute(
                "UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?",
                (new_title, now, payload.conversation_id),
            )
        else:
            await db.execute(
                "UPDATE conversations SET updated_at = ? WHERE id = ?",
                (now, payload.conversation_id),
            )
        await db.commit()

        h_cursor = await db.execute(
            "SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC",
            (payload.conversation_id,),
        )
        history_rows = await h_cursor.fetchall()

    kb_id = payload.kb_id if payload.kb_id is not None else conv["kb_id"]
    citations = []
    rag_context = ""
    if kb_id:
        hits = await search_kb_chunks(kb_id, payload.content, top_k=4)
        relevant = [h for h in hits if h["score"] > 0.05]
        if relevant:
            citations = relevant
            blocks = [
                f"[参考片段 {idx + 1} | 来源: {h['filename']} | 相关度: {h['score']}]\n{h['content']}"
                for idx, h in enumerate(relevant)
            ]
            rag_context = (
                "以下是来自本地知识库的检索结果，请优先结合这些参考信息回答问题，并在必要时注明来源文件名：\n\n"
                + "\n\n---\n\n".join(blocks)
            )

    base_system = payload.system_prompt if payload.system_prompt is not None else conv["system_prompt"]
    final_system = "\n\n".join(p for p in [base_system, rag_context] if p.strip())

    runtime_cfg = ModelRuntimeConfig(
        provider=model_row["provider"],
        model_id=model_row["model_id"],
        base_url=model_row["base_url"],
        api_key=model_row["api_key"],
        temperature=model_row["temperature"],
        max_tokens=model_row["max_tokens"],
    )
    provider = create_provider(runtime_cfg)
    chat_messages = [ChatMessage(role=r["role"], content=r["content"]) for r in history_rows]

    async def save_assistant_reply(text: str) -> str:
        assistant_id = str(uuid.uuid4())
        done_at = datetime.now(timezone.utc).isoformat()
        async with get_db() as db:
            await db.execute(
                """
                INSERT INTO messages (id, conversation_id, role, content, citations, created_at)
                VALUES (?, ?, 'assistant', ?, ?, ?)
                """,
                (
                    assistant_id,
                    payload.conversation_id,
                    text,
                    json.dumps(citations, ensure_ascii=False),
                    done_at,
                ),
            )
            await db.commit()
        return assistant_id

    async def event_generator():
        full_reply = []
        if citations:
            yield f"data: {json.dumps({'type': 'citations', 'citations': citations}, ensure_ascii=False)}\n\n"

        try:
            async for chunk in provider.stream_chat(chat_messages, system_prompt=final_system or None):
                full_reply.append(chunk)
                yield f"data: {json.dumps({'type': 'delta', 'content': chunk}, ensure_ascii=False)}\n\n"

            assistant_id = await save_assistant_reply("".join(full_reply))
            yield f"data: {json.dumps({'type': 'done', 'message_id': assistant_id}, ensure_ascii=False)}\n\n"
        except asyncio.CancelledError:
            if full_reply:
                await save_assistant_reply("".join(full_reply))
            logger.info("对话流被客户端中断: conv=%s", payload.conversation_id)
            raise
        except Exception as exc:
            logger.exception("对话生成失败: model=%s error=%s", model_row["model_id"], exc)
            yield f"data: {json.dumps({'type': 'error', 'message': str(exc)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")
