# Khởi động Claude Remote (+ Tailscale Serve nếu có)
# Dùng:  powershell -ExecutionPolicy Bypass -File start.ps1
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Set-Location $PSScriptRoot

if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
  Write-Host "Đã tạo .env từ .env.example — hãy điền ANTHROPIC_BASE_URL / token / model rồi chạy lại." -ForegroundColor Yellow
  notepad .env
  exit 1
}
if (-not (Test-Path node_modules)) { npm install }

$port = 8787
$m = Select-String -Path .env -Pattern '^\s*PORT\s*=\s*(\d+)' | Select-Object -First 1
if ($m) { $port = $m.Matches[0].Groups[1].Value }

$ts = Get-Command tailscale -ErrorAction SilentlyContinue
if ($ts) {
  try {
    & tailscale serve --bg "http://127.0.0.1:$port" | Out-Null
    Write-Host "Tailscale Serve: https://<tên-máy>.<tailnet>.ts.net -> 127.0.0.1:$port" -ForegroundColor Green
  } catch {
    Write-Host "Không bật được Tailscale Serve (đã đăng nhập Tailscale chưa?). Vẫn chạy server local." -ForegroundColor Yellow
  }
}

node server.mjs
