import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api import (
    agent,
    artifacts,
    auth,
    chat,
    logs,
    models,
    notes,
    prompts,
    rag,
    settings_api,
    team,
    workflows,
    workspace,
)
from app.core.bootstrap import seed_from_env
from app.core.config import settings
from app.core.database import init_db
from app.core.logging_system import setup_logging
from app.core.middleware import RequestContextMiddleware
from app.core.security import get_current_user

logger = logging.getLogger("al.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    setup_logging()
    await init_db()
    await seed_from_env()
    await team.seed_default_agents()
    logger.info("%s v%s 启动完成 (auth_enabled=%s)", settings.APP_NAME, settings.APP_VERSION, settings.AUTH_ENABLED)
    yield
    logger.info("%s 正在关闭...", settings.APP_NAME)


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    lifespan=lifespan,
)

# 请求追踪、安全响应头与访问日志中间件
app.add_middleware(RequestContextMiddleware)

# 收紧 CORS，仅允许明确配置的来源
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.get_cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 公开接口：健康检查 & 认证
app.include_router(auth.router)

# 业务接口：受认证保护（当 AL_AUTH_ENABLED=false 时自动以本地管理员放行）
_auth_deps = [Depends(get_current_user)]
app.include_router(models.router, dependencies=_auth_deps)
app.include_router(prompts.router, dependencies=_auth_deps)
app.include_router(rag.router, dependencies=_auth_deps)
app.include_router(chat.router, dependencies=_auth_deps)
app.include_router(workflows.router, dependencies=_auth_deps)
app.include_router(artifacts.router, dependencies=_auth_deps)
app.include_router(workspace.router, dependencies=_auth_deps)
app.include_router(agent.router, dependencies=_auth_deps)
app.include_router(team.router, dependencies=_auth_deps)
app.include_router(notes.router, dependencies=_auth_deps)
app.include_router(settings_api.router, dependencies=_auth_deps)
app.include_router(logs.router)  # 内部已使用 require_admin


@app.get("/api/health")
async def health_check():
    return {
        "status": "ok",
        "app": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "auth_enabled": settings.AUTH_ENABLED,
    }


# 生产 / Docker 单容器模式：托管前端构建产物 SPA
_static_dir: Path = settings.STATIC_DIR
if _static_dir.exists() and (_static_dir / "index.html").exists():
    assets_dir = _static_dir / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        target = (_static_dir / full_path).resolve()
        try:
            target.relative_to(_static_dir.resolve())
        except ValueError as exc:
            raise HTTPException(status_code=403, detail="Forbidden") from exc
        if target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(_static_dir / "index.html"))


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host=settings.HOST, port=settings.PORT, reload=settings.RELOAD)
