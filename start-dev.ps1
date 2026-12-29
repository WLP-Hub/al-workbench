# 启动后端与前端开发服务器
Write-Host "正在启动 AL 工作台 (开发模式)..." -ForegroundColor Cyan

$env:AL_RELOAD = "true"
$env:AL_AUTH_ENABLED = "false"

$pythonExe = Join-Path $PSScriptRoot "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $pythonExe)) {
    $pythonExe = "python"
}

$npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
if ($npmCmd) {
    $npmPath = $npmCmd.Source
} elseif (Test-Path "H:\kaifa-hj\nodejs\npm.cmd") {
    $env:Path = "H:\kaifa-hj\nodejs;$env:Path"
    $npmPath = "H:\kaifa-hj\nodejs\npm.cmd"
} else {
    Write-Error "未找到 npm.cmd，请确保已安装 Node.js 20+ 并加入系统 PATH。"
    exit 1
}

$backendJob = Start-Process -FilePath $pythonExe `
    -ArgumentList "$PSScriptRoot\backend\main.py" `
    -WorkingDirectory "$PSScriptRoot\backend" `
    -PassThru

Write-Host "FastAPI 后端已启动 (PID: $($backendJob.Id)) -> http://127.0.0.1:8765" -ForegroundColor Green

try {
    Set-Location "$PSScriptRoot\frontend"
    & $npmPath run dev
} finally {
    if ($backendJob -and !$backendJob.HasExited) {
        Stop-Process -Id $backendJob.Id -Force
        Write-Host "已停止后端服务。" -ForegroundColor Yellow
    }
}
