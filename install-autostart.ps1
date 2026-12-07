# Cài / gỡ Claude Remote tự chạy ẩn khi đăng nhập Windows (Task Scheduler, quyền người dùng thường).
#   Cài:  powershell -ExecutionPolicy Bypass -File install-autostart.ps1
#   Gỡ:   powershell -ExecutionPolicy Bypass -File install-autostart.ps1 -Uninstall
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$name = 'Claude Remote'

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Đã gỡ tác vụ tự khởi động '$name'." -ForegroundColor Green
  exit 0
}

$script = Join-Path $PSScriptRoot 'start.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`" -Log" `
  -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
  -RunLevel Limited -Description 'Claude Remote: điều khiển Claude Code từ điện thoại' -Force | Out-Null

Write-Host "Đã cài: Claude Remote sẽ tự chạy ẩn mỗi khi bạn đăng nhập Windows." -ForegroundColor Green
Write-Host "Khi có link mới, trang mã QR (connect.html) sẽ tự mở. Log: server.log"
Write-Host "Chạy ngay bây giờ:  Start-ScheduledTask -TaskName '$name'"
