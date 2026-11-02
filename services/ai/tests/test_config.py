from pathlib import Path

from app.config import ENV_FILE, Settings


def test_env_file_is_services_ai_dotenv():
    services_ai = Path(__file__).resolve().parent.parent

    assert ENV_FILE == services_ai / ".env"
    assert Settings.model_config["env_file"] == ENV_FILE
