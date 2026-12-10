# E.D.E.N. — 別のPCで同じ環境を組み立てる（何度実行してもよい。入っているものは飛ばす）。
# 1) 必要なアプリ（Git・Node.js・Python 3.12・Ollama・Docker Desktop・ffmpeg）を winget で入れる
# 2) 会話用のローカルLLM（Ollama）を取得する
# 3) 声（Kokoro）の環境を、このPCのPythonで作り直す（固定した版: tts/requirements.lock.txt）
# 4) 作画エンジン（ComfyUI）と人物の LoRA 学習（kohya sd-scripts）を Docker で組み立て、漫画用のモデルを取得する（固定した版とハッシュ: studio/engine, studio/trainer）
# 5) Krita（コマを手で描き直す外のアプリ。無料）
#
# 使い方:  Setup-EDEN.cmd をダブルクリック。オプション:
#   -WithEdit        「言葉で直す」（FLUX.1 Kontext dev, 非商用ライセンス, 約12GB）も入れる
#   -Minimal         会話用LLMは小さいものだけ（qwen3.5:9b）
#   -ImportModels F  モデルを回線から取らず、Export したファイル F（.tar）から入れる
#   -ExportModels D  このPCの作画モデルをフォルダ D に書き出す（別のPCへ持っていく用）
# 必要: NVIDIA の GPU（VRAM 8GB 以上）と最新のドライバ、空き容量 60GB 以上。Docker Desktop は初回に再起動を求めることがある。
param([switch]$WithEdit, [switch]$Minimal, [string]$ImportModels, [string]$ExportModels, [switch]$SkipApps)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$eden = Join-Path $env:LOCALAPPDATA 'EDEN-Public'
New-Item -ItemType Directory -Force -Path $eden | Out-Null
function Step($text) { Write-Host ''; Write-Host "== $text" -ForegroundColor Cyan }
function Have($command) { if ($command -like '*\*') { return Test-Path $command }; [bool](Get-Command $command -ErrorAction SilentlyContinue) }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }

if ($ExportModels) {
    Step "Exporting studio models to $ExportModels"
    New-Item -ItemType Directory -Force -Path $ExportModels | Out-Null
    docker run --rm -v eden-public-studio-models:/m -v "${ExportModels}:/out" busybox tar cf /out/eden-public-studio-models.tar -C /m .
    Write-Host "Done: $(Join-Path $ExportModels 'eden-public-studio-models.tar')"
    return
}

# ---- 1) アプリ ----
if (-not $SkipApps) {
    Step 'Apps (winget)'
    if (-not (Have 'winget')) { throw 'winget が見つかりません。Microsoft Store の「アプリ インストーラー」を入れてください。' }
    $apps = @(
        @{ id = 'Git.Git'; check = 'git' },
        @{ id = 'OpenJS.NodeJS.LTS'; check = 'node' },
        @{ id = 'Python.Python.3.12'; check = 'py' },
        @{ id = 'Ollama.Ollama'; check = 'ollama' },
        @{ id = 'Gyan.FFmpeg'; check = 'ffmpeg' },
        @{ id = 'Docker.DockerDesktop'; check = 'docker' },
        @{ id = 'KDE.Krita'; check = 'C:\Program Files\Krita (x64)\bin\krita.exe' }
    )
    foreach ($app in $apps) {
        if (Have $app.check) { Write-Host "ok  $($app.id)"; continue }
        Write-Host "install  $($app.id)"
        winget install --id $app.id --exact --silent --accept-package-agreements --accept-source-agreements
        Refresh-Path
    }
    if (-not (Have 'nvidia-smi')) { Write-Warning 'NVIDIA の GPU / ドライバが見つかりません。作画エンジンは動きません（会話と声は動きます）。' }
}

# ---- 2) 会話用のローカルLLM ----
Step 'Local language models (Ollama)'
try { Invoke-RestMethod 'http://127.0.0.1:11434/api/tags' -TimeoutSec 3 | Out-Null } catch { Start-Process (Get-Command ollama).Source -ArgumentList 'serve' -WindowStyle Hidden; Start-Sleep 5 }
$models = if ($Minimal) { @('qwen3.5:9b') } else { @('qwen3.5:9b', 'gemma4:12b', 'gemma4:26b') }
foreach ($m in $models) { Write-Host "pull  $m"; ollama pull $m }
Write-Host 'アビス（最も創作向き）に qwen3.8:27b を使う場合は: ollama pull qwen3.8:27b（約17GB）'

# ---- 3) 声（Kokoro）----
Step 'Voice engine (Kokoro)'
$runtime = Join-Path $eden 'runtime'
$venv = Join-Path $runtime '.venv-tts'
$py312 = (& py -3.12 -c "import sys; print(sys.executable)").Trim()
$broken = -not (Test-Path (Join-Path $venv 'Scripts\python.exe'))
if (-not $broken) { try { & (Join-Path $venv 'Scripts\python.exe') -c "import kokoro_onnx, misaki" 2>$null; $broken = $LASTEXITCODE -ne 0 } catch { $broken = $true } }
if ($broken) {
    if (Test-Path $venv) { Remove-Item -Recurse -Force $venv }
    & $py312 -m venv $venv
    & (Join-Path $venv 'Scripts\python.exe') -m pip install --quiet -r (Join-Path $here 'tts\requirements.lock.txt')
}
robocopy (Join-Path $here 'tts') (Join-Path $runtime 'tts') /MIR /NFL /NDL /NJH /NJS /NP /R:1 /W:1 /XD __pycache__ | Out-Null
Write-Host 'ok  voice'

# ---- 4) 作画エンジン（Docker + ComfyUI）----
Step 'Drawing engine (Docker + ComfyUI)'
if (-not (Have 'docker')) { Write-Warning 'Docker が入っていません。再起動後にもう一度実行してください。'; return }
$dd = 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
    if (Test-Path $dd) { Start-Process $dd }
    Write-Host 'Waiting for Docker...'
    for ($i = 0; $i -lt 60; $i++) { Start-Sleep 5; docker info --format '{{.ServerVersion}}' 2>$null | Out-Null; if ($LASTEXITCODE -eq 0) { break } }
    if ($LASTEXITCODE -ne 0) { throw 'Docker が起動しません。Docker Desktop を開き、WSL2 を有効にしてから再実行してください。' }
}
docker run --rm --gpus all nvidia/cuda:12.4.1-base-ubuntu22.04 nvidia-smi -L
if ($LASTEXITCODE -ne 0) { throw 'Docker から GPU が見えません。NVIDIA ドライバを更新し、Docker Desktop の WSL2 バックエンドを確認してください。' }
# compose はローカルの写しから動かす（ネットワークドライブ上だと Docker が読めないことがある）
$build = Join-Path $eden 'engine-build'
New-Item -ItemType Directory -Force -Path $build | Out-Null
Copy-Item (Join-Path $here 'studio\engine\*') $build -Force
New-Item -ItemType Directory -Force -Path (Join-Path $build 'trainer') | Out-Null
Copy-Item (Join-Path $here 'studio\trainer\*') (Join-Path $build 'trainer') -Force
docker volume create eden-public-studio-models | Out-Null
Push-Location $build
try {
    docker compose --profile train build
    if ($LASTEXITCODE -ne 0) { throw 'エンジン（作画・学習）を組み立てられませんでした。' }
    if ($ImportModels) {
        Step "Importing models from $ImportModels"
        $dir = Split-Path -Parent (Resolve-Path $ImportModels); $file = Split-Path -Leaf $ImportModels
        docker volume create eden-public-studio-models | Out-Null
        docker run --rm -v eden-public-studio-models:/m -v "${dir}:/in" busybox tar xf "/in/$file" -C /m
    }
    $sets = @('manga'); if ($WithEdit) { $sets += 'edit' }
    Step "Models: $($sets -join ', ') (checked by sha256; only missing files are downloaded)"
    docker compose run --rm --no-deps engine python /opt/eden/fetch_models.py @sets
    if ($LASTEXITCODE -ne 0) { throw 'モデルの取得に失敗しました。もう一度実行すると、続きから取得します。' }
} finally { Pop-Location }

Step 'Done'
Write-Host 'Start-PersonalAI.cmd で E.D.E.N. を起動し、「創作」→「漫画スタジオを開く」。'
