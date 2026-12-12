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
        default_factory=lambda: {"chat": "claude-haiku-5-5", "summary": "claude-haiku-5-5", "extraction": "claude-haiku-5-5"}
    )
    # G1: the summary plus the recent messages sent to the LLM, in tokens
    # (the system prompt comes on top). Step 2.5 keeps the history inside it.
    history_token_budget: int = Field(default=4000, gt=0)


settings = Settings()
