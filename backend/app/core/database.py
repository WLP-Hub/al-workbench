import aiosqlite
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from app.core.config import settings


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    display_name TEXT DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user',   -- 'admin' | 'user'
    is_active INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_configs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    provider TEXT NOT NULL,           -- 'openai' | 'gemini' | 'ollama'
    model_id TEXT NOT NULL,
    base_url TEXT DEFAULT '',
    api_key TEXT DEFAULT '',
    temperature REAL DEFAULT 0.7,
    max_tokens INTEGER DEFAULT 4096,
    is_default INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT DEFAULT '',
    title TEXT NOT NULL,
    model_config_id TEXT DEFAULT '',
    system_prompt TEXT DEFAULT '',
    kb_id TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,               -- 'user' | 'assistant' | 'system'
    content TEXT NOT NULL,
    citations TEXT DEFAULT '[]',      -- JSON array of RAG citations
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS prompt_templates (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT DEFAULT '通用',
    description TEXT DEFAULT '',
    content TEXT NOT NULL,
    variables TEXT DEFAULT '[]',      -- JSON array of variable names
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_bases (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    embedding_provider TEXT DEFAULT 'local', -- 'local' | 'openai' | 'gemini'
    embedding_model TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_documents (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    file_path TEXT NOT NULL,
    file_size INTEGER DEFAULT 0,
    chunk_count INTEGER DEFAULT 0,
    status TEXT DEFAULT 'ready',
    created_at TEXT NOT NULL,
    FOREIGN KEY (kb_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS kb_chunks (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    embedding TEXT NOT NULL,          -- JSON float array
    FOREIGN KEY (kb_id) REFERENCES knowledge_bases(id) ON DELETE CASCADE,
    FOREIGN KEY (doc_id) REFERENCES kb_documents(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS workflows (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    nodes TEXT DEFAULT '[]',          -- JSON array of React Flow nodes
    edges TEXT DEFAULT '[]',          -- JSON array of React Flow edges
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY,
    conversation_id TEXT DEFAULT '',
    title TEXT NOT NULL,
    artifact_type TEXT NOT NULL,      -- 'code' | 'html' | 'markdown' | 'mermaid' | 'svg'
    language TEXT DEFAULT 'text',
    content TEXT NOT NULL,
    version INTEGER DEFAULT 1,
    created_at TEXT NOT NULL
);

-- 用户访问日志
CREATE TABLE IF NOT EXISTS access_logs (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    user_id TEXT DEFAULT '',
    username TEXT DEFAULT '',
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    query TEXT DEFAULT '',
    status_code INTEGER NOT NULL,
    duration_ms REAL NOT NULL,
    ip TEXT DEFAULT '',
    user_agent TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

-- 用户操作日志（审计日志）
CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT DEFAULT '',
    username TEXT DEFAULT '',
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT DEFAULT '',
    summary TEXT NOT NULL,
    detail TEXT DEFAULT '{}',
    ip TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'success', -- 'success' | 'failed'
    created_at TEXT NOT NULL
);

-- 系统运行日志
CREATE TABLE IF NOT EXISTS system_logs (
    id TEXT PRIMARY KEY,
    level TEXT NOT NULL,
    logger_name TEXT NOT NULL,
    message TEXT NOT NULL,
    module TEXT DEFAULT '',
    extra TEXT DEFAULT '{}',
    created_at TEXT NOT NULL
);

-- 个人工作台偏好设置
CREATE TABLE IF NOT EXISTS user_preferences (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 多 Agent 角色档案（总指挥 + 专家团队）
CREATE TABLE IF NOT EXISTS agent_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role_title TEXT NOT NULL,
    description TEXT DEFAULT '',
    avatar_color TEXT DEFAULT 'blue',
    system_prompt TEXT NOT NULL,
    model_config_id TEXT DEFAULT '',
    kb_id TEXT DEFAULT '',
    is_supervisor INTEGER NOT NULL DEFAULT 0,
    is_builtin INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 多 Agent 协作任务记录
CREATE TABLE IF NOT EXISTS team_runs (
    id TEXT PRIMARY KEY,
    goal TEXT NOT NULL,
    supervisor_id TEXT DEFAULT '',
    selected_agent_ids TEXT DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'running', -- 'running' | 'completed' | 'failed'
    plan_json TEXT DEFAULT '[]',
    steps_json TEXT DEFAULT '[]',
    final_summary TEXT DEFAULT '',
    total_duration_ms INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    completed_at TEXT DEFAULT ''
);

-- 个人待办与灵感便签
CREATE TABLE IF NOT EXISTS notes_todos (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'todo',       -- 'todo' | 'note'
    title TEXT NOT NULL,
    content TEXT DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'medium', -- 'low' | 'medium' | 'high'
    is_done INTEGER NOT NULL DEFAULT 0,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Prompt 优化历史（Prompt Optimizer）
CREATE TABLE IF NOT EXISTS prompt_optimizations (
    id TEXT PRIMARY KEY,
    prompt_type TEXT NOT NULL DEFAULT 'system', -- 'system' | 'user'
    strategy TEXT NOT NULL DEFAULT 'structured', -- 'structured' | 'analytical' | 'concise' | 'cot'
    original_prompt TEXT NOT NULL,
    optimized_prompt TEXT NOT NULL,
    iterate_note TEXT DEFAULT '',
    model_name TEXT DEFAULT '',
    parent_id TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

-- 索引优化
CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_documents_kb ON kb_documents(kb_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_kb_doc ON kb_chunks(kb_id, doc_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_conv ON artifacts(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_access_logs_created ON access_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_access_logs_status ON access_logs(status_code);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_system_logs_created ON system_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_logs_level ON system_logs(level);
CREATE INDEX IF NOT EXISTS idx_team_runs_created ON team_runs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_todos_updated ON notes_todos(is_pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_prompt_opt_created ON prompt_optimizations(created_at DESC);
"""


async def _ensure_column(db: aiosqlite.Connection, table: str, column: str, definition: str) -> None:
    cursor = await db.execute(f"PRAGMA table_info({table})")
    rows = await cursor.fetchall()
    existing = {row[1] for row in rows}
    if column not in existing:
        await db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


async def init_db() -> None:
    settings.DATA_DIR.mkdir(parents=True, exist_ok=True)
    settings.UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    settings.LOGS_DIR.mkdir(parents=True, exist_ok=True)

    async with aiosqlite.connect(settings.DB_PATH) as db:
        await db.execute("PRAGMA journal_mode = WAL;")
        await db.execute("PRAGMA synchronous = NORMAL;")
        await db.execute("PRAGMA busy_timeout = 5000;")
        await db.execute("PRAGMA foreign_keys = ON;")
        await db.executescript(SCHEMA_SQL)
        # 兼容旧库平滑迁移
        await _ensure_column(db, "conversations", "user_id", "TEXT DEFAULT ''")
        await db.commit()


@asynccontextmanager
async def get_db() -> AsyncGenerator[aiosqlite.Connection, None]:
    db = await aiosqlite.connect(settings.DB_PATH)
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA busy_timeout = 5000;")
    await db.execute("PRAGMA foreign_keys = ON;")
    try:
        yield db
    finally:
        await db.close()
