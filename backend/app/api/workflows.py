import json
import uuid
from collections import defaultdict, deque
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

router = APIRouter(prefix="/api/workflows", tags=["workflows"])


class WorkflowCreate(BaseModel):
    name: str
    description: str = ""
    nodes: List[Dict[str, Any]] = []
    edges: List[Dict[str, Any]] = []


class WorkflowUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    nodes: Optional[List[Dict[str, Any]]] = None
    edges: Optional[List[Dict[str, Any]]] = None


class WorkflowRunRequest(BaseModel):
    input_text: str
    nodes: Optional[List[Dict[str, Any]]] = None
    edges: Optional[List[Dict[str, Any]]] = None


def _topo_sort(nodes: List[dict], edges: List[dict]) -> List[dict]:
    """Topological sort with cycle detection."""
    node_map = {n["id"]: n for n in nodes}
    indegree = {n["id"]: 0 for n in nodes}
    adj = defaultdict(list)
    for e in edges:
        src, tgt = e.get("source"), e.get("target")
        if src in node_map and tgt in node_map:
            adj[src].append(tgt)
            indegree[tgt] += 1

    queue = deque([nid for nid, deg in indegree.items() if deg == 0])
    ordered = []
    while queue:
        curr = queue.popleft()
        ordered.append(node_map[curr])
        for nxt in adj[curr]:
            indegree[nxt] -= 1
            if indegree[nxt] == 0:
                queue.append(nxt)

    if len(ordered) != len(node_map):
        cycle_nodes = [nid for nid, deg in indegree.items() if deg > 0]
        raise ValueError(f"工作流存在循环依赖，无法执行（涉及节点: {', '.join(cycle_nodes)}）")
    return ordered


@router.get("")
async def list_workflows():
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM workflows ORDER BY updated_at DESC")
        rows = await cursor.fetchall()
        result = []
        for r in rows:
            item = dict(r)
            item["nodes"] = json.loads(item["nodes"] or "[]")
            item["edges"] = json.loads(item["edges"] or "[]")
            result.append(item)
        return result


@router.post("")
async def create_workflow(
    payload: WorkflowCreate,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    wid = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO workflows (id, name, description, nodes, edges, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                wid,
                payload.name,
                payload.description,
                json.dumps(payload.nodes, ensure_ascii=False),
                json.dumps(payload.edges, ensure_ascii=False),
                now,
                now,
            ),
        )
        await db.commit()
    await record_audit_log(
        action="workflow.create",
        resource_type="workflow",
        resource_id=wid,
        summary=f"创建工作流: {payload.name}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": wid, "name": payload.name}


@router.put("/{workflow_id}")
async def update_workflow(
    workflow_id: str,
    payload: WorkflowUpdate,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    async with get_db() as db:
        cursor = await db.execute("SELECT id FROM workflows WHERE id = ?", (workflow_id,))
        if not await cursor.fetchone():
            raise HTTPException(status_code=404, detail="Workflow not found")

        updates = payload.model_dump(exclude_unset=True)
        allowed_fields = {"name", "description", "nodes", "edges"}
        updates = {k: v for k, v in updates.items() if k in allowed_fields}
        if "nodes" in updates:
            updates["nodes"] = json.dumps(updates["nodes"], ensure_ascii=False)
        if "edges" in updates:
            updates["edges"] = json.dumps(updates["edges"], ensure_ascii=False)
        updates["updated_at"] = datetime.now(timezone.utc).isoformat()

        set_clause = ", ".join(f"{k} = ?" for k in updates.keys())
        values = list(updates.values()) + [workflow_id]
        await db.execute(f"UPDATE workflows SET {set_clause} WHERE id = ?", values)
        await db.commit()
    await record_audit_log(
        action="workflow.update",
        resource_type="workflow",
        resource_id=workflow_id,
        summary=f"更新工作流: {workflow_id}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": workflow_id, "status": "updated"}


@router.delete("/{workflow_id}")
async def delete_workflow(
    workflow_id: str,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    async with get_db() as db:
        await db.execute("DELETE FROM workflows WHERE id = ?", (workflow_id,))
        await db.commit()
    await record_audit_log(
        action="workflow.delete",
        resource_type="workflow",
        resource_id=workflow_id,
        summary=f"删除工作流: {workflow_id}",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )
    return {"id": workflow_id, "status": "deleted"}


@router.post("/{workflow_id}/run")
async def run_workflow(
    workflow_id: str,
    payload: WorkflowRunRequest,
    request: Request,
    user: CurrentUser = Depends(get_current_user),
):
    nodes = payload.nodes
    edges = payload.edges
    if nodes is None or edges is None:
        async with get_db() as db:
            cursor = await db.execute("SELECT * FROM workflows WHERE id = ?", (workflow_id,))
            row = await cursor.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Workflow not found")
            nodes = json.loads(row["nodes"] or "[]")
            edges = json.loads(row["edges"] or "[]")

    try:
        ordered_nodes = _topo_sort(nodes, edges)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    incoming_map = defaultdict(list)
    for e in edges:
        if e.get("source") and e.get("target"):
            incoming_map[e["target"]].append(e["source"])

    await record_audit_log(
        action="workflow.run",
        resource_type="workflow",
        resource_id=workflow_id,
        summary=f"运行工作流 ({len(ordered_nodes)} 节点)",
        user_id=user.id,
        username=user.username,
        ip=get_client_ip(request),
    )

    async def event_stream():
        outputs: Dict[str, str] = {}

        for node in ordered_nodes:
            nid = node["id"]
            data = node.get("data", {})
            ntype = data.get("nodeType", node.get("type", "llm"))
            label = data.get("label", nid)

            yield f"data: {json.dumps({'type': 'node_start', 'node_id': nid, 'label': label}, ensure_ascii=False)}\n\n"

            parent_ids = incoming_map.get(nid, [])
            upstream_text = "\n\n".join(outputs.get(pid, "") for pid in parent_ids if outputs.get(pid))
            context_input = upstream_text or payload.input_text

            try:
                if ntype == "input":
                    result = payload.input_text
                elif ntype == "rag":
                    kb_id = data.get("kbId", "")
                    if not kb_id:
                        result = "[未指定知识库，直接透传输入]\n" + context_input
                    else:
                        hits = await search_kb_chunks(kb_id, context_input, top_k=3)
                        result = "\n\n".join(
                            f"[{h['filename']}] {h['content']}" for h in hits
                        ) or "未检索到相关内容"
                elif ntype == "llm":
                    model_config_id = data.get("modelConfigId", "")
                    prompt_tpl = data.get("prompt", "{{input}}")
                    rendered_prompt = prompt_tpl.replace("{{input}}", context_input)

                    async with get_db() as db:
                        if model_config_id:
                            c = await db.execute(
                                "SELECT * FROM model_configs WHERE id = ?", (model_config_id,)
                            )
                        else:
                            c = await db.execute(
                                "SELECT * FROM model_configs ORDER BY is_default DESC, created_at DESC LIMIT 1"
                            )
                        m_row = await c.fetchone()

                    if not m_row:
                        raise RuntimeError("未找到可用的模型配置，请先在设置中添加模型")

                    provider = create_provider(
                        ModelRuntimeConfig(
                            provider=m_row["provider"],
                            model_id=m_row["model_id"],
                            base_url=m_row["base_url"],
                            api_key=m_row["api_key"],
                            temperature=m_row["temperature"],
                            max_tokens=m_row["max_tokens"],
                        )
                    )
                    chunks = []
                    async for delta in provider.stream_chat(
                        [ChatMessage(role="user", content=rendered_prompt)],
                        system_prompt=data.get("systemPrompt") or None,
                    ):
                        chunks.append(delta)
                        yield f"data: {json.dumps({'type': 'node_delta', 'node_id': nid, 'content': delta}, ensure_ascii=False)}\n\n"
                    result = "".join(chunks)
                elif ntype == "condition":
                    keyword = data.get("keyword", "")
                    matched = keyword in context_input if keyword else True
                    result = context_input if matched else f"[条件未命中 '{keyword}']\n{context_input}"
                else:
                    result = context_input

                outputs[nid] = result
                yield f"data: {json.dumps({'type': 'node_done', 'node_id': nid, 'output': result}, ensure_ascii=False)}\n\n"
            except Exception as exc:
                yield f"data: {json.dumps({'type': 'node_error', 'node_id': nid, 'error': str(exc)}, ensure_ascii=False)}\n\n"
                return

        yield f"data: {json.dumps({'type': 'workflow_done', 'outputs': outputs}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")
