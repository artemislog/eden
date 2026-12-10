$ErrorActionPreference = 'Stop'
$pidFile = Join-Path $PSScriptRoot '.server.pid'
$serverPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'server.mjs'))
# Normally the PID file names the server. If another session started it, the PID file can be stale,
# so also stop whichever process of this folder's server.mjs is listening on port 4328.
# The demo server (same command line, port 4329) is left alone.
$ids = @()
if (Test-Path -LiteralPath $pidFile) { $ids += [int](Get-Content -LiteralPath $pidFile -Raw) }
$ids += Get-NetTCPConnection -LocalPort 4328 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $_.OwningProcess }
$demoIds = @(Get-NetTCPConnection -LocalPort 4329 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $_.OwningProcess })
$targets = $ids | Select-Object -Unique | Where-Object { $demoIds -notcontains $_ } | ForEach-Object { Get-CimInstance Win32_Process -Filter "ProcessId = $_" } |
    Where-Object { $_ -and $_.Name -eq 'node.exe' -and $_.CommandLine.Contains($serverPath) }
if (-not $targets) { Write-Host 'Personal AI is not running.'; exit 0 }
foreach ($server in $targets) {
    $id = $server.ProcessId
    # Children: Codex/Claude agents and the voice worker (it may run from the local copy in %LOCALAPPDATA%\EDEN-Public\runtime).
    Get-CimInstance Win32_Process -Filter "ParentProcessId = $id" | Where-Object { $_.Name -in 'codex.exe', 'claude.exe' -or ($_.Name -eq 'python.exe' -and $_.CommandLine -like '*tts\worker.py*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
    Stop-Process -Id $id -ErrorAction SilentlyContinue
}
Write-Host "Personal AI stopped. ($(@($targets).Count) process)"
