# AL 工作台 — 运维手册

本文档面向 Linux 服务器部署与日常运维，覆盖一键部署、升级回滚、数据备份、日志排查与安全加固。

---

## 1. 宿主机前置要求

- **操作系统**：Ubuntu 20.04+ / Debian 11+ / CentOS 8+ / Rocky Linux 9+
- **硬件建议**：最低 1C2G，推荐 2C4G（知识库大量解析 PDF 时更流畅），磁盘预留 10GB+
- **软件依赖**：Docker 20.10+、Docker Compose v2（或 v1）、Git、`curl`

---

## 2. 一键部署（推荐）

```bash
git clone https://github.com/WLP-Hub/al-workbench.git
cd al-workbench
chmod +x deploy/deploy.sh
./deploy/deploy.sh install
```

`deploy.sh install` 会自动完成：
1. 检查 Docker 与 Compose 环境
2. 从 `.env.example` 生成 `.env`
3. 创建并授权 `./data/uploads`、`./data/logs`、`./workspace`
4. 执行多阶段 `Dockerfile` 构建并后台启动
5. 轮询 `http://127.0.0.1:<port>/api/health` 等待就绪

### `deploy/deploy.sh` 全部子命令

| 命令 | 说明 |
| :--- | :--- |
| `./deploy/deploy.sh install` | 首次一键构建并启动 |
| `./deploy/deploy.sh start` | 启动已有容器 |
| `./deploy/deploy.sh stop` | 停止容器（保留 `./data` 数据） |
| `./deploy/deploy.sh restart` | 重启容器 |
| `./deploy/deploy.sh update` | 拉取最新代码 → 自动备份 `./data` → 重建镜像并启动 |
| `./deploy/deploy.sh status` | 查看容器与健康状态 |
| `./deploy/deploy.sh logs` | 实时跟踪容器标准输出日志 |
| `./deploy/deploy.sh backup` | 将 `./data/` 打包备份到 `./backups/` |
| `./deploy/deploy.sh health` | 调用 `/api/health` 检查存活状态 |

---

## 3. 持久化目录与备份恢复

所有状态均位于宿主机项目根目录下的 `./data/`：

- `./data/workbench.db`（及 `-wal` / `-shm`）：SQLite 主数据库
- `./data/.jwt_secret`：JWT 签名密钥（**删除或变更会导致所有已登录用户掉线**）
- `./data/uploads/`：知识库上传的原始文件
- `./data/logs/`：轮转 JSON 日志（`app.log`、`access.log`、`audit.log`，单文件 10MB，保留 5 份）

### 手动备份
```bash
./deploy/deploy.sh backup
# 生成 backups/al_workbench_data_YYYYMMDD_HHMMSS.tar.gz
```

### 定时自动备份（Crontab 示例）
每天凌晨 3:00 自动备份，并清理 14 天前的旧备份：
```cron
0 3 * * * cd /opt/al-workbench && ./deploy/deploy.sh backup && find backups/ -name "*.tar.gz" -mtime +14 -delete
```

### 从备份恢复
```bash
./deploy/deploy.sh stop
rm -rf data_old && mv data data_old
tar -xzf backups/al_workbench_data_YYYYMMDD_HHMMSS.tar.gz
./deploy/deploy.sh start
```

---

## 4. 日志排查与审计管理

### 4.1 Web 界面查看（管理员）
登录后进入左侧 **「日志」** 页面，支持：
- 查看近 24h 访问量、平均耗时、异常请求数、系统告警数、DB 与日志磁盘占用
- 按时间、关键词、HTTP 方法、状态码、日志级别筛选
- 一键导出 **CSV**（UTF-8 BOM，Excel 可直接打开）
- 一键清理 30 天前历史日志

### 4.2 命令行查看 JSON 文件日志
```bash
# 查看最近 50 条系统错误日志
tail -n 50 data/logs/app.log

# 查看用户操作审计日志
tail -n 50 data/logs/audit.log

# 查看访问日志
tail -n 50 data/logs/access.log
```

---

## 5. HTTPS 反向代理（Nginx）

生产公网部署建议前置 Nginx + Let's Encrypt 证书，参考仓库内置模板 [deploy/nginx.conf](../deploy/nginx.conf)。

> [!IMPORTANT]
> 本项目在对话、工作流和多 Agent 协同中均使用 **SSE (Server-Sent Events)** 实时流式推送，Nginx **必须设置 `proxy_buffering off; proxy_cache off;`**，并提高 `proxy_read_timeout`（如 `300s`）。

启用 HTTPS 后，请在 `.env` 中将 `AL_COOKIE_SECURE=true` 并执行 `./deploy/deploy.sh restart`。

---

## 6. 接入宿主机 Ollama 模型

若 Ollama 运行在 Linux 宿主机上，在 `docker-compose.yml` 的 `al-workbench` 服务下补充：
```yaml
extra_hosts:
  - "host.docker.internal:host-gateway"
```
然后在 `.env` 或 Web 界面填写 Base URL：`http://host.docker.internal:11434`。

---

## 7. 常见故障排查（FAQ）

1. **容器启动后提示 `PermissionError: data/workbench.db`**
   - 原因：容器以非 root 用户 `aluser` 运行，宿主机 `data/` 目录权限不足。
   - 解决：`chmod -R 775 data workspace`（如仍失败则执行 `chmod -R 777 data workspace`）。

2. **对话输出卡住，结束后一次性弹出**
   - 原因：前置 Nginx / CDN 开启了响应缓冲。
   - 解决：确认 Nginx 配置中包含 `proxy_buffering off;` 与 `proxy_http_version 1.1;`。

3. **忘记管理员密码**
   - 若为个人单机且无多人协作需求，可在停止容器后使用 Python 替换 `users` 表对应 `password_hash`，或删除旧 `users` 记录后重启通过 `/api/auth/setup` 重新初始化（**注意：不要删除整个 `workbench.db`**）。

4. **SQLite 并发注意事项**
   - 应用已默认开启 `WAL` 模式与 `busy_timeout=5000`；请务必保持 `Dockerfile` 中的 `--workers 1`，不要随意调高 Uvicorn worker 数。
