from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# services/ai/.env, found from this file's location so it loads no matter
# which folder uvicorn or pytest is started from.
ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


class Settings(BaseSettings):
    """Settings read from environment variables or services/ai/.env."""

    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    llm_provider: str = "anthropic"
    llm_api_key: str = ""
    llm_model: str = "claude-haiku-5-5"
    # Informational only: uvicorn's --port decides the real port.
    ai_service_port: int = 8000
    llm_max_tokens: int = 1024
    llm_timeout_seconds: float = Field(default=20.0, gt=0)
    llm_max_attempts: int = Field(default=3, ge=1)
    llm_models_by_task: dict[str, str] = Field(
        default_factory=lambda: {"chat": "claude-haiku-5-5", "summary": "claude-haiku-5-5"}
    )
    # G1: the summary plus the recent messages sent to the LLM, in tokens
    # (the system prompt comes on top). Step 2.5 keeps the history inside it.
    history_token_budget: int = Field(default=4000, gt=0)

    # Phase 3: providers in fallback order, comma-separated (3.7-3.9). Empty means
    # LLM_PROVIDER alone. A provider without its key is skipped with a warning.
    llm_providers: str = ""
    openai_api_key: str = ""
    openai_base_url: str = ""  # empty = api.openai.com
    openai_model: str = "gpt-5-mini"
    openai_models_by_task: dict[str, str] = Field(default_factory=dict)
    # Ollama's OpenAI-compatible endpoint on this PC (3.8). No key needed.
    ollama_base_url: str = "http://localhost:11434/v1"
    ollama_model: str = "llama3.2"
    ollama_models_by_task: dict[str, str] = Field(default_factory=dict)
    # Extra prices in USD per 1M tokens, as JSON: {"gpt-5-mini": {"input": 0.25, "output": 2}}
    llm_prices_per_mtok: dict[str, dict[str, float]] = Field(default_factory=dict)
    # Circuit breaker (3.9): failures in a row before a provider is skipped, and for how long.
    circuit_failure_threshold: int = Field(default=3, ge=1)
    circuit_cooldown_seconds: float = Field(default=30.0, gt=0)

    # Phase 5: embeddings and reranking (fake = free, offline, word-based)
    embedding_provider: str = "fake"
    embedding_model: str = ""
    voyage_api_key: str = ""
    rerank_provider: str = "lexical"
    # How the chat uses the knowledge base (5.9, 5.11): "always" searches before
    # every reply; "tool" lets the model decide when to search.
    knowledge_mode: str = "always"
    # 10.1 prompt caching (Claude): cache the stable prefix of these tasks' calls.
    # Calls under the model's minimum cacheable length are simply not cached.
    prompt_cache: bool = True
    prompt_cache_tasks: list[str] = ["chat", "agent"]
    # Where services/ai calls apps/api back to search in "tool" mode, and the
    # shared secret it sends (same value as INTERNAL_TOKEN in apps/api/.env).
    api_internal_url: str = "http://localhost:4000"
    # Phase 6 guardrails: off | heuristic (free patterns) | llm (one small call)
    moderation: str = "heuristic"
    internal_token: str = ""

    def provider_order(self) -> list[str]:
        names = [p.strip().lower() for p in self.llm_providers.split(",") if p.strip()]
        return names or [self.llm_provider]

    def models_for(self, provider: str) -> tuple[dict[str, str], str]:
        """(task map, default model) for one provider."""
        if provider == "openai":
            return self.openai_models_by_task, self.openai_model
        if provider == "ollama":
            return self.ollama_models_by_task, self.ollama_model
        return self.llm_models_by_task, self.llm_model


settings = Settings()
