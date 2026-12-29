import secrets
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    APP_NAME: str = "AL Workbench"
    APP_VERSION: str = "0.2.0"
    HOST: str = "127.0.0.1"
    PORT: int = 8765
    RELOAD: bool = False
    LOG_LEVEL: str = "INFO"
    LOG_RETENTION_DAYS: int = 30

    BASE_DIR: Path = Path(__file__).resolve().parent.parent.parent
    DATA_DIR: Path = BASE_DIR / "data"
    DB_PATH: Path = DATA_DIR / "workbench.db"
    UPLOAD_DIR: Path = DATA_DIR / "uploads"
    LOGS_DIR: Path = DATA_DIR / "logs"
    STATIC_DIR: Path = BASE_DIR / "static"

    # 安全与鉴权
    AUTH_ENABLED: bool = True
    JWT_SECRET: str = ""
    ACCESS_TOKEN_EXPIRE_HOURS: int = 72
    COOKIE_SECURE: bool = False

    # CORS 允许来源（逗号分隔）
    CORS_ORIGINS: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:8765,http://127.0.0.1:8765,"
        "tauri://localhost,http://tauri.localhost,https://tauri.localhost"
    )

    # 工程工作区允许访问的根目录（逗号分隔，空则默认允许项目父目录）
    WORKSPACE_ALLOWED_ROOTS: str = ""
    WORKSPACE_ENABLE_EXEC: bool = True

    # 可选：通过环境变量预置默认大模型
    DEFAULT_LLM_NAME: str = ""
    DEFAULT_LLM_PROVIDER: str = ""   # openai | gemini | ollama
    DEFAULT_LLM_MODEL: str = ""
    DEFAULT_LLM_BASE_URL: str = ""
    DEFAULT_LLM_API_KEY: str = ""

    # 可选：通过环境变量自动初始化管理员（适合 Docker 无交互首次部署）
    INITIAL_ADMIN_USERNAME: str = ""
    INITIAL_ADMIN_PASSWORD: str = ""

    model_config = {
        "env_prefix": "AL_",
        "env_file": ".env",
        "extra": "ignore",
    }

    def get_cors_origins(self) -> List[str]:
        origins = [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]
        return origins

    def get_allowed_workspace_roots(self) -> List[Path]:
        if self.WORKSPACE_ALLOWED_ROOTS.strip():
            return [
                Path(p.strip()).resolve()
                for p in self.WORKSPACE_ALLOWED_ROOTS.split(",")
                if p.strip()
            ]
        return [self.BASE_DIR.parent.resolve()]

    def get_jwt_secret(self) -> str:
        if self.JWT_SECRET.strip():
            return self.JWT_SECRET.strip()
        secret_file = self.DATA_DIR / ".jwt_secret"
        if secret_file.exists():
            stored = secret_file.read_text(encoding="utf-8").strip()
            if stored:
                return stored
        generated = secrets.token_urlsafe(48)
        self.DATA_DIR.mkdir(parents=True, exist_ok=True)
        secret_file.write_text(generated, encoding="utf-8")
        try:
            secret_file.chmod(0o600)
        except OSError:
            pass
        return generated


settings = Settings()
settings.DATA_DIR.mkdir(parents=True, exist_ok=True)
settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
settings.LOGS_DIR.mkdir(parents=True, exist_ok=True)
