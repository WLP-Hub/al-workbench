import json
from typing import AsyncGenerator, List, Optional
import httpx

from app.providers.base import BaseLLMProvider, ChatMessage, ModelRuntimeConfig


class OllamaProvider(BaseLLMProvider):
    """Adapter for local Ollama server (/api/chat)."""

    def _base_url(self) -> str:
        return (self.config.base_url or "http://127.0.0.1:11434").rstrip("/")

    async def stream_chat(
        self,
        messages: List[ChatMessage],
        system_prompt: Optional[str] = None,
    ) -> AsyncGenerator[str, None]:
        formatted = []
        if system_prompt:
            formatted.append({"role": "system", "content": system_prompt})
        for msg in messages:
            if msg.role in ("system", "user", "assistant"):
                formatted.append({"role": msg.role, "content": msg.content})

        payload = {
            "model": self.config.model_id,
            "messages": formatted,
            "stream": True,
            "options": {
                "temperature": self.config.temperature,
                "num_predict": self.config.max_tokens,
            },
        }

        async with httpx.AsyncClient(timeout=120.0) as client:
            async with client.stream("POST", f"{self._base_url()}/api/chat", json=payload) as resp:
                resp.raise_for_status()
                async for line in resp.aiter_lines():
                    if not line:
                        continue
                    data = json.loads(line)
                    content = data.get("message", {}).get("content", "")
                    if content:
                        yield content

    async def test_connection(self) -> tuple[bool, str]:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(f"{self._base_url()}/api/tags")
                resp.raise_for_status()
                models = [m.get("name") for m in resp.json().get("models", [])]
                if self.config.model_id in models or any(
                    m.startswith(f"{self.config.model_id}:") for m in models
                ):
                    return True, f"Ollama 连接成功，已找到模型 {self.config.model_id}"
                return True, f"Ollama 服务可用，当前本地模型数: {len(models)}"
        except Exception as exc:
            return False, f"Ollama 连接失败: {exc}"
