import asyncio
import json
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel

from app.core.config import settings
from app.core.database import get_db
from app.core.logging_system import record_audit_log
from app.core.security import CurrentUser, get_client_ip, get_current_user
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


def _process_document_sync(dest_path: Path) -> list[tuple[str, list[float]]]:
    text = extract_text_from_file(dest_path)
    chunks = split_text_chunks(text)
    return [(chunk, compute_local_embedding(chunk)) for chunk in chunks]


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
async def create_kb(
    payload: KBCreate,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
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
    await record_audit_log(
        action="kb.create",
        resource_type="knowledge_base",
        resource_id=kb_id,
        summary=f"创建知识库: {payload.name}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": kb_id, "name": payload.name}


@router.delete("/{kb_id}")
async def delete_kb(
    kb_id: str,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    async with get_db() as db:
        await db.execute("DELETE FROM knowledge_bases WHERE id = ?", (kb_id,))
        await db.commit()
    # 同步清理物理上传目录
    kb_dir = (settings.UPLOAD_DIR / kb_id).resolve()
    try:
        kb_dir.relative_to(settings.UPLOAD_DIR.resolve())
        if kb_dir.exists():
            shutil.rmtree(kb_dir, ignore_errors=True)
    except ValueError:
        pass

    await record_audit_log(
        action="kb.delete",
        resource_type="knowledge_base",
        resource_id=kb_id,
        summary=f"删除知识库: {kb_id}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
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
async def upload_document(
    kb_id: str,
    request: Request,
    file: UploadFile = File(...),
    user: CurrentUser = Depends(get_current_user),
):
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
    await asyncio.to_thread(dest_path.write_bytes, raw_bytes)

    # CPU/IO 密集解析与向量化丢到线程池，避免阻塞事件循环
    chunk_pairs = await asyncio.to_thread(_process_document_sync, dest_path)
    now = datetime.now(timezone.utc).isoformat()

    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO kb_documents
            (id, kb_id, filename, file_path, file_size, chunk_count, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'ready', ?)
            """,
            (doc_id, kb_id, safe_name, str(dest_path), len(raw_bytes), len(chunk_pairs), now),
        )
        chunk_rows = [
            (str(uuid.uuid4()), kb_id, doc_id, idx, chunk_text, json.dumps(emb))
            for idx, (chunk_text, emb) in enumerate(chunk_pairs)
        ]
        if chunk_rows:
            await db.executemany(
                """
                INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, content, embedding)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                chunk_rows,
            )
        await db.commit()

    await record_audit_log(
        action="kb.document_upload",
        resource_type="kb_document",
        resource_id=doc_id,
        summary=f"上传知识库文档: {safe_name} ({len(chunk_pairs)} 切片)",
        detail={"kb_id": kb_id, "file_size": len(raw_bytes)},
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {
        "id": doc_id,
        "filename": safe_name,
        "chunk_count": len(chunk_pairs),
        "file_size": len(raw_bytes),
    }


@router.delete("/{kb_id}/documents/{doc_id}")
async def delete_document(
    kb_id: str,
    doc_id: str,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    file_path = ""
    filename = doc_id
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT file_path, filename FROM kb_documents WHERE id = ? AND kb_id = ?",
            (doc_id, kb_id),
        )
        row = await cursor.fetchone()
        if row:
            file_path = row["file_path"]
            filename = row["filename"]
        await db.execute(
            "DELETE FROM kb_documents WHERE id = ? AND kb_id = ?",
            (doc_id, kb_id),
        )
        await db.commit()

    if file_path:
        target = Path(file_path).resolve()
        try:
            target.relative_to(settings.UPLOAD_DIR.resolve())
            if target.exists():
                target.unlink(missing_ok=True)
        except ValueError:
            pass

    await record_audit_log(
        action="kb.document_delete",
        resource_type="kb_document",
        resource_id=doc_id,
        summary=f"删除知识库文档: {filename}",
        detail={"kb_id": kb_id},
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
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
    if not rows:
        return []
    candidates = [
        (r["id"], r["doc_id"], r["filename"], r["content"], json.loads(r["embedding"]))
        for r in rows
    ]
    return await asyncio.to_thread(rank_chunks, query, candidates, top_k)


@router.post("/{kb_id}/search")
async def search_kb(kb_id: str, payload: KBQuery):
    hits = await search_kb_chunks(kb_id, payload.query, payload.top_k)
    return {"query": payload.query, "hits": hits}
