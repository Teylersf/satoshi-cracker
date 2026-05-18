# fix-cuda-integration.ps1
# Copies CUDA Toolkit's MSBuild integration files (CUDA <ver>.props/.targets/.xml/Nvda.Build.CudaTasks.dll)
# from the toolkit install into VS 2022 BuildTools' BuildCustomizations directory.
#
# Why: the CUDA installer usually does this automatically, but only if it finds a "full" Visual Studio
# install. If you only have VS BuildTools (no IDE), the props don't get copied and any .vcxproj that
# uses CUDA fails with "CUDA <ver>.props was not found".
#
# Requires Administrator (writing to "Program Files (x86)"). Self-elevates with UAC prompt.

$ErrorActionPreference = 'Stop'

# Self-elevate if not admin
$current = [Security.Principal.WindowsIdentity]::GetCurrent()
$isAdmin = ([Security.Principal.WindowsPrincipal]$current).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "Re-launching as Administrator (UAC prompt will appear)..." -ForegroundColor Yellow
    $psExe = (Get-Command powershell).Source
    $args = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath)
    Start-Process -FilePath $psExe -ArgumentList $args -Verb RunAs -Wait
    exit $LASTEXITCODE
}

Write-Host ""
Write-Host "  === CUDA -> VS BuildCustomizations installer ===" -ForegroundColor Cyan
Write-Host ""

# Find the CUDA toolkit's integration dir
$cudaCandidates = @(
    "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.6\extras\visual_studio_integration\MSBuildExtensions",
    "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.5\extras\visual_studio_integration\MSBuildExtensions",
    "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.4\extras\visual_studio_integration\MSBuildExtensions",
    "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.3\extras\visual_studio_integration\MSBuildExtensions",
    "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.2\extras\visual_studio_integration\MSBuildExtensions",
    "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.1\extras\visual_studio_integration\MSBuildExtensions",
    "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.0\extras\visual_studio_integration\MSBuildExtensions"
)
$cudaSrc = $cudaCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $cudaSrc) {
    Write-Host "  Could not locate CUDA toolkit's visual_studio_integration directory." -ForegroundColor Red
    Write-Host "  Looked under: C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v12.*\extras\visual_studio_integration\MSBuildExtensions"
    Read-Host "  Press Enter to exit"
    exit 1
}
Write-Host "  Source: $cudaSrc" -ForegroundColor Gray

# Find VS BuildTools BuildCustomizations directory
$vsCandidates = @(
    'C:\Program Files\Microsoft Visual Studio\2022\Enterprise\MSBuild\Microsoft\VC\v170\BuildCustomizations',
    'C:\Program Files\Microsoft Visual Studio\2022\Professional\MSBuild\Microsoft\VC\v170\BuildCustomizations',
    'C:\Program Files\Microsoft Visual Studio\2022\Community\MSBuild\Microsoft\VC\v170\BuildCustomizations',
    'C:\Program Files (x86)\Microsoft Visual Studio\2022\Enterprise\MSBuild\Microsoft\VC\v170\BuildCustomizations',
    'C:\Program Files (x86)\Microsoft Visual Studio\2022\Professional\MSBuild\Microsoft\VC\v170\BuildCustomizations',
    'C:\Program Files (x86)\Microsoft Visual Studio\2022\Community\MSBuild\Microsoft\VC\v170\BuildCustomizations',
    'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\MSBuild\Microsoft\VC\v170\BuildCustomizations',
    'C:\Program Files (x86)\Microsoft Visual Studio\2019\BuildTools\MSBuild\Microsoft\VC\v160\BuildCustomizations'
)
$copied = 0
foreach ($dst in $vsCandidates) {
    if (-not (Test-Path $dst)) { continue }
    Write-Host "  Target: $dst" -ForegroundColor Gray
    Copy-Item -Path (Join-Path $cudaSrc '*') -Destination $dst -Force
    $copied++
}

if ($copied -eq 0) {
    Write-Host "  No VS BuildCustomizations directories found." -ForegroundColor Red
    Read-Host "  Press Enter to exit"
    exit 1
}

Write-Host ""
Write-Host "  Done. Copied CUDA integration into $copied VS install(s)." -ForegroundColor Green
Write-Host ""
Read-Host "  Press Enter to close this window"
