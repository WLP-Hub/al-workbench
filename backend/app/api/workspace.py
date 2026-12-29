import asyncio
import json
import os
from pathlib import Path
from typing import List, Optional
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.core.config import settings
from app.core.database import get_db
from app.providers import create_provider
from app.providers.base import ChatMessage, ModelRuntimeConfig

router = APIRouter(prefix="/api/workspace", tags=["workspace"])

IGNORED_DIRS = {
    ".git",
    ".venv",
    "venv",
    "node_modules",
    "__pycache__",
    "dist",
    "build",
    "target",
    ".next",
    ".idea",
    ".vscode",
}

MAX_FILE_BYTES = 512 * 1024  # 512 KB


class FileSaveRequest(BaseModel):
    path: str
    content: str


class FileCreateRequest(BaseModel):
    path: str
    is_dir: bool = False
    content: str = ""


class ExecRequest(BaseModel):
    cwd: str
    command: str


def _default_root() -> Path:
    return settings.BASE_DIR.parent


def _build_tree(directory: Path, depth: int = 0, max_depth: int = 4) -> List[dict]:
    if depth > max_depth or not directory.exists() or not directory.is_dir():
        return []

    entries = []
    try:
        items = sorted(
            directory.iterdir(),
            key=lambda p: (not p.is_dir(), p.name.lower()),
        )
    except PermissionError:
        return []

    for item in items:
        if item.name in IGNORED_DIRS:
            continue
        if item.is_dir():
            entries.append(
                {
                    "name": item.name,
                    "path": str(item),
                    "is_dir": True,
                    "children": _build_tree(item, depth + 1, max_depth),
                }
            )
        else:
            entries.append(
                {
                    "name": item.name,
                    "path": str(item),
                    "is_dir": False,
                    "size": item.stat().st_size if item.exists() else 0,
                }
            )
    return entries


@router.get("/tree")
async def get_workspace_tree(root: Optional[str] = None):
    target = Path(root).resolve() if root else _default_root().resolve()
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=400, detail=f"目录不存在: {target}")
    return {
        "root": str(target),
        "name": target.name or str(target),
        "tree": _build_tree(target),
    }


@router.get("/file")
async def read_workspace_file(path: str):
    target = Path(path).resolve()
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")
    size = target.stat().st_size
    if size > MAX_FILE_BYTES:
        raise HTTPException(status_code=400, detail="文件超过 512KB，暂不支持在工程编辑器中直接打开")
    try:
        content = target.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        content = target.read_text(encoding="gbk", errors="replace")
    return {
        "path": str(target),
        "name": target.name,
        "ext": target.suffix.lstrip(".").lower(),
        "content": content,
    }


@router.post("/file")
async def save_workspace_file(payload: FileSaveRequest):
    target = Path(payload.path).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(payload.content, encoding="utf-8")
    return {"path": str(target), "status": "saved", "size": len(payload.content.encode("utf-8"))}


@router.post("/create")
async def create_workspace_entry(payload: FileCreateRequest):
    target = Path(payload.path).resolve()
    if target.exists():
        raise HTTPException(status_code=400, detail="目标路径已存在")
    if payload.is_dir:
        target.mkdir(parents=True, exist_ok=True)
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(payload.content, encoding="utf-8")
    return {"path": str(target), "status": "created"}


@router.post("/exec")
async def execute_workspace_command(payload: ExecRequest):
    cwd_path = Path(payload.cwd).resolve()
    if not cwd_path.exists() or not cwd_path.is_dir():
        raise HTTPException(status_code=400, detail="工作目录不存在")

    cmd_str = payload.command.strip()
    if not cmd_str:
        raise HTTPException(status_code=400, detail="命令不能为空")

    proc = await asyncio.create_subprocess_shell(
        cmd_str,
        cwd=str(cwd_path),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=os.environ.copy(),
    )
    try:
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=30.0)
    except asyncio.TimeoutError:
        proc.kill()
        return {
            "exit_code": -1,
            "stdout": "",
            "stderr": "命令执行超时（超过 30 秒已终止）",
        }

    return {
        "exit_code": proc.returncode,
        "stdout": stdout_b.decode("utf-8", errors="replace"),
        "stderr": stderr_b.decode("utf-8", errors="replace"),
    }


class WorkspaceAssistRequest(BaseModel):
    instruction: str
    file_path: str = ""
    file_content: str = ""
    model_config_id: Optional[str] = None


@router.post("/assist")
async def workspace_ai_assist(payload: WorkspaceAssistRequest):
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

    system_prompt = (
        "你是 AL 工作台的高级软件工程 AI 助手。"
        "当用户要求修改或重构当前文件时，请先简明说明改动点，然后给出完整且可直接替换的文件代码块（使用标准 Markdown 代码块包裹）。"
    )
    user_prompt = payload.instruction.strip()
    if payload.file_path:
        user_prompt = (
            f"当前打开文件: `{payload.file_path}`\n\n"
            f"文件内容:\n```\n{payload.file_content}\n```\n\n"
            f"用户指令: {user_prompt}"
        )

    provider = create_provider(
        ModelRuntimeConfig(
            provider=model_row["provider"],
            model_id=model_row["model_id"],
            base_url=model_row["base_url"],
            api_key=model_row["api_key"],
            temperature=model_row["temperature"],
            max_tokens=model_row["max_tokens"],
        )
    )

    async def event_stream():
        try:
            async for chunk in provider.stream_chat(
                [ChatMessage(role="user", content=user_prompt)],
                system_prompt=system_prompt,
            ):
                yield f"data: {json.dumps({'type': 'delta', 'content': chunk}, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps({'type': 'done'}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'message': str(exc)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")

