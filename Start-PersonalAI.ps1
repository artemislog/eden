# -Standby: open in standby (wakes when an AI's name is called). Used by Install-EdenAutostart.ps1 at logon.
param([switch]$NoBrowser, [switch]$Standby)
$ErrorActionPreference = 'Stop'
$address = 'http://127.0.0.1:4328'
$savedNatureToken = [Environment]::GetEnvironmentVariable('EDEN_PUBLIC_REMO_TOKEN','User')
if ($savedNatureToken) { $env:EDEN_PUBLIC_REMO_TOKEN = $savedNatureToken }
$ollamaReady = $false
try { $null = Invoke-RestMethod 'http://127.0.0.1:11434/api/tags' -TimeoutSec 3; $ollamaReady = $true } catch { }
if (-not $ollamaReady) {
    $ollamaPath = (Get-Command ollama -ErrorAction Stop).Source
    Start-Process -FilePath $ollamaPath -ArgumentList 'serve' -WindowStyle Hidden
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        Start-Sleep -Milliseconds 500
        try { $null = Invoke-RestMethod 'http://127.0.0.1:11434/api/tags' -TimeoutSec 3; $ollamaReady = $true; break } catch { }
    }
}
if (-not $ollamaReady) { throw 'Ollama could not start.' }
$alive = $false
try {
    $status = Invoke-RestMethod ($address + '/api/status') -TimeoutSec 10
    if ($status.app -ne 'personal-ai-console') { throw 'Port 4328 belongs to another app.' }
    $alive = $true
} catch { }
if (-not $alive) {
    # Voice engine runs from a local copy: loading it from the Google Drive mount takes minutes.
    $runtime = Join-Path $env:LOCALAPPDATA 'EDEN-Public\runtime'
    if (-not (Test-Path (Join-Path $runtime '.venv-tts\Scripts\python.exe'))) {
        Write-Host 'Copying the voice engine to this PC (first launch only, a few minutes)...'
        robocopy (Join-Path $PSScriptRoot '.venv-tts') (Join-Path $runtime '.venv-tts') /MIR /MT:16 /NFL /NDL /NJH /NJS /NP /R:1 /W:1 | Out-Null
    }
    robocopy (Join-Path $PSScriptRoot 'tts') (Join-Path $runtime 'tts') /MIR /NFL /NDL /NJH /NJS /NP /R:1 /W:1 /XD __pycache__ | Out-Null
    $nodePath = (Get-Command node -ErrorAction Stop).Source
    $serverPath = Join-Path $PSScriptRoot 'server.mjs'
    Start-Process -FilePath $nodePath -ArgumentList ('"' + $serverPath + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $PSScriptRoot 'server.stdout.log') -RedirectStandardError (Join-Path $PSScriptRoot 'server.stderr.log')
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        Start-Sleep -Milliseconds 600
        try {
            $status = Invoke-RestMethod ($address + '/api/status') -TimeoutSec 10
            if ($status.app -eq 'personal-ai-console') { $alive = $true; break }
        } catch { }
    }
}
if (-not $alive) { throw 'Personal AI could not start. Check server.stderr.log.' }
if ($NoBrowser) { return }
# Dedicated app window: voice replies may play and the mic may open without a click, so conversation starts right away.
# Set EDEN_PUBLIC_DEFAULT_BROWSER=1 to open the normal default browser instead.
$browser = $null
if ($env:EDEN_PUBLIC_DEFAULT_BROWSER -ne '1') {
    $browser = @(
        (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
        (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
    ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}
if ($browser) {
    $profileDir = Join-Path $env:LOCALAPPDATA 'EDEN-Public\browser-profile'
    New-Item -ItemType Directory -Force -Path $profileDir | Out-Null
    $profileOpen = Get-CimInstance Win32_Process -Filter "name='chrome.exe' or name='msedge.exe'" | Where-Object { $_.CommandLine -like '*EDEN-Public\browser-profile*' }
    if (-not $profileOpen) { & (Get-Command node).Source (Join-Path $PSScriptRoot 'seed-browser-profile.mjs') $profileDir $address | Out-Null }
    Start-Process -FilePath $browser -ArgumentList @(
        ("--app=$address" + $(if ($Standby) { '/?standby=1' } else { '' })),
        ('--user-data-dir="' + $profileDir + '"'),
        '--autoplay-policy=no-user-gesture-required',
        '--no-first-run',
        '--no-default-browser-check'
    )
} else {
    Start-Process ($address + $(if ($Standby) { '/?standby=1' } else { '' }))
}
Write-Host 'Personal AI is ready. Use Stop-PersonalAI.cmd to stop the server.'
