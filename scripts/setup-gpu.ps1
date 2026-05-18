# setup-gpu.ps1
# Diagnoses GPU-mode prerequisites and, if all are present, clones + builds
# BitCrack into .\gpu\BitCrack.
#
# Usage:  pwsh -ExecutionPolicy Bypass -File scripts\setup-gpu.ps1
# (or)    powershell -ExecutionPolicy Bypass -File scripts\setup-gpu.ps1

$ErrorActionPreference = 'Continue'
$scriptDir = $PSScriptRoot
$root      = Split-Path -Parent $scriptDir
$gpuDir    = Join-Path $root 'gpu'
if (-not (Test-Path $gpuDir)) { New-Item -ItemType Directory -Path $gpuDir | Out-Null }

function Check([string]$cmd, [string]$hint) {
    if (Get-Command $cmd -ErrorAction SilentlyContinue) {
        $ver = & $cmd --version 2>&1 | Select-Object -First 1
        Write-Host ("  [OK]   {0,-12}  {1}" -f $cmd, $ver) -ForegroundColor Green
        return $true
    } else {
        Write-Host ("  [MISS] {0,-12}  install: {1}" -f $cmd, $hint) -ForegroundColor Red
        return $false
    }
}

function Find-MsBuild() {
    if (Get-Command msbuild -ErrorAction SilentlyContinue) {
        return (Get-Command msbuild).Source
    }
    $bases = @(
        'C:\Program Files\Microsoft Visual Studio\2022',
        'C:\Program Files (x86)\Microsoft Visual Studio\2022',
        'C:\Program Files (x86)\Microsoft Visual Studio\2019'
    )
    $editions = @('Enterprise','Professional','Community','BuildTools')
    foreach ($b in $bases) {
        foreach ($e in $editions) {
            $p = Join-Path $b "$e\MSBuild\Current\Bin\MSBuild.exe"
            if (Test-Path $p) { return $p }
        }
    }
    return $null
}
function Find-VcVars() {
    $bases = @(
        'C:\Program Files\Microsoft Visual Studio\2022',
        'C:\Program Files (x86)\Microsoft Visual Studio\2022',
        'C:\Program Files (x86)\Microsoft Visual Studio\2019'
    )
    $editions = @('Enterprise','Professional','Community','BuildTools')
    foreach ($b in $bases) {
        foreach ($e in $editions) {
            $p = Join-Path $b "$e\VC\Auxiliary\Build\vcvars64.bat"
            if (Test-Path $p) { return $p }
        }
    }
    return $null
}

Write-Host ""
Write-Host "  === GPU mode prerequisites ===" -ForegroundColor Cyan
Write-Host ""
$haveNvsmi = Check 'nvidia-smi' 'NVIDIA driver'
$haveNvcc  = Check 'nvcc'       'CUDA Toolkit 12.x'
$haveGit   = Check 'git'        'Git for Windows'

$msbuildPath = Find-MsBuild
$vcvarsPath  = Find-VcVars
if ($msbuildPath) {
    Write-Host ("  [OK]   {0,-12}  {1}" -f 'msbuild', $msbuildPath) -ForegroundColor Green
    $haveMsbuild = $true
} else {
    Write-Host ("  [MISS] {0,-12}  install VS 2022 Build Tools with C++ workload" -f 'msbuild') -ForegroundColor Red
    $haveMsbuild = $false
}

Write-Host ""
if ($haveNvsmi) {
    Write-Host "  GPU info:" -ForegroundColor Cyan
    nvidia-smi --query-gpu=name,driver_version,memory.total,power.limit --format=csv,noheader -i 0 | ForEach-Object {
        Write-Host "    $_" -ForegroundColor Gray
    }
}
Write-Host ""

if (-not ($haveNvsmi -and $haveNvcc -and $haveGit -and $haveMsbuild)) {
    Write-Host "Install the missing prereqs and re-run this script." -ForegroundColor Yellow
    exit 1
}

# Export addresses
$addrFile = Join-Path $gpuDir 'addresses.txt'
if (-not (Test-Path $addrFile)) {
    Write-Host "Generating addresses.txt from public/satoshi-data.js ..." -ForegroundColor Cyan
    Push-Location $root
    try { node scripts/export-addresses.mjs } finally { Pop-Location }
    Write-Host ""
} else {
    $lineCount = (Get-Content $addrFile | Measure-Object -Line).Lines
    Write-Host ("  OK  $addrFile already exists ($lineCount lines)") -ForegroundColor Green
    Write-Host ""
}

# Clone BitCrack
$bcDir = Join-Path $gpuDir 'BitCrack'
# KeyFinder is the project that outputs cuBitCrack.exe; default lands in x64\Release\
$bcBin = Join-Path $bcDir  'x64\Release\cuBitCrack.exe'
$bcBinAlt = Join-Path $bcDir 'Release\cuBitCrack.exe'

if (-not (Test-Path $bcDir)) {
    Write-Host "Cloning BitCrack into $bcDir ..." -ForegroundColor Cyan
    git clone --depth=1 https://github.com/brichard19/BitCrack $bcDir
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Clone failed." -ForegroundColor Red
        exit 1
    }
    Write-Host ""
} else {
    Write-Host "  OK  $bcDir already exists" -ForegroundColor Green
}

# Build BitCrack
if ((Test-Path $bcBin) -or (Test-Path $bcBinAlt)) {
    if (Test-Path $bcBinAlt) { $bcBin = $bcBinAlt }
    Write-Host "  OK  cuBitCrack already built: $bcBin" -ForegroundColor Green
} else {
    Write-Host "Building BitCrack (this takes a few minutes) ..." -ForegroundColor Cyan
    $sln = Join-Path $bcDir 'BitCrack.sln'
    if (-not (Test-Path $sln)) {
        Write-Host "  Could not find BitCrack.sln at $sln" -ForegroundColor Red
        exit 1
    }

    # Locate CUDA toolkit dir (vcvars64 doesn't export it; the CUDA Toolkit
    # installer normally does via system env vars, but a BuildTools-only VS
    # install can miss this. We pin it ourselves.)
    $cudaRoot = $null
    foreach ($v in @('12.6','12.5','12.4','12.3','12.2','12.1','12.0')) {
        $p = "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v$v"
        if (Test-Path $p) { $cudaRoot = $p; break }
    }
    if (-not $cudaRoot) {
        Write-Host "  Could not find CUDA toolkit under C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.*" -ForegroundColor Red
        exit 1
    }
    Write-Host "  CUDA root: $cudaRoot"

    # Write a tiny temp .bat that sets the MSVC + CUDA env and invokes msbuild
    # ONLY on the cuKeyFinder target (the CUDA path; OpenCL projects are skipped).
    $batPath = Join-Path $env:TEMP "satoshi-build.bat"
    $batContent = @"
@echo off
call "$vcvarsPath" >nul
set "CUDA_PATH=$cudaRoot"
set "CUDA_PATH_V12_6=$cudaRoot"
set "CudaToolkitDir=$cudaRoot\"
"$msbuildPath" "$sln" /t:cuKeyFinder /p:Configuration=Release /p:Platform=x64 /v:minimal /m /p:CUDA_INCLUDE="$cudaRoot\include" /p:CUDA_LIB="$cudaRoot\lib\x64" /p:CUDA_BIN="$cudaRoot\bin"
exit /b %ERRORLEVEL%
"@
    Set-Content -Path $batPath -Value $batContent -Encoding ASCII

    Write-Host "  vcvars64: $vcvarsPath"
    Write-Host "  msbuild:  $msbuildPath"
    Write-Host ""
    cmd /c "`"$batPath`""
    $buildExit = $LASTEXITCODE
    Remove-Item -Path $batPath -ErrorAction SilentlyContinue

    if (Test-Path $bcBinAlt) { $bcBin = $bcBinAlt }
    if (-not (Test-Path $bcBin)) {
        Write-Host ""
        Write-Host "Build did not produce cuBitCrack.exe (msbuild exit $buildExit)." -ForegroundColor Yellow
        Write-Host "Open $bcDir\BitCrack.sln in Visual Studio 2022 and build the"
        Write-Host "'cudaBitCrack' project manually. The .exe will end up in"
        Write-Host "cudaBitCrack\bin\Release\ or cudaBitCrack\bin\x64\Release\."
        exit 1
    }
    Write-Host "  OK  Built: $bcBin" -ForegroundColor Green
}

Write-Host ""
Write-Host "  === Ready ===" -ForegroundColor Cyan
Write-Host ""
Write-Host "  Run BitCrack with the temp guard:" -ForegroundColor White
Write-Host "    npm run gpu:run                                # 250W cap, 70C target" -ForegroundColor Gray
Write-Host "    pwsh scripts\run-bitcrack.ps1 -PowerLimitW 200 -TempTarget 65" -ForegroundColor Gray
Write-Host ""
Write-Host "  In a second window, run the watcher so matches flow to the UI:" -ForegroundColor White
Write-Host "    npm run gpu:watch" -ForegroundColor Gray
Write-Host ""
Write-Host "  Make sure the Next.js dev server is running:" -ForegroundColor White
Write-Host "    npm run dev" -ForegroundColor Gray
Write-Host ""
