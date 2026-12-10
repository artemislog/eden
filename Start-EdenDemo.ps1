param([switch]$NoBrowser)
# 記事・動画撮影用のダミーモード（demo.mjs）。通常のE.D.E.N.（4328）はそのまま動かしておいてよい。
# 4329番で別に起動し、予定・ToDo・メール・家電・アカウント名をダミーに差し替える。家電には何も送信しない。
# 止めるとき: Stop-EdenDemo.cmd
$ErrorActionPreference = 'Stop'
$port = 4329
$address = "http://127.0.0.1:$port"
$alive = $false
try { $s = Invoke-RestMethod ($address + '/api/status') -TimeoutSec 5; $alive = ($s.app -eq 'personal-ai-console' -and $s.demo) } catch { }
if (-not $alive) {
    $env:EDEN_PUBLIC_DEMO = '1'
    $env:EDEN_PUBLIC_PORT = "$port"
    Remove-Item Env:EDEN_PUBLIC_REMO_TOKEN -ErrorAction SilentlyContinue   # デモでは実機のトークンを持たない
    $nodePath = (Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $nodePath) { $nodePath = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
    $serverPath = Join-Path $PSScriptRoot 'server.mjs'
    $p = Start-Process -FilePath $nodePath -ArgumentList ('"' + $serverPath + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $env:TEMP 'eden-public-demo.stdout.log') -RedirectStandardError (Join-Path $env:TEMP 'eden-public-demo.stderr.log')
    Set-Content -Path (Join-Path $env:TEMP 'eden-public-demo.pid') -Value $p.Id
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        try { $s = Invoke-RestMethod ($address + '/api/status') -TimeoutSec 5; if ($s.demo) { $alive = $true; break } } catch { }
    }
}
if (-not $alive) { throw 'E.D.E.N. demo could not start. See %TEMP%\eden-public-demo.stderr.log' }
Write-Host "E.D.E.N. demo mode: $address"
if (-not $NoBrowser) { Start-Process $address }
