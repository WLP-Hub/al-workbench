# AL 工作台 — Linux 服务器 Dockerfile 部署指南

本分支（`deploy/linux-docker`）提供完整的 **单容器多阶段 Docker 构建方案**，内置 FastAPI 后端 + React/Vite 前端静态托管 + 本地持久化卷 + 登录鉴权 + 访问/操作/系统三合一日志中心。

---

## 1. 快速部署（3 步上线）

```bash
# 1. 切换到 Docker 部署分支
git checkout deploy/linux-docker

# 2. 准备环境变量与持久化目录
cp .env.example .env
mkdir -p data workspace
# 非 root 容器用户默认 UID/GID，确保目录可写（或按需 chown）
chmod -R 777 data workspace

# 3. 构建并后台启动
docker compose up -d --build
```

启动完成后访问：`http://<服务器IP>:8765`

> [!TIP]
> 首次打开网页会进入 **「初始化管理员」** 引导页，创建管理员账号即可开始使用。也可以在 `.env` 中提前填写 `AL_INITIAL_ADMIN_USERNAME` / `AL_INITIAL_ADMIN_PASSWORD` 和 `AL_DEFAULT_LLM_*` 实现全自动无人值守初始化。

---

## 2. 本地持久化目录说明

| 宿主机路径 | 容器内路径 | 持久化内容 |
| :--- | :--- | :--- |
| `./data/workbench.db` | `/app/data/workbench.db` | SQLite 主库（WAL 模式：用户、模型配置、对话、Prompt、知识库、工作流、三类日志） |
| `./data/.jwt_secret` | `/app/data/.jwt_secret` | 自动生成的 JWT 签名密钥（容器重建后登录态不丢失） |
| `./data/uploads/` | `/app/data/uploads/` | 本地知识库上传的原始文档 |
| `./data/logs/` | `/app/data/logs/` | 轮转 JSON 结构化日志文件（`app.log` / `access.log` / `audit.log`，单文件 10MB，保留 5 份） |
| `./workspace/` | `/app/workspace/` | 工程模式允许访问的工作区目录 |

---

## 3. 接入大模型 API

支持两种方式：
1. **Web 界面配置（推荐）**：登录后进入左侧 **「设置」**，支持添加/编辑/测试以下协议：
   - **OpenAI 兼容**：GPT-4o、DeepSeek、通义千问、硅基流动、vLLM、LM Studio 等
   - **Google Gemini**：`gemini-2.5-flash` 等官方模型
   - **本地 Ollama**：指向宿主机 Ollama 地址
2. **环境变量预置**：编辑 `.env` 中的 `AL_DEFAULT_LLM_PROVIDER`、`AL_DEFAULT_LLM_MODEL`、`AL_DEFAULT_LLM_BASE_URL`、`AL_DEFAULT_LLM_API_KEY`，首次空库启动时自动写入数据库。

---

## 4. 常用运维命令

```bash
# 查看运行状态与健康检查
docker compose ps

# 实时查看容器日志
docker compose logs -f al-workbench

# 更新代码并重建镜像（./data 数据完全保留）
git pull
docker compose up -d --build

# 备份持久化数据
tar -czf al_backup_$(date +%Y%m%d).tar.gz data/

# 停止并移除容器
docker compose down
```

---

## 5. 反向代理与 HTTPS

如需绑定域名与 HTTPS，请参考 [deploy/nginx.conf](deploy/nginx.conf)，**务必保持 `proxy_buffering off`** 以确保流式对话与工作流节点输出正常实时推送。
