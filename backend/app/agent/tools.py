import asyncio
import json
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Tuple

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
}

TOOL_DEFINITIONS = [
    {
        "name": "update_plan",
        "description": "更新当前任务的执行步骤清单，向用户展示进度。",
        "parameters": {
            "type": "object",
            "properties": {
                "steps": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "title": {"type": "string", "description": "简短步骤名称"},
                            "status": {
                                "type": "string",
                                "enum": ["pending", "in_progress", "done", "failed"],
                            },
                        },
                        "required": ["title", "status"],
                    },
                }
            },
            "required": ["steps"],
        },
    },
    {
        "name": "list_files",
        "description": "列出工程目录下的文件和子目录结构。",
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "相对工程根目录的路径，默认 '.'"},
                "max_depth": {"type": "integer", "description": "最大递归深度，默认 3"},
            },
        },
    },
    {
        "name": "read_file",
        "description": "读取指定文件的内容（带行号）。",
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "相对工程根目录的文件路径"},
                "start_line": {"type": "integer", "description": "起始行号（从1开始）"},
                "end_line": {"type": "integer", "description": "结束行号"},
            },
            "required": ["path"],
        },
    },
    {
        "name": "search_code",
        "description": "在工程代码中搜索关键词或正则表达式，返回匹配的文件路径和行内容。",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "搜索关键词或正则"},
                "path": {"type": "string", "description": "限定子目录，默认 '.'"},
            },
            "required": ["query"],
        },
    },
    {
        "name": "write_file",
        "description": "创建新文件或完整覆盖写入已有文件。",
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "相对工程根目录的文件路径"},
                "content": {"type": "string", "description": "完整文件内容"},
            },
            "required": ["path", "content"],
        },
    },
    {
        "name": "edit_file",
        "description": "精准替换文件中的某段连续文本（target 必须精确匹配）。",
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "相对工程根目录的文件路径"},
                "target": {"type": "string", "description": "要被替换的原始文本"},
                "replacement": {"type": "string", "description": "替换后的新文本"},
            },
            "required": ["path", "target", "replacement"],
        },
    },
    {
        "name": "run_command",
        "description": "在工程根目录下执行终端命令（如测试、构建、脚本等）。",
        "parameters": {
            "type": "object",
            "properties": {
                "command": {"type": "string", "description": "要执行的命令"},
            },
            "required": ["command"],
        },
    },
]


def _resolve_safe_path(root: Path, rel_or_abs: str) -> Path:
    candidate = Path(rel_or_abs)
    target = candidate.resolve() if candidate.is_absolute() else (root / candidate).resolve()
    root_resolved = root.resolve()
    try:
        target.relative_to(root_resolved)
    except ValueError as exc:
        raise ValueError(f"安全限制：路径 {target} 超出当前工程根目录 {root_resolved}") from exc
    return target


async def execute_agent_tool(
    root: Path,
    tool_name: str,
    args: Dict[str, Any],
) -> Tuple[str, Dict[str, Any]]:
    """
    Execute an agent tool and return (result_text, side_effect_meta).
    side_effect_meta may contain 'plan_steps' or 'file_changed'.
    """
    meta: Dict[str, Any] = {}

    if tool_name == "update_plan":
        steps = args.get("steps", [])
        meta["plan_steps"] = steps
        return json.dumps({"ok": True, "steps_count": len(steps)}, ensure_ascii=False), meta

    if tool_name == "list_files":
        rel = args.get("path", ".") or "."
        max_depth = int(args.get("max_depth", 3))
        base = _resolve_safe_path(root, rel)
        if not base.exists():
            return f"目录不存在: {rel}", meta
        lines: List[str] = []

        def walk(curr: Path, depth: int):
            if depth > max_depth or len(lines) >= 200:
                return
            try:
                items = sorted(curr.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
            except PermissionError:
                return
            for item in items:
                if item.name in IGNORED_DIRS:
                    continue
                rel_p = item.relative_to(root).as_posix()
                if item.is_dir():
                    lines.append(f"[DIR]  {rel_p}/")
                    walk(item, depth + 1)
                else:
                    lines.append(f"[FILE] {rel_p}")

        walk(base, 0)
        return "\n".join(lines) or "(空目录)", meta

    if tool_name == "read_file":
        path_str = args["path"]
        target = _resolve_safe_path(root, path_str)
        if not target.exists() or not target.is_file():
            return f"文件不存在: {path_str}", meta
        text = target.read_text(encoding="utf-8", errors="replace")
        all_lines = text.splitlines()
        start = max(1, int(args.get("start_line", 1)))
        end = min(len(all_lines), int(args.get("end_line", start + 299)))
        numbered = [f"{idx}: {all_lines[idx - 1]}" for idx in range(start, end + 1)]
        return f"File: {path_str} (lines {start}-{end} of {len(all_lines)})\n" + "\n".join(numbered), meta

    if tool_name == "search_code":
        query = args["query"]
        rel = args.get("path", ".") or "."
        base = _resolve_safe_path(root, rel)
        try:
            pattern = re.compile(query, re.IGNORECASE)
        except re.error:
            pattern = re.compile(re.escape(query), re.IGNORECASE)
        matches: List[str] = []
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = [d for d in dirnames if d not in IGNORED_DIRS]
            for fname in filenames:
                fpath = Path(dirpath) / fname
                if fpath.stat().st_size > 256 * 1024:
                    continue
                try:
                    content = fpath.read_text(encoding="utf-8", errors="ignore")
                except OSError:
                    continue
                for idx, line in enumerate(content.splitlines(), start=1):
                    if pattern.search(line):
                        rel_p = fpath.relative_to(root).as_posix()
                        matches.append(f"{rel_p}:{idx}: {line.strip()[:160]}")
                        if len(matches) >= 50:
                            return "\n".join(matches) + "\n...(已截断，最多显示 50 条)", meta
        return "\n".join(matches) or "未找到匹配内容", meta

    if tool_name == "write_file":
        path_str = args["path"]
        content = args["content"]
        target = _resolve_safe_path(root, path_str)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        meta["file_changed"] = str(target)
        return f"已成功写入文件: {path_str} ({len(content)} 字符)", meta

    if tool_name == "edit_file":
        path_str = args["path"]
        target_str = args["target"]
        replacement = args["replacement"]
        target = _resolve_safe_path(root, path_str)
        if not target.exists() or not target.is_file():
            return f"文件不存在: {path_str}", meta
        original = target.read_text(encoding="utf-8", errors="replace")
        if target_str not in original:
            return f"未在 {path_str} 中找到精确匹配的目标文本，请先 read_file 确认内容。", meta
        updated = original.replace(target_str, replacement, 1)
        target.write_text(updated, encoding="utf-8")
        meta["file_changed"] = str(target)
        return f"已成功编辑文件: {path_str}", meta

    if tool_name == "run_command":
        cmd = args["command"]
        proc = await asyncio.create_subprocess_shell(
            cmd,
            cwd=str(root),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=os.environ.copy(),
        )
        try:
            stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=30.0)
        except asyncio.TimeoutError:
            proc.kill()
            return "命令执行超时（>30s 已终止）", meta
        out = stdout_b.decode("utf-8", errors="replace")
        err = stderr_b.decode("utf-8", errors="replace")
        return f"exit_code={proc.returncode}\nSTDOUT:\n{out[:3000]}\nSTDERR:\n{err[:1500]}", meta

    return f"未知工具: {tool_name}", meta
