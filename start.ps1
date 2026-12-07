# Khởi động Claude Remote (server tự mở đường hầm HTTPS theo TUNNEL trong .env)
# Dùng:  powershell -ExecutionPolicy Bypass -File start.ps1
#        thêm -Log để ghi log vào server.log (dùng khi chạy ẩn lúc khởi động máy)
param([switch]$Log)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Set-Location $PSScriptRoot

if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
  Write-Host "Đã tạo .env từ .env.example — hãy điền ANTHROPIC_BASE_URL / token / model rồi chạy lại." -ForegroundColor Yellow
  notepad .env
  exit 1
}
if (-not (Test-Path node_modules)) { npm install --omit=dev }

if ($Log) {
  $ErrorActionPreference = 'Continue'
  node server.mjs *> server.log
} else {
  node server.mjs
}
