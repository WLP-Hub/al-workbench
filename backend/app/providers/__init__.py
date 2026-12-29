from app.providers.base import BaseLLMProvider, ModelRuntimeConfig
from app.providers.gemini_provider import GeminiProvider
from app.providers.ollama_provider import OllamaProvider
from app.providers.openai_provider import OpenAIProvider


def create_provider(config: ModelRuntimeConfig) -> BaseLLMProvider:
    provider_type = config.provider.lower()
    if provider_type == "openai":
        return OpenAIProvider(config)
    if provider_type == "gemini":
        return GeminiProvider(config)
    if provider_type == "ollama":
        return OllamaProvider(config)
    raise ValueError(f"Unsupported provider: {config.provider}")
