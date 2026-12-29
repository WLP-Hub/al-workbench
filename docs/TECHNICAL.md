# AL 工作台 — 技术架构文档

版本：`v0.2.0` · 单仓多端（Web / Docker Linux / Tauri v2 桌面端）

---

## 1. 系统整体架构

```mermaid
flowchart TB
    User["浏览器 / Tauri 桌面端"]
    Nginx["可选: Nginx 反向代理 (HTTPS / proxy_buffering off)"]

    subgraph App["AL 工作台单容器 / 本地服务 (:8765)"]
        Frontend["React 19 + TypeScript + Vite 8 + Tailwind v4<br/>(静态托管于 /app/static)"]
        MW["RequestContextMiddleware<br/>X-Request-ID / 安全响应头 / 访问日志"]
        Auth["认证与权限层<br/>PBKDF2-SHA256 + HMAC JWT"]

        subgraph API["FastAPI 路由层 (/api/*)"]
            Chat["chat · 流式对话"]
            Team["team · 多 Agent 指挥中心"]
            Workspace["workspace & agent · 工程模式"]
            RAG["rag · 本地知识库"]
            Workflow["workflows · DAG 工作流"]
            Prompts["prompts · 模板库"]
            Artifacts["artifacts · Canvas 作品"]
            Settings["settings & notes · 偏好/备份/待办"]
            Logs["logs · 审计与监控中心"]
        end

        subgraph Engine["核心引擎层"]
            Providers["LLM 网关<br/>OpenAI兼容 / Gemini / Ollama"]
            RagEngine["离线 RAG 引擎<br/>分块 + BLAKE2b N-gram + NumPy 矩阵检索"]
            Logger["双写日志系统<br/>SQLite + RotatingFileHandler JSON"]
        end

        DB[("SQLite (WAL 模式)<br/>data/workbench.db")]
        FS[("本地持久化目录<br/>data/uploads · data/logs · workspace")]
    end

    User --> Nginx --> Frontend
    User --> Frontend
    Frontend --> MW --> Auth --> API
    API --> Engine
    Engine --> DB
    Engine --> FS
```

---

## 2. 目录结构

```text
al工作台/
├── backend/
│   ├── main.py                      # FastAPI 入口、中间件、路由注册、SPA 静态托管
│   ├── requirements.txt             # Python 依赖清单
│   ├── app/
│   │   ├── core/
│   │   │   ├── config.py            # pydantic-settings 统一配置 (AL_* 环境变量)
│   │   │   ├── database.py          # SQLite WAL 初始化、索引、平滑迁移
│   │   │   ├── security.py          # PBKDF2 密码哈希、HMAC JWT、RBAC 依赖
│   │   │   ├── logging_system.py    # 访问/操作/系统三合一双写日志
│   │   │   ├── middleware.py        # 请求追踪、计时、访问日志与全局异常处理
│   │   │   └── bootstrap.py         # 可选：环境变量预置管理员与默认大模型
│   │   ├── providers/               # 多大模型统一适配层 (OpenAI / Gemini / Ollama)
│   │   ├── rag/engine.py            # 文档解析、切片、离线向量化、矩阵余弦检索
│   │   ├── agent/                   # 工程模式单 Agent 工具与 ReAct 循环
│   │   └── api/                     # 业务 REST / SSE 路由模块
│   └── tests/test_smoke.py          # 隔离临时数据库的端到端冒烟测试
├── frontend/
│   └── src/
│       ├── api/client.ts            # 统一请求封装、Bearer/Cookie 鉴权、SSE 流解析
│       ├── stores/useAppStore.ts    # Zustand 全局状态、主题偏好缓存与 Toast
│       ├── components/              # MarkdownRenderer / ErrorBoundary / ToastContainer
│       └── features/                # 懒加载业务模块
│           ├── dashboard/           # 个人工作台首页 + 待办便签（一键派发团队）
│           ├── chat/                # 流式对话 + 知识库引用 + Prompt 变量插入
│           ├── team/                # 多 Agent 指挥中心 + 角色管理 + 协作回放
│           ├── workspace/           # 工程模式迷你 IDE + 自主 Agent 面板
│           ├── knowledge/           # 本地知识库管理与检索调试
│           ├── prompts/             # Prompt 模板库
│           ├── workflow/            # React Flow DAG 工作流编排
│           ├── canvas/              # 沙箱预览（HTML / SVG / Mermaid / Markdown）
│           ├── logs/                # 系统监控与日志审计中心
│           ├── auth/                # 首次初始化引导与登录页
│           └── settings/            # 5 分区系统设置（模型/主题/行为/备份/安全）
├── src-tauri/                       # Tauri v2 桌面端外壳
├── deploy/
│   ├── deploy.sh                    # Linux 一键部署与运维脚本
│   └── nginx.conf                   # Nginx SSE 反向代理模板
├── docs/
│   ├── TECHNICAL.md                 # 本文档
│   └── OPERATIONS.md                # 运维手册
├── Dockerfile                       # 多阶段构建（Node 22 + Python 3.12-slim）
├── docker-compose.yml               # 单容器编排与持久化卷挂载
├── .env.example                     # 环境变量模板
└── start-dev.ps1                    # Windows 本地一键开发脚本
```

---

## 3. 核心数据模型（SQLite WAL）

| 表名 | 用途 | 关键字段 |
| :--- | :--- | :--- |
| `users` | 用户与权限 | `id`, `username` (UNIQUE), `password_hash`, `role` (`admin`/`user`), `is_active` |
| `model_configs` | 大模型配置 | `id`, `name`, `provider`, `model_id`, `base_url`, `api_key`, `temperature`, `max_tokens`, `is_default` |
| `conversations` / `messages` | 对话与消息 | `conversation_id`, `role`, `content`, `citations` (JSON) |
| `prompt_templates` | Prompt 模板 | `title`, `category`, `content`, `variables` (JSON) |
| `knowledge_bases` / `kb_documents` / `kb_chunks` | 本地知识库与向量切片 | `kb_id`, `doc_id`, `file_path`, `content`, `embedding` (384 维 JSON) |
| `workflows` | 可视化工作流 | `name`, `nodes` (JSON), `edges` (JSON) |
| `artifacts` | Canvas 作品版本 | `title`, `artifact_type`, `content`, `version` |
| `agent_profiles` | 多 Agent 角色档案 | `name`, `role_title`, `system_prompt`, `model_config_id`, `kb_id`, `is_supervisor` |
| `team_runs` | 多 Agent 协作历史 | `goal`, `status`, `plan_json`, `steps_json`, `final_summary`, `total_duration_ms` |
| `notes_todos` | 个人待办与便签 | `kind` (`todo`/`note`), `title`, `content`, `priority`, `is_done`, `is_pinned` |
| `user_preferences` | 偏好设置 KV | `key` (theme/accent/font_size/rag_top_k...), `value` (JSON) |
| `access_logs` | 用户访问日志 | `request_id`, `username`, `method`, `path`, `status_code`, `duration_ms`, `ip` |
| `audit_logs` | 操作审计日志 | `username`, `action`, `resource_type`, `summary`, `detail`, `status` |
| `system_logs` | 系统运行日志 | `level`, `logger_name`, `module`, `message` |

---

## 4. 多 Agent 协同调度机制（Supervisor-Worker）

```mermaid
sequenceDiagram
    participant U as 用户
    participant S as 总指挥 Agent (Supervisor)
    participant W as 专家 Agent 团队 (Workers)
    participant K as 本地知识库 (RAG)
    participant DB as SQLite (team_runs)

    U->>S: 下达复杂任务目标
    S->>S: 拆解为 1~6 个子任务 JSON (phase: planning)
    S-->>U: SSE plan_ready（里程碑清单）
    loop 按顺序执行每个子任务 (phase: executing)
        S->>W: 分派子任务 + 前序专家成果
        opt 绑定了知识库
            W->>K: 矩阵余弦检索 Top-K 片段
            K-->>W: 相关上下文与来源
        end
        W-->>U: SSE step_delta / step_done（可折叠卡片）
    end
    S->>S: 汇总所有专家成果并审校 (phase: synthesizing)
    S-->>U: SSE final_delta（最终交付报告）
    S->>DB: 持久化 plan_json / steps_json / final_summary
```

---

## 5. 核心 API 路由概览

- **公开**：`GET /api/health`、`GET /api/auth/status`、`POST /api/auth/setup`、`POST /api/auth/login`、`POST /api/auth/logout`
- **认证与用户**：`GET /api/auth/me`、`PUT /api/auth/password`、`GET/POST /api/auth/users`（管理员）
- **大模型**：`GET/POST /api/models`、`PUT/DELETE /api/models/{id}`、`POST /api/models/{id}/test`
- **对话**：`GET/POST /api/chat/conversations`、`PUT/DELETE /api/chat/conversations/{id}`、`GET /api/chat/conversations/{id}/messages`、`POST /api/chat/stream` (SSE)
- **多 Agent 团队**：`GET/POST /api/team/agents`、`PUT/DELETE /api/team/agents/{id}`、`POST /api/team/run` (SSE)、`GET /api/team/runs`、`GET/DELETE /api/team/runs/{id}`
- **知识库 RAG**：`GET/POST /api/kb`、`DELETE /api/kb/{id}`、`GET /api/kb/{id}/documents`、`POST /api/kb/{id}/upload`、`DELETE /api/kb/{id}/documents/{doc_id}`、`POST /api/kb/{id}/search`
- **工作流与作品**：`/api/workflows`（含 `POST /{id}/run` SSE 与 DAG 环检测）、`/api/artifacts`
- **工程模式**：`GET /api/workspace/tree`、`GET/POST /api/workspace/file`、`POST /api/workspace/create`、`POST /api/workspace/exec`、`POST /api/agent/run` (SSE)
- **偏好/待办/备份**：`GET/PUT /api/settings/preferences`、`GET /api/settings/dashboard`、`GET /api/settings/export`、`GET/POST/PUT/DELETE /api/notes`
- **日志与监控（管理员）**：`GET /api/logs/overview`、`GET /api/logs/{access|audit|system}`、`GET /api/logs/export/{type}`、`DELETE /api/logs/cleanup`

---

## 6. 安全设计要点

1. **认证与会话**：纯标准库 PBKDF2-SHA256（120,000 次迭代 + 随机盐）哈希密码；HMAC-SHA256 签发 JWT，支持 `Authorization: Bearer` 与 `HttpOnly` Cookie；密钥自动持久化至 `data/.jwt_secret`。
2. **CORS 与安全头**：默认严格限制来源列表（`AL_CORS_ORIGINS`）；统一添加 `X-Request-ID`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN`、`Referrer-Policy`。
3. **沙箱与 XSS 防护**：Canvas 的 HTML 使用 `sandbox="allow-scripts"` iframe；SVG 与 Mermaid 使用 `sandbox=""` 隔离渲染，禁止脚本执行。
4. **工作区边界**：所有文件读写和终端执行均校验 `AL_WORKSPACE_ALLOWED_ROOTS` 白名单，Docker 部署默认 `AL_WORKSPACE_ENABLE_EXEC=false`。
5. **非 root 容器**：`Dockerfile` 运行用户为 `aluser`，最小化攻击面。

---

## 7. 关键环境变量（`AL_*`）

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `AL_HOST` / `AL_PORT` | `0.0.0.0` / `8765` | 监听地址与端口 |
| `AL_AUTH_ENABLED` | `true` | 是否开启登录鉴权（本地开发可设 `false`） |
| `AL_JWT_SECRET` | 自动生成 | JWT 签名密钥 |
| `AL_COOKIE_SECURE` | `false` | HTTPS 反向代理后建议设为 `true` |
| `AL_CORS_ORIGINS` | 本地来源 | 逗号分隔的允许跨域来源 |
| `AL_WORKSPACE_ALLOWED_ROOTS` | `/app/workspace` | 工程模式允许访问的根目录 |
| `AL_WORKSPACE_ENABLE_EXEC` | `false` | 是否允许在线执行 Shell 命令 |
| `AL_LOG_LEVEL` | `INFO` | 日志级别 |
| `AL_INITIAL_ADMIN_USERNAME` / `PASSWORD` | 空 | 可选：无人值守初始化管理员 |
| `AL_DEFAULT_LLM_*` | 空 | 可选：首次空库自动预置默认大模型 |
