import logging
import time
import uuid
from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.logging_system import write_access_log
from app.core.security import decode_access_token, extract_token_from_request, get_client_ip

logger = logging.getLogger("al.middleware")

SKIP_ACCESS_LOG_PATHS = {"/api/health", "/favicon.ico"}


class RequestContextMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())[:12]
        request.state.request_id = request_id
        start = time.perf_counter()

        # 尽量解析用户信息用于访问日志（即使路由不强制鉴权）
        user_id = ""
        username = ""
        token = extract_token_from_request(request)
        if token:
            payload = decode_access_token(token)
            if payload:
                user_id = str(payload.get("sub", ""))
                username = str(payload.get("username", ""))

        try:
            response = await call_next(request)
            status_code = response.status_code
        except Exception as exc:
            duration_ms = (time.perf_counter() - start) * 1000
            logger.exception("Unhandled exception on %s %s: %s", request.method, request.url.path, exc)
            if request.url.path.startswith("/api/") and request.url.path not in SKIP_ACCESS_LOG_PATHS:
                await write_access_log(
                    request_id=request_id,
                    user_id=user_id,
                    username=username,
                    method=request.method,
                    path=request.url.path,
                    query=request.url.query,
                    status_code=500,
                    duration_ms=duration_ms,
                    ip=get_client_ip(request),
                    user_agent=request.headers.get("User-Agent", ""),
                )
            return JSONResponse(
                status_code=500,
                content={"detail": "服务器内部错误", "request_id": request_id},
                headers={"X-Request-ID": request_id},
            )

        duration_ms = (time.perf_counter() - start) * 1000
        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "SAMEORIGIN"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"

        # 优先使用路由中挂载的真实用户
        state_user = getattr(request.state, "user", None)
        if state_user is not None:
            user_id = state_user.id
            username = state_user.username

        path = request.url.path
        if path.startswith("/api/") and path not in SKIP_ACCESS_LOG_PATHS:
            await write_access_log(
                request_id=request_id,
                user_id=user_id,
                username=username,
                method=request.method,
                path=path,
                query=request.url.query,
                status_code=status_code,
                duration_ms=duration_ms,
                ip=get_client_ip(request),
                user_agent=request.headers.get("User-Agent", ""),
            )

        return response
