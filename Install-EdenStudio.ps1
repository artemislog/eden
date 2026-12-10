# E.D.E.N. 創作スタジオ（画像・コミック・挿絵・動画）のローカル生成環境を入れる。
# 置き場所: %LOCALAPPDATA%\EDEN-Public\studio（Google Drive 上には置かない。数GBあり、Drive上だと起動が極端に遅い）
# 追加課金なし。PyTorch(CUDA) と diffusers を入れるだけ。モデル本体は初回生成時に Hugging Face から自動取得する。
# やり直し: このスクリプトをもう一度実行。削除: %LOCALAPPDATA%\EDEN-Public\studio フォルダを消す。
$ErrorActionPreference = 'Stop'
$studio = Join-Path $env:LOCALAPPDATA 'EDEN-Public\studio'
$venv = Join-Path $studio 'venv'
New-Item -ItemType Directory -Force -Path $studio | Out-Null
$python = (Get-Command python -ErrorAction Stop).Source
if (-not (Test-Path (Join-Path $venv 'Scripts\python.exe'))) {
    Write-Host 'Creating Python environment...'
    & $python -m venv $venv
}
$py = Join-Path $venv 'Scripts\python.exe'
& $py -m pip install --upgrade pip --quiet
Write-Host 'Installing PyTorch (CUDA)... (about 2.5 GB)'
& $py -m pip install torch --index-url https://download.pytorch.org/whl/cu124
Write-Host 'Installing diffusers...'
& $py -m pip install diffusers transformers accelerate safetensors pillow sentencepiece protobuf imageio imageio-ffmpeg opencv-python-headless
& $py -c "import torch, diffusers; print('torch', torch.__version__, 'cuda', torch.cuda.is_available(), 'diffusers', diffusers.__version__)"
Set-Content -LiteralPath (Join-Path $studio 'installed.txt') -Value (Get-Date -Format o) -Encoding utf8
Write-Host 'E.D.E.N. Studio is ready.'
