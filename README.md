# AL 工作台

基于 **FastAPI + React / TypeScript / Vite + SQLite (WAL) + Docker / Tauri v2** 的个人全能 AI 协同工作台。

## 核心功能

- **个人工作台首页**：快捷入口、核心统计、**待办清单 & 灵感便签**（支持优先级、置顶、一键火箭派发给多 Agent 团队执行）。
- **多 Agent 指挥中心**：内置总指挥官 `Nova` 与 5 位专业角色（架构师、研究员、全栈工程师、审查测试官、汇报师），支持自定义角色、独立绑定不同大模型与知识库、可折叠执行卡片、X-Ray 透视视图与历史回放。
- **多模型统一接入**：支持 OpenAI 兼容协议（DeepSeek / GPT / 通义千问 / vLLM）、Google Gemini API 与本地 Ollama，支持连接测试、配置编辑与环境变量预置。
- **智能对话 & Prompt 模板库**：SSE 流式输出、自动标题、可复用 `{{变量}}` 模板。
- **Canvas / Artifacts 沙箱预览**：HTML、SVG、Mermaid、Markdown、代码一键送入右侧沙箱预览、编辑、多版本保存与导出。
- **本地知识库（RAG）**：支持 `.pdf` / `.docx` / `.md` / `.txt` / 代码文件离线向量切片与 NumPy 矩阵余弦检索，附带引用来源与物理文件自动清理。
- **工程模式 & 自主 Agent**：内置迷你 IDE（文件树、编辑、终端）与受白名单保护的自主编程 Agent（支持只读安全模式）。
- **可视化工作流编排**：基于 React Flow 的拖拽式 DAG 画布，支持环检测与 LLM 节点流式输出。
- **主题与个性化设置**：**深色 / 浅色 / 跟随系统黑白自由切换**、4 套强调色、全局字号、默认首页、对话与 RAG 默认参数、一键脱敏 JSON 备份导出。
- **安全与三合一日志审计**：PBKDF2 + JWT 登录鉴权、**用户访问日志 / 操作审计日志 / 系统运行日志**（SQLite + 轮转 JSON 双写），支持检索、CSV 导出与清理。

## 快速开始

### 1. Linux 服务器 Docker 一键部署（推荐）
```bash
git clone https://github.com/WLP-Hub/al-workbench.git
cd al-workbench
chmod +x deploy/deploy.sh
./deploy/deploy.sh install
```
启动后访问 `http://<服务器IP>:8765`。常用运维命令：`start` / `stop` / `restart` / `update` / `backup` / `logs` / `status`。

### 2. Windows 本地开发模式
```powershell
.\start-dev.ps1
```
启动后访问 `http://localhost:5173`（开发脚本默认开启免登录本地模式）。

### 3. 桌面端模式（Tauri v2）
```powershell
cd src-tauri
cargo run
```

## 文档导航

- **技术架构文档**：[docs/TECHNICAL.md](docs/TECHNICAL.md)
- **运维与排查手册**：[docs/OPERATIONS.md](docs/OPERATIONS.md)
- **Docker 环境变量模板**：[.env.example](.env.example)
- **Nginx SSE 反向代理模板**：[deploy/nginx.conf](deploy/nginx.conf)
- **一键部署脚本**：[deploy/deploy.sh](deploy/deploy.sh)
