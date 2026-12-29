import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel

from app.core.config import settings
from app.core.database import get_db
from app.rag.engine import (
    compute_local_embedding,
    extract_text_from_file,
    rank_chunks,
    split_text_chunks,
)

router = APIRouter(prefix="/api/kb", tags=["knowledge-base"])


class KBCreate(BaseModel):
    name: str
    description: str = ""


class KBQuery(BaseModel):
    query: str
    top_k: int = 4


@router.get("")
async def list_kbs():
    async with get_db() as db:
        cursor = await db.execute(
            """
            SELECT kb.*,
                   (SELECT COUNT(*) FROM kb_documents d WHERE d.kb_id = kb.id) AS doc_count,
                   (SELECT COUNT(*) FROM kb_chunks c WHERE c.kb_id = kb.id) AS chunk_count
            FROM knowledge_bases kb
            ORDER BY kb.created_at DESC
            """
        )
        rows = await cursor.fetchall()
        return [dict(r) for r in rows]


@router.post("")
async def create_kb(payload: KBCreate):
    kb_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO knowledge_bases (id, name, description, embedding_provider, created_at)
            VALUES (?, ?, ?, 'local', ?)
            """,
            (kb_id, payload.name, payload.description, now),
        )
        await db.commit()
    return {"id": kb_id, "name": payload.name}


@router.delete("/{kb_id}")
async def delete_kb(kb_id: str):
    async with get_db() as db:
        await db.execute("DELETE FROM knowledge_bases WHERE id = ?", (kb_id,))
        await db.commit()
    return {"id": kb_id, "status": "deleted"}


@router.get("/{kb_id}/documents")
async def list_documents(kb_id: str):
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM kb_documents WHERE kb_id = ? ORDER BY created_at DESC",
            (kb_id,),
        )
        rows = await cursor.fetchall()
        return [dict(r) for r in rows]


@router.post("/{kb_id}/upload")
async def upload_document(kb_id: str, file: UploadFile = File(...)):
    async with get_db() as db:
        cursor = await db.execute("SELECT id FROM knowledge_bases WHERE id = ?", (kb_id,))
        if not await cursor.fetchone():
            raise HTTPException(status_code=404, detail="Knowledge base not found")

    doc_id = str(uuid.uuid4())
    safe_name = Path(file.filename or "untitled.txt").name
    kb_dir = settings.UPLOAD_DIR / kb_id
    kb_dir.mkdir(parents=True, exist_ok=True)
    dest_path = kb_dir / f"{doc_id}_{safe_name}"

    raw_bytes = await file.read()
    dest_path.write_bytes(raw_bytes)

    text = extract_text_from_file(dest_path)
    chunks = split_text_chunks(text)
    now = datetime.now(timezone.utc).isoformat()

    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO kb_documents
            (id, kb_id, filename, file_path, file_size, chunk_count, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'ready', ?)
            """,
            (doc_id, kb_id, safe_name, str(dest_path), len(raw_bytes), len(chunks), now),
        )
        for idx, chunk_text in enumerate(chunks):
            chunk_id = str(uuid.uuid4())
            emb = compute_local_embedding(chunk_text)
            await db.execute(
                """
                INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, content, embedding)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (chunk_id, kb_id, doc_id, idx, chunk_text, json.dumps(emb)),
            )
        await db.commit()

    return {
        "id": doc_id,
        "filename": safe_name,
        "chunk_count": len(chunks),
        "file_size": len(raw_bytes),
    }


@router.delete("/{kb_id}/documents/{doc_id}")
async def delete_document(kb_id: str, doc_id: str):
    async with get_db() as db:
        await db.execute(
            "DELETE FROM kb_documents WHERE id = ? AND kb_id = ?",
            (doc_id, kb_id),
        )
        await db.commit()
    return {"id": doc_id, "status": "deleted"}


async def search_kb_chunks(kb_id: str, query: str, top_k: int = 4) -> list[dict]:
    async with get_db() as db:
        cursor = await db.execute(
            """
            SELECT c.id, c.doc_id, d.filename, c.content, c.embedding
            FROM kb_chunks c
            JOIN kb_documents d ON c.doc_id = d.id
            WHERE c.kb_id = ?
            """,
            (kb_id,),
        )
        rows = await cursor.fetchall()
    candidates = [
        (r["id"], r["doc_id"], r["filename"], r["content"], json.loads(r["embedding"]))
        for r in rows
    ]
    return rank_chunks(query, candidates, top_k=top_k)


@router.post("/{kb_id}/search")
async def search_kb(kb_id: str, payload: KBQuery):
    hits = await search_kb_chunks(kb_id, payload.query, payload.top_k)
    return {"query": payload.query, "hits": hits}
