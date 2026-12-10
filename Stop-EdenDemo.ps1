# ダミーモード（4329）だけを止める。通常のE.D.E.N.（4328）には触らない。
$pidFile = Join-Path $env:TEMP 'eden-public-demo.pid'
if (Test-Path $pidFile) {
    $id = [int](Get-Content $pidFile)
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
    if ($proc -and $proc.CommandLine -and $proc.CommandLine.IndexOf((Join-Path $PSScriptRoot 'server.mjs'), [StringComparison]::OrdinalIgnoreCase) -ge 0 -and (Get-NetTCPConnection -LocalPort 4329 -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -eq $id })) { Stop-Process -Id $id -Force; Write-Host "Stopped demo (PID $id)" }
    Remove-Item $pidFile -ErrorAction SilentlyContinue
} else { Write-Host 'Demo is not running.' }
