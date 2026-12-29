import uuid
from datetime import datetime, timezone
from fastapi import APIRouter
from pydantic import BaseModel

from app.core.database import get_db

router = APIRouter(prefix="/api/artifacts", tags=["artifacts"])


class ArtifactCreate(BaseModel):
    conversation_id: str = ""
    title: str
    artifact_type: str  # 'code' | 'html' | 'markdown' | 'mermaid' | 'svg'
    language: str = "text"
    content: str


@router.get("")
async def list_artifacts(conversation_id: str = ""):
    async with get_db() as db:
        if conversation_id:
            cursor = await db.execute(
                "SELECT * FROM artifacts WHERE conversation_id = ? ORDER BY created_at DESC",
                (conversation_id,),
            )
        else:
            cursor = await db.execute("SELECT * FROM artifacts ORDER BY created_at DESC LIMIT 50")
        rows = await cursor.fetchall()
        return [dict(r) for r in rows]


@router.post("")
async def save_artifact(payload: ArtifactCreate):
    aid = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT MAX(version) FROM artifacts WHERE title = ? AND conversation_id = ?",
            (payload.title, payload.conversation_id),
        )
        row = await cursor.fetchone()
        next_ver = (row[0] or 0) + 1
        await db.execute(
            """
            INSERT INTO artifacts
            (id, conversation_id, title, artifact_type, language, content, version, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                aid,
                payload.conversation_id,
                payload.title,
                payload.artifact_type,
                payload.language,
                payload.content,
                next_ver,
                now,
            ),
        )
        await db.commit()
    return {"id": aid, "version": next_ver}


@router.delete("/{artifact_id}")
async def delete_artifact(artifact_id: str):
    async with get_db() as db:
        await db.execute("DELETE FROM artifacts WHERE id = ?", (artifact_id,))
        await db.commit()
    return {"id": artifact_id, "status": "deleted"}
