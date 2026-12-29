import asyncio
import json
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Dict, Optional
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.core.database import get_db
from app.core.logging_system import record_audit_log
from app.core.security import CurrentUser, get_client_ip, get_current_user
from app.providers import create_provider
from app.providers.base import ChatMessage, ModelRuntimeConfig

router = APIRouter(prefix="/api/prompts", tags=["prompts"])

VAR_PATTERN = re.compile(r"\{\{\s*([a-zA-Z0-9_\u4e00-\u9fa5]+)\s*\}\}")

DEFAULT_PROMPTS = [
    {
        "title": "代码审查与优化助手",
        "category": "编程开发",
        "description": "对代码进行安全性、性能与可读性审查，并给出重构建议。",
        "content": "请作为资深软件工程师审查以下 {{language}} 代码：\n\n```{{language}}\n{{code}}\n```\n\n请从以下维度给出具体改进建议：\n1. 潜在 Bug 与边界条件\n2. 性能与复杂度\n3. 可读性与最佳实践",
    },
    {
        "title": "技术方案架构师",
        "category": "架构设计",
        "description": "根据业务需求输出系统架构图、数据模型与技术选型。",
        "content": "我需要设计一个 {{project_name}} 系统，核心目标：{{goal}}。\n约束条件：{{constraints}}。\n请输出：\n1. 整体架构设计（附 Mermaid 流程图）\n2. 核心数据表/实体设计\n3. 关键风险与应对方案",
    },
    {
        "title": "文档精炼与行动项提取",
        "category": "效率办公",
        "description": "快速总结长文或会议纪要，提取关键结论和待办事项。",
        "content": "请阅读以下内容并输出结构化摘要：\n\n{{text}}\n\n输出格式：\n- 一句话核心结论\n- 关键要点（不超过 5 条）\n- 下一步行动项（To-Do）",
    },
]

OPTIMIZER_META_PROMPTS: Dict[str, str] = {
    "system": (
        "你是顶级的 Prompt Engineering 专家，专注于优化 **System Prompt（系统提示词）**。\n"
        "请将用户提供的原始系统提示词重构为结构严谨、指令清晰、防幻觉、可直接用于生产环境的版本。\n"
        "要求：\n"
        "- 使用清晰的 Markdown 分节（如 `# 角色定位`、`# 核心职责`、`# 工作流程`、`# 约束与防错`、`# 输出格式`）。\n"
        "- 保留原文中所有的 `{{变量}}` 占位符，不要删除或改名。\n"
        "- **只输出优化后的完整提示词本身**，不要在前后添加任何解释性寒暄或多余说明。"
    ),
    "user": (
        "你是顶级的 Prompt Engineering 专家，专注于优化 **User Prompt（用户任务提示词）**。\n"
        "请将用户模糊或简略的需求扩写并精炼为目标明确、背景完整、验收标准清晰的高质量提问。\n"
        "要求：\n"
        "- 明确任务目标、输入边界、约束条件与期望输出格式。\n"
        "- 保留原文中所有的 `{{变量}}` 占位符，不要删除或改名。\n"
        "- **只输出优化后的完整提示词本身**，不要在前后添加任何解释性寒暄或多余说明。"
    ),
}

STRATEGY_HINTS: Dict[str, str] = {
    "structured": "采用结构化分节（角色/目标/步骤/约束/输出格式），提升大模型指令遵循度。",
    "analytical": "强化推理深度、边界条件检查、反例自检与严谨论证。",
    "cot": "显式加入分步思维链（Chain-of-Thought）推理指引，降低复杂任务出错率。",
    "concise": "保持极高信息密度，去除冗余修饰词，节省 Token 同时确保约束不丢失。",
}


def _extract_variables(content: str) -> list[str]:
    seen = []
    for match in VAR_PATTERN.findall(content):
        if match not in seen:
            seen.append(match)
    return seen


async def _resolve_model_row(model_config_id: Optional[str]):
    async with get_db() as db:
        if model_config_id:
            cursor = await db.execute(
                "SELECT * FROM model_configs WHERE id = ?", (model_config_id,)
            )
            row = await cursor.fetchone()
            if row:
                return row
        cursor = await db.execute(
            "SELECT * FROM model_configs ORDER BY is_default DESC, created_at DESC LIMIT 1"
        )
        return await cursor.fetchone()


async def seed_default_prompts() -> None:
    async with get_db() as db:
        cursor = await db.execute("SELECT COUNT(*) FROM prompt_templates")
        row = await cursor.fetchone()
        if row and row[0] == 0:
            now = datetime.now(timezone.utc).isoformat()
            for item in DEFAULT_PROMPTS:
                pid = str(uuid.uuid4())
                variables = _extract_variables(item["content"])
                await db.execute(
                    """
                    INSERT INTO prompt_templates
                    (id, title, category, description, content, variables, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        pid,
                        item["title"],
                        item["category"],
                        item["description"],
                        item["content"],
                        json.dumps(variables, ensure_ascii=False),
                        now,
                        now,
                    ),
                )
            await db.commit()


class PromptCreate(BaseModel):
    title: str
    category: str = "通用"
    description: str = ""
    content: str


class PromptUpdate(BaseModel):
    title: Optional[str] = None
    category: Optional[str] = None
    description: Optional[str] = None
    content: Optional[str] = None


class PromptOptimizeRequest(BaseModel):
    prompt: str
    prompt_type: str = "system"       # 'system' | 'user'
    strategy: str = "structured"      # 'structured' | 'analytical' | 'cot' | 'concise'
    iterate_note: str = ""            # 若非空，则为多轮迭代改进要求
    parent_id: str = ""
    model_config_id: Optional[str] = None


class PromptCompareRequest(BaseModel):
    original_prompt: str
    optimized_prompt: str
    prompt_type: str = "system"       # 'system' | 'user'
    test_input: str                   # 测试输入内容
    model_config_id: Optional[str] = None


@router.get("")
async def list_prompts():
    await seed_default_prompts()
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM prompt_templates ORDER BY updated_at DESC"
        )
        rows = await cursor.fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item["variables"] = json.loads(item["variables"] or "[]")
            result.append(item)
        return result


@router.post("")
async def create_prompt(payload: PromptCreate):
    pid = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    variables = _extract_variables(payload.content)
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO prompt_templates
            (id, title, category, description, content, variables, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                pid,
                payload.title,
                payload.category,
                payload.description,
                payload.content,
                json.dumps(variables, ensure_ascii=False),
                now,
                now,
            ),
        )
        await db.commit()
    return {"id": pid, "variables": variables}


@router.put("/{prompt_id}")
async def update_prompt(prompt_id: str, payload: PromptUpdate):
    allowed = {"title", "category", "description", "content"}
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM prompt_templates WHERE id = ?", (prompt_id,))
        existing = await cursor.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Prompt template not found")

        updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if k in allowed}
        if "content" in updates:
            updates["variables"] = json.dumps(
                _extract_variables(updates["content"]), ensure_ascii=False
            )
        updates["updated_at"] = datetime.now(timezone.utc).isoformat()

        set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
        values = list(updates.values()) + [prompt_id]
        await db.execute(f"UPDATE prompt_templates SET {set_clause} WHERE id = ?", values)
        await db.commit()
    return {"id": prompt_id, "status": "updated"}


@router.delete("/{prompt_id}")
async def delete_prompt(prompt_id: str):
    async with get_db() as db:
        await db.execute("DELETE FROM prompt_templates WHERE id = ?", (prompt_id,))
        await db.commit()
    return {"id": prompt_id, "status": "deleted"}


# ==============================================================================
# Prompt Optimizer 模块（优化 / 多轮迭代 / A-B 对比评测 / 优化历史）
# ==============================================================================


@router.get("/optimizations")
async def list_optimizations(limit: int = 30):
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM prompt_optimizations ORDER BY created_at DESC LIMIT ?",
            (max(1, min(limit, 100)),),
        )
        return [dict(r) for r in await cursor.fetchall()]


@router.delete("/optimizations/{opt_id}")
async def delete_optimization(opt_id: str):
    async with get_db() as db:
        await db.execute("DELETE FROM prompt_optimizations WHERE id = ?", (opt_id,))
        await db.commit()
    return {"id": opt_id, "status": "deleted"}


@router.post("/optimize")
async def optimize_prompt_stream(
    payload: PromptOptimizeRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    raw_prompt = payload.prompt.strip()
    if not raw_prompt:
        raise HTTPException(status_code=400, detail="请输入需要优化的提示词")

    prompt_type = payload.prompt_type if payload.prompt_type in OPTIMIZER_META_PROMPTS else "system"
    strategy = payload.strategy if payload.strategy in STRATEGY_HINTS else "structured"
    model_row = await _resolve_model_row(payload.model_config_id)
    if not model_row:
        raise HTTPException(status_code=400, detail="请先在「设置 -> 模型管理」中配置至少一个大模型")

    system_instruction = (
        f"{OPTIMIZER_META_PROMPTS[prompt_type]}\n"
        f"- 优化策略：{STRATEGY_HINTS[strategy]}"
    )

    if payload.iterate_note.strip():
        user_msg = (
            f"请对以下当前版本的提示词进行**新一轮迭代优化**：\n\n"
            f"```\n{raw_prompt}\n```\n\n"
            f"本轮重点改进要求：\n{payload.iterate_note.strip()}\n\n"
            f"请直接输出迭代优化后的完整提示词。"
        )
    else:
        user_msg = f"请优化以下原始提示词：\n\n```\n{raw_prompt}\n```"

    provider = create_provider(
        ModelRuntimeConfig(
            provider=model_row["provider"],
            model_id=model_row["model_id"],
            base_url=model_row["base_url"],
            api_key=model_row["api_key"],
            temperature=0.4,
            max_tokens=model_row["max_tokens"],
        )
    )

    await record_audit_log(
        action="prompt.optimize",
        resource_type="prompt_optimization",
        summary=f"优化 Prompt ({prompt_type}/{strategy}{'·迭代' if payload.iterate_note.strip() else ''})",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )

    async def event_stream():
        chunks = []
        try:
            async for delta in provider.stream_chat(
                [ChatMessage(role="user", content=user_msg)],
                system_prompt=system_instruction,
            ):
                chunks.append(delta)
                yield f"data: {json.dumps({'type': 'delta', 'content': delta}, ensure_ascii=False)}\n\n"

            optimized_text = "".join(chunks).strip()
            opt_id = str(uuid.uuid4())
            now = datetime.now(timezone.utc).isoformat()
            async with get_db() as db:
                await db.execute(
                    """
                    INSERT INTO prompt_optimizations
                    (id, prompt_type, strategy, original_prompt, optimized_prompt, iterate_note, model_name, parent_id, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        opt_id,
                        prompt_type,
                        strategy,
                        raw_prompt,
                        optimized_text,
                        payload.iterate_note.strip(),
                        model_row["name"],
                        payload.parent_id,
                        now,
                    ),
                )
                await db.commit()

            yield f"data: {json.dumps({'type': 'done', 'id': opt_id, 'optimized_prompt': optimized_text}, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'message': str(exc)}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/compare")
async def compare_prompts_stream(payload: PromptCompareRequest):
    """并行流式运行原始 Prompt 与优化后 Prompt，并输出耗时对比。"""
    if not payload.original_prompt.strip() or not payload.optimized_prompt.strip():
        raise HTTPException(status_code=400, detail="原始与优化后的提示词均不能为空")
    if not payload.test_input.strip():
        raise HTTPException(status_code=400, detail="请输入用于对比测试的样例内容")

    model_row = await _resolve_model_row(payload.model_config_id)
    if not model_row:
        raise HTTPException(status_code=400, detail="请先在「设置 -> 模型管理」中配置至少一个大模型")

    runtime_cfg = ModelRuntimeConfig(
        provider=model_row["provider"],
        model_id=model_row["model_id"],
        base_url=model_row["base_url"],
        api_key=model_row["api_key"],
        temperature=model_row["temperature"],
        max_tokens=model_row["max_tokens"],
    )

    def _build_pair(prompt_text: str) -> tuple[list[ChatMessage], Optional[str]]:
        if payload.prompt_type == "system":
            return [ChatMessage(role="user", content=payload.test_input)], prompt_text
        merged = f"{prompt_text}\n\n---\n{payload.test_input}" if "{{input}}" not in prompt_text else prompt_text.replace("{{input}}", payload.test_input)
        return [ChatMessage(role="user", content=merged)], None

    async def event_stream():
        queue: asyncio.Queue = asyncio.Queue()

        async def run_side(side: str, prompt_text: str):
            t0 = time.perf_counter()
            provider = create_provider(runtime_cfg)
            msgs, sys_p = _build_pair(prompt_text)
            try:
                async for delta in provider.stream_chat(msgs, system_prompt=sys_p):
                    await queue.put({"type": "delta", "side": side, "content": delta})
                ms = int((time.perf_counter() - t0) * 1000)
                await queue.put({"type": "side_done", "side": side, "duration_ms": ms})
            except Exception as exc:
                await queue.put({"type": "side_error", "side": side, "message": str(exc)})

        t_orig = asyncio.create_task(run_side("original", payload.original_prompt))
        t_opt = asyncio.create_task(run_side("optimized", payload.optimized_prompt))

        finished = 0
        while finished < 2:
            evt = await queue.get()
            if evt["type"] in ("side_done", "side_error"):
                finished += 1
            yield f"data: {json.dumps(evt, ensure_ascii=False)}\n\n"

        await asyncio.gather(t_orig, t_opt, return_exceptions=True)
        yield f"data: {json.dumps({'type': 'compare_done'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")
