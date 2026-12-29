# ==============================================================================
# Stage 1: 构建前端静态资源 (React + TypeScript + Vite)
# ==============================================================================
FROM node:22-alpine AS frontend-builder

WORKDIR /build/frontend

COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./
RUN npm run build


# ==============================================================================
# Stage 2: 生产运行镜像 (Python 3.12-slim + FastAPI 托管 API 与前端 SPA)
# ==============================================================================
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    AL_HOST=0.0.0.0 \
    AL_PORT=8765 \
    AL_RELOAD=false \
    AL_DATA_DIR=/app/data \
    AL_DB_PATH=/app/data/workbench.db \
    AL_UPLOAD_DIR=/app/data/uploads \
    AL_LOGS_DIR=/app/data/logs \
    AL_STATIC_DIR=/app/static \
    AL_WORKSPACE_ALLOWED_ROOTS=/app/workspace \
    AL_AUTH_ENABLED=true \
    AL_WORKSPACE_ENABLE_EXEC=false

WORKDIR /app

# 创建非 root 运行用户
RUN groupadd -r algroup && useradd -r -g algroup -m -d /home/aluser aluser

# 安装 Python 依赖
COPY backend/requirements.txt ./requirements.txt
RUN pip install --upgrade pip && pip install -r requirements.txt

# 复制后端代码与前端构建产物
COPY backend/main.py ./main.py
COPY backend/app/ ./app/
COPY --from=frontend-builder /build/frontend/dist ./static/

# 创建本地持久化目录与默认工作区挂载点
RUN mkdir -p /app/data/uploads /app/data/logs /app/workspace \
    && chown -R aluser:algroup /app

VOLUME ["/app/data", "/app/workspace"]

EXPOSE 8765

USER aluser

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=3)" || exit 1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8765", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*"]
