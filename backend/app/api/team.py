import json
import logging
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.api.rag import search_kb_chunks
from app.core.database import get_db
from app.core.logging_system import record_audit_log
from app.core.security import CurrentUser, get_client_ip, get_current_user
from app.providers import create_provider
from app.providers.base import ChatMessage, ModelRuntimeConfig

logger = logging.getLogger("al.team")
router = APIRouter(prefix="/api/team", tags=["multi-agent"])

BUILTIN_AGENTS = [
    {
        "id": "builtin-supervisor",
        "name": "总指挥官 · Nova",
        "role_title": "任务拆解与统筹调度",
        "description": "理解你的最终目标，合理拆解为子任务并分派给专家 Agent，最后统筹汇总产出。",
        "avatar_color": "amber",
        "system_prompt": (
            "你是 AL 个人工作台的多 Agent 总指挥官（Supervisor）。"
            "你的核心职责是：\n"
            "1. 精准理解用户的复杂目标。\n"
            "2. 把目标拆解为清晰、可执行、低耦合的子任务，并指派给最合适的专家 Agent。\n"
            "3. 汇总所有专家的汇报，去重提炼，输出一份结构清晰、立即可落地的最终交付物。"
        ),
        "is_supervisor": 1,
    },
    {
        "id": "builtin-architect",
        "name": "架构规划师 · Atlas",
        "role_title": "系统架构与方案设计",
        "description": "擅长需求分析、技术选型、模块拆分、边界条件评估与 Mermaid 架构图设计。",
        "avatar_color": "blue",
        "system_prompt": (
            "你是资深系统架构师与产品规划专家。请以结构化视角输出方案设计、核心模块划分、"
            "关键数据流（必要时附 Mermaid 图）以及主要风险与取舍建议，语言精炼务实。"
        ),
        "is_supervisor": 0,
    },
    {
        "id": "builtin-researcher",
        "name": "资料研究员 · Sage",
        "role_title": "知识检索与深度分析",
        "description": "擅长从知识库和给定背景中提取关键事实、对比分析并给出有据可依的结论。",
        "avatar_color": "emerald",
        "system_prompt": (
            "你是严谨的研究与资料分析员。请优先依据提供的知识库参考资料与上下文进行归纳对比，"
            "明确区分事实与推断，并给出关键论点、数据与待验证假设。"
        ),
        "is_supervisor": 0,
    },
    {
        "id": "builtin-coder",
        "name": "全栈工程师 · Forge",
        "role_title": "代码实现与技术落地",
        "description": "擅长编写清晰、健壮、可维护的代码、配置脚本与自动化工具。",
        "avatar_color": "violet",
        "system_prompt": (
            "你是实战派全栈软件工程师。请直接给出干净、结构良好、可直接运行的代码实现或改造步骤，"
            "注意错误处理与边界条件，避免空泛说教。"
        ),
        "is_supervisor": 0,
    },
    {
        "id": "builtin-reviewer",
        "name": "审查测试官 · Guard",
        "role_title": "质量把关与风险评审",
        "description": "擅长找出方案漏洞、安全隐患、逻辑冲突与测试盲区，并给出修正建议。",
        "avatar_color": "rose",
        "system_prompt": (
            "你是挑剔但建设性的质量审查与测试专家。请检查前面阶段产出的方案或代码，"
            "指出潜在 Bug、安全风险、遗漏场景，并列出可执行的验证清单与改进项。"
        ),
        "is_supervisor": 0,
    },
    {
        "id": "builtin-writer",
        "name": "内容汇报师 · Muse",
        "role_title": "文档润色与成果表达",
        "description": "擅长将复杂技术或分析内容整理成易读的报告、周报、演讲稿或操作指南。",
        "avatar_color": "sky",
        "system_prompt": (
            "你是专业的技术写作与汇报表达专家。请把复杂的分析或方案转化为逻辑清晰、"
            "重点突出、排版美观且适合直接分享或执行的中文文档。"
        ),
        "is_supervisor": 0,
    },
]


async def seed_default_agents() -> None:
    async with get_db() as db:
        cursor = await db.execute("SELECT COUNT(*) FROM agent_profiles")
        count = (await cursor.fetchone())[0]
        if count > 0:
            return
        now = datetime.now(timezone.utc).isoformat()
        for a in BUILTIN_AGENTS:
            await db.execute(
                """
                INSERT INTO agent_profiles
                (id, name, role_title, description, avatar_color, system_prompt, model_config_id, kb_id, is_supervisor, is_builtin, enabled, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, '', '', ?, 1, 1, ?, ?)
                """,
                (
                    a["id"],
                    a["name"],
                    a["role_title"],
                    a["description"],
                    a["avatar_color"],
                    a["system_prompt"],
                    a["is_supervisor"],
                    now,
                    now,
                ),
            )
        await db.commit()


class AgentProfileCreate(BaseModel):
    name: str
    role_title: str
    description: str = ""
    avatar_color: str = "blue"
    system_prompt: str
    model_config_id: str = ""
    kb_id: str = ""
    is_supervisor: bool = False
    enabled: bool = True


class AgentProfileUpdate(BaseModel):
    name: Optional[str] = None
    role_title: Optional[str] = None
    description: Optional[str] = None
    avatar_color: Optional[str] = None
    system_prompt: Optional[str] = None
    model_config_id: Optional[str] = None
    kb_id: Optional[str] = None
    is_supervisor: Optional[bool] = None
    enabled: Optional[bool] = None


class TeamRunRequest(BaseModel):
    goal: str
    supervisor_id: str = ""
    agent_ids: List[str] = []
    kb_id: str = ""
    max_subtasks: int = 4


@router.get("/agents")
async def list_agents():
    await seed_default_agents()
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM agent_profiles ORDER BY is_supervisor DESC, is_builtin DESC, created_at ASC"
        )
        rows = await cursor.fetchall()
        return [
            dict(r)
            | {
                "is_supervisor": bool(r["is_supervisor"]),
                "is_builtin": bool(r["is_builtin"]),
                "enabled": bool(r["enabled"]),
            }
            for r in rows
        ]


@router.post("/agents")
async def create_agent(
    payload: AgentProfileCreate,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    await seed_default_agents()
    aid = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO agent_profiles
            (id, name, role_title, description, avatar_color, system_prompt, model_config_id, kb_id, is_supervisor, is_builtin, enabled, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
            """,
            (
                aid,
                payload.name.strip(),
                payload.role_title.strip(),
                payload.description.strip(),
                payload.avatar_color,
                payload.system_prompt.strip(),
                payload.model_config_id,
                payload.kb_id,
                1 if payload.is_supervisor else 0,
                1 if payload.enabled else 0,
                now,
                now,
            ),
        )
        await db.commit()
    await record_audit_log(
        action="team.agent_create",
        resource_type="agent_profile",
        resource_id=aid,
        summary=f"创建 Agent 角色: {payload.name} ({payload.role_title})",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": aid, "status": "created"}


@router.put("/agents/{agent_id}")
async def update_agent(
    agent_id: str,
    payload: AgentProfileUpdate,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    allowed = {
        "name",
        "role_title",
        "description",
        "avatar_color",
        "system_prompt",
        "model_config_id",
        "kb_id",
        "is_supervisor",
        "enabled",
    }
    async with get_db() as db:
        cursor = await db.execute("SELECT id, name FROM agent_profiles WHERE id = ?", (agent_id,))
        row = await cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Agent 角色不存在")
        updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if k in allowed}
        if "is_supervisor" in updates:
            updates["is_supervisor"] = 1 if updates["is_supervisor"] else 0
        if "enabled" in updates:
            updates["enabled"] = 1 if updates["enabled"] else 0
        updates["updated_at"] = datetime.now(timezone.utc).isoformat()
        set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
        await db.execute(
            f"UPDATE agent_profiles SET {set_clause} WHERE id = ?",
            list(updates.values()) + [agent_id],
        )
        await db.commit()
    await record_audit_log(
        action="team.agent_update",
        resource_type="agent_profile",
        resource_id=agent_id,
        summary=f"更新 Agent 角色: {row['name']}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": agent_id, "status": "updated"}


@router.delete("/agents/{agent_id}")
async def delete_agent(
    agent_id: str,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    async with get_db() as db:
        await db.execute("DELETE FROM agent_profiles WHERE id = ?", (agent_id,))
        await db.commit()
    await record_audit_log(
        action="team.agent_delete",
        resource_type="agent_profile",
        resource_id=agent_id,
        summary=f"删除 Agent 角色: {agent_id}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": agent_id, "status": "deleted"}


async def _resolve_model_row(model_config_id: str):
    async with get_db() as db:
        if model_config_id:
            c = await db.execute("SELECT * FROM model_configs WHERE id = ?", (model_config_id,))
            row = await c.fetchone()
            if row:
                return row
        c = await db.execute(
            "SELECT * FROM model_configs ORDER BY is_default DESC, created_at DESC LIMIT 1"
        )
        return await c.fetchone()


def _extract_json_array(text: str) -> Optional[List[Dict[str, Any]]]:
    match = re.search(r"\[[\s\S]*\]", text)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
        if isinstance(data, list) and data:
            return [item for item in data if isinstance(item, dict)]
    except json.JSONDecodeError:
        return None
    return None


@router.post("/run")
async def run_multi_agent_team(
    payload: TeamRunRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    await seed_default_agents()
    goal = payload.goal.strip()
    if not goal:
        raise HTTPException(status_code=400, detail="请输入协作任务目标")

    async with get_db() as db:
        all_rows = [
            dict(r)
            for r in await (
                await db.execute("SELECT * FROM agent_profiles WHERE enabled = 1 ORDER BY created_at ASC")
            ).fetchall()
        ]

    supervisor = next(
        (a for a in all_rows if a["id"] == payload.supervisor_id),
        next((a for a in all_rows if a["is_supervisor"]), all_rows[0] if all_rows else None),
    )
    if not supervisor:
        raise HTTPException(status_code=400, detail="没有可用的总指挥 Agent，请先创建角色")

    workers = [
        a for a in all_rows
        if a["id"] != supervisor["id"] and (not payload.agent_ids or a["id"] in payload.agent_ids)
    ]
    if not workers:
        raise HTTPException(status_code=400, detail="请至少选择 1 个专家 Agent 参与协作")

    default_model = await _resolve_model_row(supervisor["model_config_id"])
    if not default_model:
        raise HTTPException(status_code=400, detail="请先在「设置 -> 模型管理」中配置至少一个大模型")

    run_id = str(uuid.uuid4())
    started_at_iso = datetime.now(timezone.utc).isoformat()
    max_subtasks = max(1, min(payload.max_subtasks, 6))

    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO team_runs (id, goal, supervisor_id, selected_agent_ids, status, plan_json, steps_json, final_summary, total_duration_ms, created_at, completed_at)
            VALUES (?, ?, ?, ?, 'running', '[]', '[]', '', 0, ?, '')
            """,
            (
                run_id,
                goal,
                supervisor["id"],
                json.dumps([w["id"] for w in workers], ensure_ascii=False),
                started_at_iso,
            ),
        )
        await db.commit()

    await record_audit_log(
        action="team.run_start",
        resource_type="team_run",
        resource_id=run_id,
        summary=f"启动多 Agent 协作 ({len(workers)} 位专家): {goal[:80]}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )

    def _emit(evt: dict) -> str:
        return f"data: {json.dumps(evt, ensure_ascii=False)}\n\n"

    async def stream_orchestration():
        t0 = time.perf_counter()
        plan_items: List[Dict[str, Any]] = []
        steps_records: List[Dict[str, Any]] = []
        final_chunks: List[str] = []

        try:
            yield _emit(
                {
                    "type": "run_start",
                    "run_id": run_id,
                    "supervisor": {
                        "id": supervisor["id"],
                        "name": supervisor["name"],
                        "role_title": supervisor["role_title"],
                        "avatar_color": supervisor["avatar_color"],
                    },
                }
            )

            # ==================== 阶段 1：总指挥拆解任务 ====================
            yield _emit({"type": "phase", "phase": "planning", "message": f"{supervisor['name']} 正在分析目标并拆解子任务..."})

            roster_desc = "\n".join(
                f"- id: \"{w['id']}\" | 名称: {w['name']} | 职责: {w['role_title']} | 擅长: {w['description']}"
                for w in workers
            )
            plan_prompt = (
                f"用户目标：\n{goal}\n\n"
                f"你手下可调遣的专家 Agent 团队如下：\n{roster_desc}\n\n"
                f"请把任务拆解为不超过 {max_subtasks} 个按顺序执行的子任务，只输出一个严格的 JSON 数组，不要输出多余说明文字。\n"
                f"每个对象格式：\n"
                f'{{"title": "简短任务标题", "agent_id": "上面列表中的某个id", "instruction": "给该专家的具体执行指令"}}'
            )

            sup_provider = create_provider(
                ModelRuntimeConfig(
                    provider=default_model["provider"],
                    model_id=default_model["model_id"],
                    base_url=default_model["base_url"],
                    api_key=default_model["api_key"],
                    temperature=0.3,
                    max_tokens=1500,
                )
            )
            plan_raw_parts: List[str] = []
            async for delta in sup_provider.stream_chat(
                [ChatMessage(role="user", content=plan_prompt)],
                system_prompt=supervisor["system_prompt"],
            ):
                plan_raw_parts.append(delta)

            parsed = _extract_json_array("".join(plan_raw_parts))
            worker_map = {w["id"]: w for w in workers}
            if parsed:
                for idx, item in enumerate(parsed[:max_subtasks]):
                    aid = str(item.get("agent_id", ""))
                    if aid not in worker_map:
                        aid = workers[idx % len(workers)]["id"]
                    w = worker_map[aid]
                    plan_items.append(
                        {
                            "index": idx + 1,
                            "title": str(item.get("title") or f"阶段 {idx + 1}：{w['role_title']}"),
                            "agent_id": w["id"],
                            "agent_name": w["name"],
                            "role_title": w["role_title"],
                            "avatar_color": w["avatar_color"],
                            "instruction": str(item.get("instruction") or goal),
                            "status": "pending",
                        }
                    )
            else:
                # 智能兜底：依次交给所选专家协同完成
                for idx, w in enumerate(workers[:max_subtasks]):
                    plan_items.append(
                        {
                            "index": idx + 1,
                            "title": f"{w['role_title']}",
                            "agent_id": w["id"],
                            "agent_name": w["name"],
                            "role_title": w["role_title"],
                            "avatar_color": w["avatar_color"],
                            "instruction": f"请从「{w['role_title']}」角度完成用户目标：{goal}",
                            "status": "pending",
                        }
                    )

            yield _emit({"type": "plan_ready", "plan": plan_items})

            # ==================== 阶段 2：专家依次执行 ====================
            yield _emit({"type": "phase", "phase": "executing", "message": "各专家 Agent 正在按计划协作执行..."})

            prior_outputs: List[str] = []
            for item in plan_items:
                w = worker_map[item["agent_id"]]
                step_t0 = time.perf_counter()
                w_model = await _resolve_model_row(w["model_config_id"]) or default_model
                kb_id = w["kb_id"] or payload.kb_id

                yield _emit(
                    {
                        "type": "step_start",
                        "index": item["index"],
                        "agent_id": w["id"],
                        "agent_name": w["name"],
                        "role_title": w["role_title"],
                        "avatar_color": w["avatar_color"],
                        "title": item["title"],
                        "model_name": w_model["name"],
                    }
                )

                rag_note = ""
                citations = []
                if kb_id:
                    hits = await search_kb_chunks(kb_id, f"{goal} {item['instruction']}", top_k=3)
                    relevant = [h for h in hits if h["score"] > 0.05]
                    if relevant:
                        citations = relevant
                        rag_note = "\n\n【关联知识库参考】\n" + "\n---\n".join(
                            f"[{h['filename']}] {h['content']}" for h in relevant
                        )

                history_ctx = ""
                if prior_outputs:
                    history_ctx = "\n\n【前序专家已完成的工作成果】\n" + "\n\n".join(prior_outputs[-3:])

                worker_prompt = (
                    f"全局目标：{goal}\n\n"
                    f"总指挥分配给你的当前子任务：{item['title']}\n"
                    f"具体要求：{item['instruction']}"
                    f"{history_ctx}"
                    f"{rag_note}\n\n"
                    f"请高质量完成你的职责部分，直接输出结论、方案或代码。"
                )

                w_provider = create_provider(
                    ModelRuntimeConfig(
                        provider=w_model["provider"],
                        model_id=w_model["model_id"],
                        base_url=w_model["base_url"],
                        api_key=w_model["api_key"],
                        temperature=w_model["temperature"],
                        max_tokens=w_model["max_tokens"],
                    )
                )

                step_chunks: List[str] = []
                async for delta in w_provider.stream_chat(
                    [ChatMessage(role="user", content=worker_prompt)],
                    system_prompt=w["system_prompt"],
                ):
                    step_chunks.append(delta)
                    yield _emit({"type": "step_delta", "index": item["index"], "content": delta})

                step_output = "".join(step_chunks)
                step_ms = int((time.perf_counter() - step_t0) * 1000)
                prior_outputs.append(f"### {w['name']}（{item['title']}）\n{step_output[:2500]}")

                record = {
                    "index": item["index"],
                    "title": item["title"],
                    "agent_id": w["id"],
                    "agent_name": w["name"],
                    "role_title": w["role_title"],
                    "avatar_color": w["avatar_color"],
                    "model_name": w_model["name"],
                    "instruction": item["instruction"],
                    "output": step_output,
                    "citations": citations,
                    "duration_ms": step_ms,
                    "status": "done",
                }
                steps_records.append(record)
                yield _emit({"type": "step_done", "step": record})

            # ==================== 阶段 3：总指挥汇总最终交付 ====================
            yield _emit(
                {
                    "type": "phase",
                    "phase": "synthesizing",
                    "message": f"{supervisor['name']} 正在审校并汇总最终交付成果...",
                }
            )

            all_reports = "\n\n---\n\n".join(
                f"### 子任务 {s['index']}：{s['title']}（执行者：{s['agent_name']}）\n{s['output']}"
                for s in steps_records
            )
            synth_prompt = (
                f"用户原始目标：\n{goal}\n\n"
                f"以下是团队各专家提交的工作成果：\n\n{all_reports}\n\n"
                f"请你作为总指挥官，对以上内容进行统筹整合、去重提炼与质量把关，输出一份**结构清晰、重点突出、可直接落地执行**的最终汇总报告。"
                f"并在末尾附上一份简短的「下一步行动清单」。"
            )

            synth_provider = create_provider(
                ModelRuntimeConfig(
                    provider=default_model["provider"],
                    model_id=default_model["model_id"],
                    base_url=default_model["base_url"],
                    api_key=default_model["api_key"],
                    temperature=0.5,
                    max_tokens=default_model["max_tokens"],
                )
            )
            async for delta in synth_provider.stream_chat(
                [ChatMessage(role="user", content=synth_prompt)],
                system_prompt=supervisor["system_prompt"],
            ):
                final_chunks.append(delta)
                yield _emit({"type": "final_delta", "content": delta})

            final_summary = "".join(final_chunks)
            total_ms = int((time.perf_counter() - t0) * 1000)
            done_at = datetime.now(timezone.utc).isoformat()

            async with get_db() as db:
                await db.execute(
                    """
                    UPDATE team_runs
                    SET status = 'completed', plan_json = ?, steps_json = ?, final_summary = ?, total_duration_ms = ?, completed_at = ?
                    WHERE id = ?
                    """,
                    (
                        json.dumps(plan_items, ensure_ascii=False),
                        json.dumps(steps_records, ensure_ascii=False),
                        final_summary,
                        total_ms,
                        done_at,
                        run_id,
                    ),
                )
                await db.commit()

            yield _emit(
                {
                    "type": "team_done",
                    "run_id": run_id,
                    "total_duration_ms": total_ms,
                    "final_summary": final_summary,
                }
            )
        except Exception as exc:
            logger.exception("多 Agent 协作执行失败: run_id=%s err=%s", run_id, exc)
            total_ms = int((time.perf_counter() - t0) * 1000)
            async with get_db() as db:
                await db.execute(
                    "UPDATE team_runs SET status = 'failed', plan_json = ?, steps_json = ?, total_duration_ms = ?, completed_at = ? WHERE id = ?",
                    (
                        json.dumps(plan_items, ensure_ascii=False),
                        json.dumps(steps_records, ensure_ascii=False),
                        total_ms,
                        datetime.now(timezone.utc).isoformat(),
                        run_id,
                    ),
                )
                await db.commit()
            yield _emit({"type": "error", "message": str(exc)})

    return StreamingResponse(stream_orchestration(), media_type="text/event-stream")


@router.get("/runs")
async def list_team_runs():
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT id, goal, supervisor_id, status, total_duration_ms, created_at, completed_at FROM team_runs ORDER BY created_at DESC LIMIT 30"
        )
        return [dict(r) for r in await cursor.fetchall()]


@router.get("/runs/{run_id}")
async def get_team_run(run_id: str):
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM team_runs WHERE id = ?", (run_id,))
        row = await cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="协作记录不存在")
        item = dict(row)
        item["selected_agent_ids"] = json.loads(item["selected_agent_ids"] or "[]")
        item["plan_json"] = json.loads(item["plan_json"] or "[]")
        item["steps_json"] = json.loads(item["steps_json"] or "[]")
        return item


@router.delete("/runs/{run_id}")
async def delete_team_run(run_id: str):
    async with get_db() as db:
        await db.execute("DELETE FROM team_runs WHERE id = ?", (run_id,))
        await db.commit()
    return {"id": run_id, "status": "deleted"}
