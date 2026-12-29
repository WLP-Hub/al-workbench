import logging
import uuid
from datetime import datetime, timezone

from app.core.config import settings
from app.core.database import get_db
from app.core.security import hash_password

logger = logging.getLogger("al.bootstrap")


async def seed_from_env() -> None:
    """Optional zero-touch seeding from AL_* env vars for Docker / server deployment."""
    now = datetime.now(timezone.utc).isoformat()

    # 1. Seed default LLM config if specified and model_configs is empty
    if settings.DEFAULT_LLM_PROVIDER and settings.DEFAULT_LLM_MODEL:
        async with get_db() as db:
            cursor = await db.execute("SELECT COUNT(*) FROM model_configs")
            count = (await cursor.fetchone())[0]
            if count == 0:
                model_id = str(uuid.uuid4())
                name = settings.DEFAULT_LLM_NAME or f"{settings.DEFAULT_LLM_PROVIDER.upper()} · {settings.DEFAULT_LLM_MODEL}"
                await db.execute(
                    """
                    INSERT INTO model_configs
                    (id, name, provider, model_id, base_url, api_key, temperature, max_tokens, is_default, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                    """,
                    (
                        model_id,
                        name,
                        settings.DEFAULT_LLM_PROVIDER.lower(),
                        settings.DEFAULT_LLM_MODEL,
                        settings.DEFAULT_LLM_BASE_URL,
                        settings.DEFAULT_LLM_API_KEY,
                        0.7,
                        4096,
                        now,
                    ),
                )
                await db.commit()
                logger.info("已根据环境变量预置默认大模型: %s (%s)", name, settings.DEFAULT_LLM_PROVIDER)

    # 2. Seed initial admin account if specified and users table is empty
    if settings.INITIAL_ADMIN_USERNAME and settings.INITIAL_ADMIN_PASSWORD:
        async with get_db() as db:
            cursor = await db.execute("SELECT COUNT(*) FROM users")
            count = (await cursor.fetchone())[0]
            if count == 0:
                user_id = str(uuid.uuid4())
                await db.execute(
                    """
                    INSERT INTO users
                    (id, username, password_hash, display_name, role, is_active, last_login_at, created_at)
                    VALUES (?, ?, ?, ?, 'admin', 1, '', ?)
                    """,
                    (
                        user_id,
                        settings.INITIAL_ADMIN_USERNAME.strip(),
                        hash_password(settings.INITIAL_ADMIN_PASSWORD),
                        "系统管理员",
                        now,
                    ),
                )
                await db.commit()
                logger.info("已根据环境变量初始化管理员账号: %s", settings.INITIAL_ADMIN_USERNAME.strip())
