$ErrorActionPreference = 'Stop'
$homeUrl = 'https://home.nature.global/'
$apiUrl = 'https://api.nature.global/1/devices'

Write-Host 'Nature Remo公式ページを開きます。Nature Remoを登録したGoogleアカウントでログインしてください。'
Start-Process $homeUrl
Write-Host 'アクセストークンを生成・コピーしたら、この画面へ戻ってください。'
$secure = Read-Host 'アクセストークン（入力内容は表示されません）' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    if ([string]::IsNullOrWhiteSpace($plain)) { throw 'トークンが空です。' }
    $headers = @{ Authorization = "Bearer $plain" }
    $devices = Invoke-RestMethod -Uri $apiUrl -Headers $headers -Method Get -TimeoutSec 20
    if ($null -eq $devices) { throw 'Nature Remoデバイスを確認できませんでした。' }
    [Environment]::SetEnvironmentVariable('EDEN_PUBLIC_REMO_TOKEN', $plain, 'User')
    Write-Host "接続を確認しました。検出デバイス数: $(@($devices).Count)"
    Write-Host 'E.D.E.N.を再起動します。'
    & (Join-Path $PSScriptRoot 'Stop-PersonalAI.ps1')
    $env:EDEN_PUBLIC_REMO_TOKEN = $plain
    & (Join-Path $PSScriptRoot 'Start-PersonalAI.ps1')
    Write-Host '完了しました。E.D.E.N.の「家電」を開いてください。'
} catch {
    Write-Host "接続できませんでした: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'トークンは保存していません。Nature Remoを登録したアカウントで再発行してください。'
} finally {
    if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    $plain = $null
    $secure = $null
}

