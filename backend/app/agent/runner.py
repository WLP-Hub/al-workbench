import json
import uuid
from pathlib import Path
from typing import Any, AsyncGenerator, Dict, List, Optional
from google import genai
from google.genai import types
from openai import AsyncOpenAI

from app.agent.tools import TOOL_DEFINITIONS, execute_agent_tool
from app.providers.base import ModelRuntimeConfig

READ_ONLY_TOOLS = {"update_plan", "list_files", "read_file", "search_code"}

AGENT_SYSTEM_PROMPT = """你是 AL 工作台的自主软件工程智能体（类似 Antigravity）。
你拥有工具可以浏览工程目录、读取文件、搜索代码、编辑/写入文件、运行终端命令以及更新任务步骤清单。

工作原则：
1. 面对多步工程任务时，先调用 `update_plan` 制定清晰步骤，并在推进过程中更新状态。
2. 先用 `list_files` / `search_code` / `read_file` 了解真实代码结构，再动手修改。
3. 修改代码后，尽量用 `run_command` 运行测试或构建验证。
4. 最终回复必须客观准确，只陈述你在工具输出中真实观察到的文件、符号和结果。"""


def _filter_tools(read_only: bool) -> List[dict]:
    if not read_only:
        return TOOL_DEFINITIONS
    return [t for t in TOOL_DEFINITIONS if t["name"] in READ_ONLY_TOOLS]


async def _run_tool_and_emit(
    root: Path,
    tool_name: str,
    args: Dict[str, Any],
    read_only: bool,
) -> tuple[str, List[dict]]:
    call_id = str(uuid.uuid4())[:8]
    events: List[dict] = [
        {"type": "tool_start", "id": call_id, "name": tool_name, "args": args}
    ]

    if read_only and tool_name not in READ_ONLY_TOOLS:
        res_text = f"当前处于只读安全模式，已阻止写入/执行工具 `{tool_name}`。"
        events.append(
            {"type": "tool_end", "id": call_id, "name": tool_name, "result": res_text, "ok": False}
        )
        return res_text, events

    try:
        res_text, meta = await execute_agent_tool(root, tool_name, args)
        if "plan_steps" in meta:
            events.append({"type": "plan_update", "steps": meta["plan_steps"]})
        if "file_changed" in meta:
            events.append({"type": "file_changed", "path": meta["file_changed"]})
        events.append(
            {
                "type": "tool_end",
                "id": call_id,
                "name": tool_name,
                "result": res_text[:1500],
                "ok": True,
            }
        )
        return res_text, events
    except Exception as exc:
        err_text = f"工具执行异常: {exc}"
        events.append(
            {"type": "tool_end", "id": call_id, "name": tool_name, "result": err_text, "ok": False}
        )
        return err_text, events


async def run_agent_loop(
    config: ModelRuntimeConfig,
    root: Path,
    goal: str,
    active_file_path: str = "",
    active_file_content: str = "",
    history: Optional[List[dict]] = None,
    read_only: bool = False,
    max_turns: int = 12,
) -> AsyncGenerator[dict, None]:
    tools = _filter_tools(read_only)
    context_note = ""
    if active_file_path:
        context_note = (
            f"\n\n[当前编辑器打开文件]: `{active_file_path}`\n"
            f"```\n{active_file_content[:4000]}\n```"
        )

    user_goal = f"工程根目录: `{root}`{context_note}\n\n用户任务: {goal}"

    if config.provider == "gemini":
        async for evt in _run_gemini_agent(config, root, user_goal, history or [], tools, read_only, max_turns):
            yield evt
    else:
        # OpenAI-compatible (also works for Ollama /v1 or fallback)
        async for evt in _run_openai_agent(config, root, user_goal, history or [], tools, read_only, max_turns):
            yield evt


async def _run_openai_agent(
    config: ModelRuntimeConfig,
    root: Path,
    user_goal: str,
    history: List[dict],
    tools: List[dict],
    read_only: bool,
    max_turns: int,
) -> AsyncGenerator[dict, None]:
    base_url = config.base_url.rstrip("/") if config.base_url else None
    if config.provider == "ollama" and not base_url:
        base_url = "http://127.0.0.1:11434/v1"
    elif config.provider == "ollama" and base_url and not base_url.endswith("/v1"):
        base_url = f"{base_url}/v1"

    client = AsyncOpenAI(
        api_key=config.api_key or "sk-no-key",
        base_url=base_url,
    )

    openai_tools = [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t["description"],
                "parameters": t["parameters"],
            },
        }
        for t in tools
    ]

    messages: List[dict] = [{"role": "system", "content": AGENT_SYSTEM_PROMPT}]
    for h in history[-8:]:
        if h.get("role") in ("user", "assistant") and h.get("content"):
            messages.append({"role": h["role"], "content": h["content"]})
    messages.append({"role": "user", "content": user_goal})

    for _ in range(max_turns):
        resp = await client.chat.completions.create(
            model=config.model_id,
            messages=messages,
            tools=openai_tools,
            temperature=config.temperature,
            max_tokens=config.max_tokens,
        )
        msg = resp.choices[0].message
        tool_calls = msg.tool_calls or []

        if msg.content:
            yield {"type": "assistant_delta", "content": msg.content}

        if not tool_calls:
            break

        messages.append(
            {
                "role": "assistant",
                "content": msg.content or "",
                "tool_calls": [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {
                            "name": tc.function.name,
                            "arguments": tc.function.arguments,
                        },
                    }
                    for tc in tool_calls
                ],
            }
        )

        for tc in tool_calls:
            try:
                args = json.loads(tc.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {}
            res_text, events = await _run_tool_and_emit(root, tc.function.name, args, read_only)
            for evt in events:
                yield evt
            messages.append(
                {
                    "role": "tool",
                    "tool_call_id": tc.id,
                    "content": res_text,
                }
            )

    yield {"type": "done"}


async def _run_gemini_agent(
    config: ModelRuntimeConfig,
    root: Path,
    user_goal: str,
    history: List[dict],
    tools: List[dict],
    read_only: bool,
    max_turns: int,
) -> AsyncGenerator[dict, None]:
    client = genai.Client(api_key=config.api_key)
    fn_decls = [
        types.FunctionDeclaration(
            name=t["name"],
            description=t["description"],
            parameters_json_schema=t["parameters"],
        )
        for t in tools
    ]
    gemini_tools = [types.Tool(function_declarations=fn_decls)]

    contents: List[types.Content] = []
    for h in history[-8:]:
        role = "user" if h.get("role") == "user" else "model"
        if h.get("content"):
            contents.append(types.Content(role=role, parts=[types.Part.from_text(text=h["content"])]))
    contents.append(types.Content(role="user", parts=[types.Part.from_text(text=user_goal)]))

    gen_cfg = types.GenerateContentConfig(
        system_instruction=AGENT_SYSTEM_PROMPT,
        tools=gemini_tools,
        temperature=config.temperature,
        max_output_tokens=config.max_tokens,
    )

    for _ in range(max_turns):
        resp = await client.aio.models.generate_content(
            model=config.model_id,
            contents=contents,
            config=gen_cfg,
        )
        if resp.text:
            yield {"type": "assistant_delta", "content": resp.text}

        fn_calls = resp.function_calls or []
        if not fn_calls:
            break

        if resp.candidates and resp.candidates[0].content:
            contents.append(resp.candidates[0].content)

        response_parts = []
        for fc in fn_calls:
            args = dict(fc.args) if fc.args else {}
            res_text, events = await _run_tool_and_emit(root, fc.name, args, read_only)
            for evt in events:
                yield evt
            response_parts.append(
                types.Part.from_function_response(
                    name=fc.name,
                    response={"result": res_text},
                )
            )
        contents.append(types.Content(role="user", parts=response_parts))

    yield {"type": "done"}
