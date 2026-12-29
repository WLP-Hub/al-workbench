import uuid
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.database import get_db

router = APIRouter(prefix="/api/notes", tags=["notes"])


class NoteCreate(BaseModel):
    kind: str = "todo"  # 'todo' | 'note'
    title: str
    content: str = ""
    priority: str = "medium"  # 'low' | 'medium' | 'high'
    is_pinned: bool = False


class NoteUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    priority: Optional[str] = None
    is_done: Optional[bool] = None
    is_pinned: Optional[bool] = None


@router.get("")
async def list_notes(kind: str = ""):
    async with get_db() as db:
        if kind in ("todo", "note"):
            cursor = await db.execute(
                "SELECT * FROM notes_todos WHERE kind = ? ORDER BY is_pinned DESC, is_done ASC, updated_at DESC",
                (kind,),
            )
        else:
            cursor = await db.execute(
                "SELECT * FROM notes_todos ORDER BY is_pinned DESC, is_done ASC, updated_at DESC"
            )
        rows = await cursor.fetchall()
        return [
            dict(r) | {"is_done": bool(r["is_done"]), "is_pinned": bool(r["is_pinned"])}
            for r in rows
        ]


@router.post("")
async def create_note(payload: NoteCreate):
    nid = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    kind = payload.kind if payload.kind in ("todo", "note") else "todo"
    priority = payload.priority if payload.priority in ("low", "medium", "high") else "medium"
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO notes_todos (id, kind, title, content, priority, is_done, is_pinned, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
            """,
            (nid, kind, payload.title.strip(), payload.content, priority, 1 if payload.is_pinned else 0, now, now),
        )
        await db.commit()
    return {"id": nid, "status": "created"}


@router.put("/{note_id}")
async def update_note(note_id: str, payload: NoteUpdate):
    allowed = {"title", "content", "priority", "is_done", "is_pinned"}
    async with get_db() as db:
        cursor = await db.execute("SELECT id FROM notes_todos WHERE id = ?", (note_id,))
        if not await cursor.fetchone():
            raise HTTPException(status_code=404, detail="条目不存在")

        updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if k in allowed}
        if "is_done" in updates:
            updates["is_done"] = 1 if updates["is_done"] else 0
        if "is_pinned" in updates:
            updates["is_pinned"] = 1 if updates["is_pinned"] else 0
        updates["updated_at"] = datetime.now(timezone.utc).isoformat()

        set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
        await db.execute(
            f"UPDATE notes_todos SET {set_clause} WHERE id = ?",
            list(updates.values()) + [note_id],
        )
        await db.commit()
    return {"id": note_id, "status": "updated"}


@router.delete("/{note_id}")
async def delete_note(note_id: str):
    async with get_db() as db:
        await db.execute("DELETE FROM notes_todos WHERE id = ?", (note_id,))
        await db.commit()
    return {"id": note_id, "status": "deleted"}
