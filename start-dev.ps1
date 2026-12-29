# 启动后端与前端开发服务器
Write-Host "正在启动 AL 工作台..." -ForegroundColor Cyan

$env:Path = "H:\kaifa-hj\nodejs;$env:Path"

$backendJob = Start-Process -FilePath "$PSScriptRoot\backend\.venv\Scripts\python.exe" `
    -ArgumentList "$PSScriptRoot\backend\main.py" `
    -WorkingDirectory "$PSScriptRoot\backend" `
    -PassThru

Write-Host "FastAPI 后端已启动 (PID: $($backendJob.Id)) -> http://127.0.0.1:8765" -ForegroundColor Green

try {
    Set-Location "$PSScriptRoot\frontend"
    & "H:\kaifa-hj\nodejs\npm.cmd" run dev
} finally {
    if ($backendJob -and !$backendJob.HasExited) {
        Stop-Process -Id $backendJob.Id -Force
        Write-Host "已停止后端服务。" -ForegroundColor Yellow
    }
}
