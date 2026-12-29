# AL 工作台 — 部署指南

本文档介绍 **AL 工作台** 在本地单机、服务器生产环境（Web 模式）以及 Tauri v2 桌面端三种场景下的完整部署流程。

---

## 1. 环境要求

| 组件 | 最低版本 | 说明 |
| :--- | :--- | :--- |
| **Python** | 3.11+（推荐 3.13） | 运行 FastAPI 后端引擎 |
| **Node.js** | 20+（推荐 22 LTS） | 构建 React + Vite 前端 |
| **Rust / Cargo** | 1.77+ | 仅在构建 Tauri 桌面端时需要 |
| **MSVC Build Tools** | VS 2017+ C++ 工具集 | Windows 下编译 Tauri 桌面端必需（提供 `link.exe`） |

---

## 2. 项目结构与持久化数据

```text
al工作台/
├── backend/                # FastAPI 后端服务
│   ├── app/                # 路由、模型网关、RAG 与工作流引擎
│   ├── data/               # 运行时自动生成：SQLite 数据库 (workbench.db) 与上传文档 (uploads/)
│   ├── requirements.txt
│   └── main.py
├── frontend/               # React + TypeScript + Vite 前端
│   └── dist/               # 执行 npm run build 后生成的静态资源
├── src-tauri/              # Tauri v2 桌面端工程
└── start-dev.ps1           # Windows 一键开发启动脚本
```

> [!TIP]
> 所有会话记录、模型配置、Prompt 模板、本地知识库切片和工作流均保存在 `backend/data/` 目录中。迁移或备份数据时，只需完整备份该目录即可。

---

## 3. 方式一：本地开发 / 单机快速启动

### 3.1 初始化后端
```powershell
python -m venv backend\.venv
.\backend\.venv\Scripts\pip.exe install -r .\backend\requirements.txt
```

### 3.2 初始化前端
```powershell
cd frontend
npm install
cd ..
```

### 3.3 一键启动
在项目根目录执行：
```powershell
.\start-dev.ps1
```
启动后：
- 后端服务地址：`http://127.0.0.1:8765`
- 前端访问地址：`http://localhost:5173`（Vite 已自动配置 `/api` 代理至后端）

---

## 4. 方式二：生产环境 Web 部署（FastAPI + Nginx）

适合部署在局域网服务器或云主机上，供团队通过浏览器访问。

### 4.1 构建前端静态资源
```powershell
cd frontend
npm run build
```
构建完成后，静态文件位于 `frontend/dist/`。

### 4.2 启动后端服务
在 `backend/` 目录下使用 `uvicorn` 启动（由于底层使用 SQLite，建议保持单进程 `--workers 1`）：
```bash
cd backend
./.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8765 --workers 1
```
*(Windows 环境将 `./.venv/bin/uvicorn` 替换为 `.\.venv\Scripts\uvicorn.exe`。)*

### 4.3 配置 Nginx 反向代理
> [!IMPORTANT]
> 本项目使用 **SSE (Server-Sent Events)** 进行流式对话与工作流节点状态推送，Nginx 必须在 `/api/` 路由下关闭 `proxy_buffering`，否则前端无法实时收到流式输出。

```nginx
server {
    listen 80;
    server_name your-domain-or-ip;

    root /path/to/al工作台/frontend/dist;
    index index.html;

    # 前端 SPA 路由支持
    location / {
        try_files $uri $uri/ /index.html;
    }

    # 后端 API 与 SSE 流式代理
    location /api/ {
        proxy_pass http://127.0.0.1:8765/api/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;

        # 关闭缓冲以支持流式 SSE
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 300s;
    }
}
```

---

## 5. 方式三：Tauri v2 桌面端构建

桌面端会在启动时自动拉起本地 FastAPI 后端进程，并在窗口关闭时自动清理。

### 5.1 前置条件（Windows）
确保已安装 **Microsoft C++ Build Tools**（安装时勾选 **"使用 C++ 的桌面开发"** / Desktop development with C++）。

### 5.2 运行桌面端调试模式
```powershell
cd src-tauri
cargo run
```

### 5.3 构建桌面安装包
1. 打开 `src-tauri/tauri.conf.json`，将 `"bundle": { "active": false }` 修改为 `"active": true` 并配置应用图标。
2. 先构建前端：
   ```powershell
   cd frontend
   npm run build
   ```
3. 执行 Rust 发行版构建：
   ```powershell
   cd ..\src-tauri
   cargo build --release
   ```

---

## 6. 环境变量配置

后端支持通过环境变量覆盖默认配置（前缀为 `AL_`）：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `AL_HOST` | `127.0.0.1` | 后端监听地址 |
| `AL_PORT` | `8765` | 后端监听端口 |
| `AL_DATA_DIR` | `backend/data` | 数据根目录 |
| `AL_DB_PATH` | `backend/data/workbench.db` | SQLite 数据库文件路径 |
| `AL_UPLOAD_DIR` | `backend/data/uploads` | 知识库上传文件存储目录 |

---

## 7. 部署验证

1. **健康检查**：访问 `http://127.0.0.1:8765/api/health`，返回如下 JSON 表示后端正常：
   ```json
   {"status":"ok","app":"AL Workbench","version":"0.1.0"}
   ```
2. **接口冒烟测试**：
   ```powershell
   .\backend\.venv\Scripts\python.exe .\backend\tests\test_smoke.py
   ```
   输出 `ALL_API_SMOKE_TESTS_PASSED` 即表示全部核心接口读写正常。
3. **首次使用**：在界面左侧进入 **「模型设置」**，添加 OpenAI 兼容接口、Google Gemini API 或本地 Ollama 模型并点击 **「测试连接」**。
