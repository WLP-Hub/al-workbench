from typing import AsyncGenerator, List, Optional
from openai import AsyncOpenAI

from app.providers.base import BaseLLMProvider, ChatMessage, ModelRuntimeConfig


class OpenAIProvider(BaseLLMProvider):
    """Adapter for OpenAI and OpenAI-compatible APIs (DeepSeek, Qwen, vLLM, LM Studio, etc.)."""

    def _create_client(self) -> AsyncOpenAI:
        kwargs = {
            "api_key": self.config.api_key or "sk-no-key-required",
        }
        if self.config.base_url:
            kwargs["base_url"] = self.config.base_url.rstrip("/")
        return AsyncOpenAI(**kwargs)

    async def stream_chat(
        self,
        messages: List[ChatMessage],
        system_prompt: Optional[str] = None,
    ) -> AsyncGenerator[str, None]:
        client = self._create_client()
        formatted = []
        if system_prompt:
            formatted.append({"role": "system", "content": system_prompt})
        for msg in messages:
            if msg.role in ("system", "user", "assistant"):
                formatted.append({"role": msg.role, "content": msg.content})

        stream = await client.chat.completions.create(
            model=self.config.model_id,
            messages=formatted,
            temperature=self.config.temperature,
            max_tokens=self.config.max_tokens,
            stream=True,
        )
        async for chunk in stream:
            if chunk.choices and chunk.choices[0].delta and chunk.choices[0].delta.content:
                yield chunk.choices[0].delta.content

    async def test_connection(self) -> tuple[bool, str]:
        try:
            client = self._create_client()
            resp = await client.chat.completions.create(
                model=self.config.model_id,
                messages=[{"role": "user", "content": "Hi"}],
                max_tokens=16,
            )
            text = resp.choices[0].message.content if resp.choices else ""
            return True, f"连接成功，模型响应: {text[:40]}"
        except Exception as exc:
            return False, f"连接失败: {exc}"
