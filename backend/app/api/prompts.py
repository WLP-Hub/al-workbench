import json
import re
import uuid
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.database import get_db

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


def _extract_variables(content: str) -> list[str]:
    seen = []
    for match in VAR_PATTERN.findall(content):
        if match not in seen:
            seen.append(match)
    return seen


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
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM prompt_templates WHERE id = ?", (prompt_id,))
        existing = await cursor.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Prompt template not found")

        updates = payload.model_dump(exclude_unset=True)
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
