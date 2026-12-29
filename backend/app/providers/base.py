from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import AsyncGenerator, List, Optional


@dataclass
class ChatMessage:
    role: str  # 'system' | 'user' | 'assistant'
    content: str


@dataclass
class ModelRuntimeConfig:
    provider: str  # 'openai' | 'gemini' | 'ollama'
    model_id: str
    base_url: str = ""
    api_key: str = ""
    temperature: float = 0.7
    max_tokens: int = 4096


class BaseLLMProvider(ABC):
    def __init__(self, config: ModelRuntimeConfig):
        self.config = config

    @abstractmethod
    async def stream_chat(
        self,
        messages: List[ChatMessage],
        system_prompt: Optional[str] = None,
    ) -> AsyncGenerator[str, None]:
        """Yield text chunks from the model."""
        yield ""

    @abstractmethod
    async def test_connection(self) -> tuple[bool, str]:
        """Test connectivity and return (ok, message)."""
        return False, "Not implemented"
