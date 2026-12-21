<#
  One-time setup for the local voice pipeline (tools/voices-local.ts).

  Creates a Python environment with a GPU build of PyTorch, installs
  Chatterbox and Whisper, and writes tools/local-tts/local.json so
  `npm run voices:local` can find it. Models (about 3 GB) download on the
  first render into <Dir>\hf.

    powershell -ExecutionPolicy Bypass -File tools\local-tts\setup.ps1
    powershell -ExecutionPolicy Bypass -File tools\local-tts\setup.ps1 -Dir E:\voices -Gpu gfx110X-all

  -Dir   where the environment and models live (about 12 GB). Defaults to
         D:\htd-voice when drive D exists, else tools\local-tts\.env-root.
  -Gpu   auto (default), an AMD target (gfx103X-all for RX 6000,
         gfx110X-all for RX 7000, gfx120X-all for RX 9000), cuda, or cpu.

  AMD on Windows uses AMD's ROCm preview wheels. They are tested here on an
  RX 6800 (torch 2.11.0+rocm7.13.0rc2).
#>
param(
  [string]$Dir = '',
  [string]$Gpu = 'auto'
)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot

if (-not $Dir) {
  $Dir = if (Test-Path 'D:\') { 'D:\htd-voice' } else { Join-Path $here '.env-root' }
}
New-Item -ItemType Directory -Force $Dir | Out-Null
$venv = Join-Path $Dir 'venv'
$py = Join-Path $venv 'Scripts\python.exe'
$env:PIP_CACHE_DIR = Join-Path $Dir 'pip-cache'

# ---- Python ----
if (-not (Test-Path $py)) {
  $base = $null
  foreach ($v in '3.12', '3.13', '3.11') {
    try { & py "-$v" -c "import sys" 2>$null; if ($LASTEXITCODE -eq 0) { $base = $v; break } } catch {}
  }
  if (-not $base) { throw 'Python 3.11-3.13 not found. Install Python 3.12 from python.org (with the py launcher).' }
  Write-Host "Creating Python $base environment in $venv"
  & py "-$base" -m venv $venv
}
& $py -m pip install --upgrade pip -q

# ---- GPU build of torch ----
if ($Gpu -eq 'auto') {
  $names = (Get-CimInstance Win32_VideoController | ForEach-Object Name) -join ' | '
  Write-Host "GPU(s): $names"
  if ($names -match 'NVIDIA') { $Gpu = 'cuda' }
  elseif ($names -match 'RX\s*6\d{3}') { $Gpu = 'gfx103X-all' }
  elseif ($names -match 'RX\s*7\d{3}') { $Gpu = 'gfx110X-all' }
  elseif ($names -match 'RX\s*9\d{3}') { $Gpu = 'gfx120X-all' }
  else { $Gpu = 'cpu' }
}
Write-Host "Installing PyTorch for: $Gpu"
switch -Regex ($Gpu) {
  '^gfx' {
    & $py -m pip install --index-url "https://rocm.prereleases.amd.com/whl/$Gpu/" --extra-index-url https://pypi.org/simple `
      'torch==2.11.0+rocm7.13.0rc2' torchaudio
  }
  '^cuda$' { & $py -m pip install --index-url https://download.pytorch.org/whl/cu128 torch torchaudio }
  default  { & $py -m pip install --index-url https://download.pytorch.org/whl/cpu torch torchaudio }
}
if ($LASTEXITCODE -ne 0) { throw 'PyTorch install failed.' }

# ---- Chatterbox + Whisper (never let these replace torch) ----
& $py -m pip install -r (Join-Path $here 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Dependency install failed.' }
& $py -m pip install --no-deps 'chatterbox-tts==0.1.7'
if ($LASTEXITCODE -ne 0) { throw 'Chatterbox install failed.' }

# ---- Check ----
& $py -c "import torch; ok=torch.cuda.is_available(); print('torch', torch.__version__, '| GPU:', torch.cuda.get_device_name(0) if ok else 'none, CPU only (slow)')"

$cfg = [ordered]@{ python = $py; hfHome = (Join-Path $Dir 'hf') }
# No BOM: Node's JSON.parse rejects one.
[IO.File]::WriteAllText((Join-Path $here 'local.json'), ($cfg | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
Write-Host ''
Write-Host 'Ready. From v2/:  npm run voices:local -- --review --sample 2'
