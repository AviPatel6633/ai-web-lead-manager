from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Settings read from environment variables or services/ai/.env."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    llm_provider: str = "anthropic"
    llm_api_key: str = ""
    llm_model: str = "claude-haiku-5-5"
    ai_service_port: int = 8000
    llm_max_tokens: int = 1024
    llm_timeout_seconds: float = Field(default=20.0, gt=0)
    llm_max_attempts: int = Field(default=3, ge=1)
    llm_models_by_task: dict[str, str] = Field(default_factory=lambda: {"chat": "claude-haiku-5-5"})


settings = Settings()
