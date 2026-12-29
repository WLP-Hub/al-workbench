#!/usr/bin/env bash
# ==============================================================================
# AL 工作台 — Linux 一键部署与运维脚本
# 用法:
#   chmod +x deploy/deploy.sh
#   ./deploy/deploy.sh [install|start|stop|restart|update|status|logs|backup|health]
# 默认动作: install（首次检测环境、生成 .env、构建镜像、启动并等待健康检查）
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${PROJECT_DIR}"

COLOR_CYAN="\033[0;36m"
COLOR_GREEN="\033[0;32m"
COLOR_YELLOW="\033[1;33m"
COLOR_RED="\033[0;31m"
COLOR_RESET="\033[0m"

log_info()  { echo -e "${COLOR_CYAN}[INFO]${COLOR_RESET} $*"; }
log_ok()    { echo -e "${COLOR_GREEN}[OK]${COLOR_RESET} $*"; }
log_warn()  { echo -e "${COLOR_YELLOW}[WARN]${COLOR_RESET} $*"; }
log_error() { echo -e "${COLOR_RED}[ERROR]${COLOR_RESET} $*"; }

# 自动识别 docker compose v2 或 docker-compose v1
detect_compose() {
    if docker compose version >/dev/null 2>&1; then
        COMPOSE_CMD="docker compose"
    elif command -v docker-compose >/dev/null 2>&1; then
        COMPOSE_CMD="docker-compose"
    else
        log_error "未检测到 docker compose，请先安装 Docker Compose 插件。"
        exit 1
    fi
}

check_docker() {
    if ! command -v docker >/dev/null 2>&1; then
        log_error "未检测到 Docker，请先安装 Docker（例如: curl -fsSL https://get.docker.com | sh）。"
        exit 1
    fi
    if ! docker info >/dev/null 2>&1; then
        log_error "Docker 守护进程未运行，或当前用户无权限执行 docker（可尝试 sudo 或加入 docker 用户组）。"
        exit 1
    fi
    detect_compose
}

ensure_env_and_dirs() {
    if [[ ! -f ".env" ]]; then
        if [[ -f ".env.example" ]]; then
            cp .env.example .env
            log_warn "已从 .env.example 自动生成 .env，请按需编辑端口、管理员或默认大模型配置。"
        else
            log_error "缺少 .env.example 模板文件。"
            exit 1
        fi
    fi

    mkdir -p data/uploads data/logs workspace
    # 容器内以非 root 用户 aluser 运行，确保挂载目录可写
    chmod -R 775 data workspace 2>/dev/null || true
    # 若权限仍受限（如不同 UID），回退为 777
    if [[ ! -w "data" ]]; then
        chmod -R 777 data workspace 2>/dev/null || true
    fi
}

get_port() {
    local port
    port="$(grep -E '^AL_HOST_PORT=' .env 2>/dev/null | tail -n1 | cut -d'=' -f2 | tr -d '[:space:]')"
    echo "${port:-8765}"
}

wait_health() {
    local port
    port="$(get_port)"
    local url="http://127.0.0.1:${port}/api/health"
    log_info "正在等待服务健康检查 (${url})..."
    for i in $(seq 1 30); do
        if command -v curl >/dev/null 2>&1; then
            if curl -fsS "${url}" >/dev/null 2>&1; then
                log_ok "服务已就绪！访问地址: http://<服务器IP>:${port}"
                return 0
            fi
        elif command -v wget >/dev/null 2>&1; then
            if wget -qO- "${url}" >/dev/null 2>&1; then
                log_ok "服务已就绪！访问地址: http://<服务器IP>:${port}"
                return 0
            fi
        fi
        sleep 2
    done
    log_warn "健康检查超时，请执行 './deploy/deploy.sh logs' 查看容器日志。"
    return 1
}

cmd_install() {
    log_info "开始一键部署 AL 工作台..."
    check_docker
    ensure_env_and_dirs
    log_info "正在构建 Docker 镜像并后台启动容器..."
    ${COMPOSE_CMD} up -d --build
    wait_health || true
    ${COMPOSE_CMD} ps
}

cmd_start() {
    check_docker
    ensure_env_and_dirs
    ${COMPOSE_CMD} up -d
    wait_health || true
}

cmd_stop() {
    check_docker
    ${COMPOSE_CMD} down
    log_ok "AL 工作台已停止（持久化数据 ./data 完整保留）。"
}

cmd_restart() {
    check_docker
    ${COMPOSE_CMD} restart
    wait_health || true
}

cmd_update() {
    log_info "开始拉取最新代码并无损升级..."
    check_docker
    ensure_env_and_dirs
    if [[ -d ".git" ]]; then
        git pull --ff-only
    fi
    cmd_backup
    ${COMPOSE_CMD} up -d --build
    wait_health || true
    log_ok "升级完成！"
}

cmd_status() {
    check_docker
    ${COMPOSE_CMD} ps
}

cmd_logs() {
    check_docker
    ${COMPOSE_CMD} logs -f --tail=150
}

cmd_health() {
    local port
    port="$(get_port)"
    curl -i -sS "http://127.0.0.1:${port}/api/health" || true
    echo ""
}

cmd_backup() {
    mkdir -p backups
    local ts
    ts="$(date +%Y%m%d_%H%M%S)"
    local out="backups/al_workbench_data_${ts}.tar.gz"
    if [[ -d "data" ]]; then
        tar -czf "${out}" data/
        log_ok "持久化数据已备份至: ${out}"
    else
        log_warn "未找到 data/ 目录，跳过备份。"
    fi
}

ACTION="${1:-install}"
case "${ACTION}" in
    install) cmd_install ;;
    start)   cmd_start ;;
    stop)    cmd_stop ;;
    restart) cmd_restart ;;
    update)  cmd_update ;;
    status)  cmd_status ;;
    logs)    cmd_logs ;;
    backup)  cmd_backup ;;
    health)  cmd_health ;;
    *)
        echo "用法: $0 {install|start|stop|restart|update|status|logs|backup|health}"
        exit 1
        ;;
esac
