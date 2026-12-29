from typing import AsyncGenerator, List, Optional
from google import genai
from google.genai import types

from app.providers.base import BaseLLMProvider, ChatMessage, ModelRuntimeConfig


class GeminiProvider(BaseLLMProvider):
    """Adapter for Google Gemini API using the official google-genai SDK."""

    def _create_client(self) -> genai.Client:
        return genai.Client(api_key=self.config.api_key)

    async def stream_chat(
        self,
        messages: List[ChatMessage],
        system_prompt: Optional[str] = None,
    ) -> AsyncGenerator[str, None]:
        client = self._create_client()

        contents = []
        system_parts = [system_prompt] if system_prompt else []
        for msg in messages:
            if msg.role == "system":
                system_parts.append(msg.content)
            elif msg.role == "user":
                contents.append(
                    types.Content(
                        role="user",
                        parts=[types.Part.from_text(text=msg.content)],
                    )
                )
            elif msg.role == "assistant":
                contents.append(
                    types.Content(
                        role="model",
                        parts=[types.Part.from_text(text=msg.content)],
                    )
                )

        config = types.GenerateContentConfig(
            temperature=self.config.temperature,
            max_output_tokens=self.config.max_tokens,
            system_instruction="\n\n".join(system_parts) if system_parts else None,
        )

        stream = await client.aio.models.generate_content_stream(
            model=self.config.model_id,
            contents=contents,
            config=config,
        )
        async for chunk in stream:
            if chunk.text:
                yield chunk.text

    async def test_connection(self) -> tuple[bool, str]:
        try:
            client = self._create_client()
            resp = await client.aio.models.generate_content(
                model=self.config.model_id,
                contents="Hi",
                config=types.GenerateContentConfig(max_output_tokens=16),
            )
            text = resp.text or ""
            return True, f"连接成功，模型响应: {text[:40]}"
        except Exception as exc:
            return False, f"连接失败: {exc}"
