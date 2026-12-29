import asyncio
import os
from pathlib import Path
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from app.core.config import settings
from app.core.logging_system import record_audit_log
from app.core.security import CurrentUser, get_client_ip, get_current_user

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
    allowed = settings.get_allowed_workspace_roots()
    for root in allowed:
        if root.exists() and root.is_dir():
            return root
    return settings.DATA_DIR.resolve()


def _ensure_allowed_path(raw_path: str) -> Path:
    target = Path(raw_path).resolve()
    allowed_roots = settings.get_allowed_workspace_roots()
    for root in allowed_roots:
        try:
            target.relative_to(root)
            return target
        except ValueError:
            continue
    allowed_str = ", ".join(str(r) for r in allowed_roots)
    raise HTTPException(
        status_code=403,
        detail=f"安全限制：路径 {target} 不在允许的工作区根目录内 ({allowed_str})",
    )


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
    target = _ensure_allowed_path(root) if root else _default_root().resolve()
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=400, detail=f"目录不存在: {target}")
    return {
        "root": str(target),
        "name": target.name or str(target),
        "exec_enabled": settings.WORKSPACE_ENABLE_EXEC,
        "tree": _build_tree(target),
    }


@router.get("/file")
async def read_workspace_file(path: str):
    target = _ensure_allowed_path(path)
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
async def save_workspace_file(
    payload: FileSaveRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    target = _ensure_allowed_path(payload.path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(payload.content, encoding="utf-8")
    size = len(payload.content.encode("utf-8"))
    await record_audit_log(
        action="workspace.file_save",
        resource_type="file",
        resource_id=str(target),
        summary=f"保存文件: {target.name} ({size} B)",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"path": str(target), "status": "saved", "size": size}


@router.post("/create")
async def create_workspace_entry(
    payload: FileCreateRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    target = _ensure_allowed_path(payload.path)
    if target.exists():
        raise HTTPException(status_code=400, detail="目标路径已存在")
    if payload.is_dir:
        target.mkdir(parents=True, exist_ok=True)
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(payload.content, encoding="utf-8")
    await record_audit_log(
        action="workspace.entry_create",
        resource_type="dir" if payload.is_dir else "file",
        resource_id=str(target),
        summary=f"创建{'目录' if payload.is_dir else '文件'}: {target.name}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"path": str(target), "status": "created"}


@router.post("/exec")
async def execute_workspace_command(
    payload: ExecRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    if not settings.WORKSPACE_ENABLE_EXEC:
        raise HTTPException(status_code=403, detail="当前部署已禁用在线命令执行 (AL_WORKSPACE_ENABLE_EXEC=false)")

    cwd_path = _ensure_allowed_path(payload.cwd)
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
        exit_code = proc.returncode
        stdout = stdout_b.decode("utf-8", errors="replace")
        stderr = stderr_b.decode("utf-8", errors="replace")
    except asyncio.TimeoutError:
        proc.kill()
        exit_code = -1
        stdout = ""
        stderr = "命令执行超时（超过 30 秒已终止）"

    await record_audit_log(
        action="workspace.exec",
        resource_type="command",
        summary=f"执行命令: {cmd_str[:120]}",
        detail={"cwd": str(cwd_path), "exit_code": exit_code},
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
        status="success" if exit_code == 0 else "failed",
    )
    return {
        "exit_code": exit_code,
        "stdout": stdout,
        "stderr": stderr,
    }
