# E.D.E.N. autostart: adds/removes a shortcut in the Windows Startup folder so E.D.E.N. opens in standby at logon.
# Standby listens for the AI names (Jarvis, Raphael, Ciel, Cardinal, Shion, Artemis, Abyss, Caretta) and wakes when called.
# Usage:  Install-EdenAutostart.ps1            (add)
#         Install-EdenAutostart.ps1 -Remove    (remove)
param([switch]$Remove)
$ErrorActionPreference = 'Stop'
$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'E.D.E.N. Public Standby.lnk'
if ($Remove) {
    if (Test-Path $link) { Remove-Item $link; Write-Host 'Autostart removed.' } else { Write-Host 'Autostart was not installed.' }
    return
}
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = (Get-Command powershell.exe).Source
$shortcut.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'Start-PersonalAI.ps1') + '" -Standby'
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.WindowStyle = 7
$shortcut.Description = 'E.D.E.N. standby (wake by name)'
$shortcut.Save()
Write-Host "Autostart installed: $link"
Write-Host 'E.D.E.N. will open in standby at the next logon. Remove with: Install-EdenAutostart.ps1 -Remove'
