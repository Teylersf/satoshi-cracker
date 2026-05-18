# run-bitcrack.ps1
# Runs cuBitCrack against the Satoshi address list with a temperature guard.
#
# Strategy:
#   1. Set a soft power limit via "nvidia-smi -pl" (default 250W; a 3090's
#      stock TDP is 350W, so 250W is about 70% power, pins temp ~65-70 C).
#   2. Background watchdog polls temperature every 5s. If reading exceeds
#      $TempTarget, drops power limit by 10W (floor 150W). If below
#      target-6 for a full minute, raises it 10W (ceiling = starting value).
#   3. On exit (clean or Ctrl+C), restore the original power limit.
#
# NOTE: nvidia-smi power-limit changes typically require running PowerShell
# as Administrator. Without admin the script warns and continues -- BitCrack
# still runs, just without the soft cap. The card's hardware thermal limit
# (usually 83 C for a 3090) will still kick in eventually.
#
# Usage:
#   pwsh scripts\run-bitcrack.ps1
#   pwsh scripts\run-bitcrack.ps1 -PowerLimitW 200 -TempTarget 65
#   pwsh scripts\run-bitcrack.ps1 -BitCrackPath 'C:\path\to\cuBitCrack.exe'

param(
    [int]    $PowerLimitW     = 250,
    [int]    $TempTarget      = 70,
    [int]    $TempFloor       = 150,
    [string] $BitCrackPath    = "",
    [string] $AddressFile     = "",
    [string] $OutFile         = "",
    [int]    $GpuIndex        = 0,
    [int]    $BlocksPerSm     = 32,
    [int]    $ThreadsPerBlock = 256
)

$ErrorActionPreference = 'Stop'

$scriptDir = $PSScriptRoot
$root      = Split-Path -Parent $scriptDir
if (-not $AddressFile) { $AddressFile = Join-Path $root 'gpu\addresses.txt' }
if (-not $OutFile)     { $OutFile     = Join-Path $root 'gpu\gpu_found.txt' }

# Prereq: nvidia-smi
if (-not (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: nvidia-smi not found on PATH." -ForegroundColor Red
    Write-Host "  Install the NVIDIA driver."
    exit 1
}

# Locate cuBitCrack.exe
if (-not $BitCrackPath) {
    $candidates = @(
        (Join-Path $root 'gpu\cuBitCrack.exe'),
        (Join-Path $root 'gpu\BitCrack\x64\Release\cuBitCrack.exe'),
        (Join-Path $root 'gpu\BitCrack\Release\cuBitCrack.exe'),
        (Join-Path $root 'gpu\BitCrack\bin\cuBitCrack.exe'),
        "$env:USERPROFILE\BitCrack\bin\cuBitCrack.exe"
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { $BitCrackPath = $c; break }
    }
}
if (-not $BitCrackPath -or -not (Test-Path $BitCrackPath)) {
    Write-Host "ERROR: cuBitCrack.exe not found." -ForegroundColor Red
    Write-Host "  Run 'npm run gpu:setup' first to build it."
    exit 1
}
if (-not (Test-Path $AddressFile)) {
    Write-Host "ERROR: address file not found: $AddressFile" -ForegroundColor Red
    Write-Host "  Run 'npm run gpu:export' first."
    exit 1
}

function Get-PowerLimit() {
    $raw = nvidia-smi --query-gpu=power.limit --format=csv,noheader,nounits -i $GpuIndex
    return [int]([math]::Round([double]($raw.Trim())))
}
function Get-Temp() {
    $raw = nvidia-smi --query-gpu=temperature.gpu --format=csv,noheader,nounits -i $GpuIndex
    return [int]($raw.Trim())
}
function Set-PowerLimit([int]$watts) {
    nvidia-smi -i $GpuIndex -pl $watts 2>&1 | Out-Null
    return ($LASTEXITCODE -eq 0)
}

$originalLimit = Get-PowerLimit
Write-Host ""
Write-Host "  === Satoshi GPU Cracker (temp-guarded) ===" -ForegroundColor Cyan
Write-Host "  GPU index:     $GpuIndex"
Write-Host "  Original PL:   $originalLimit W"
Write-Host "  Starting PL:   $PowerLimitW W"
Write-Host "  Temp target:   $TempTarget C  (floor PL $TempFloor W)"
Write-Host "  BitCrack:      $BitCrackPath"
Write-Host "  Addresses:     $AddressFile"
Write-Host "  Output file:   $OutFile"
Write-Host ""

if (-not (Set-PowerLimit $PowerLimitW)) {
    Write-Host "  WARNING: power limit could not be set (need to run as Admin)." -ForegroundColor Yellow
    Write-Host "           Continuing without soft cap -- temp will follow BitCrack's natural draw."
    Write-Host ""
} else {
    Write-Host "  OK  Power limit set to $PowerLimitW W" -ForegroundColor Green
    Write-Host ""
}

# Temperature watchdog (background job)
$wdScript = {
    param($gpuIdx, $tempTarget, $tempFloor, $ceiling, $logFile)
    $coolStreak = 0
    while ($true) {
        $tempRaw = nvidia-smi --query-gpu=temperature.gpu --format=csv,noheader,nounits -i $gpuIdx
        $temp    = [int]($tempRaw.Trim())
        $plRaw   = nvidia-smi --query-gpu=power.limit       --format=csv,noheader,nounits -i $gpuIdx
        $pl      = [int]([math]::Round([double]($plRaw.Trim())))

        if ($temp -gt $tempTarget) {
            $coolStreak = 0
            if ($pl -gt $tempFloor) {
                $new = [Math]::Max($tempFloor, $pl - 10)
                nvidia-smi -i $gpuIdx -pl $new 2>&1 | Out-Null
                Add-Content -Path $logFile -Value "$(Get-Date -Format HH:mm:ss) [HOT $temp C] PL $pl -> $new W"
            }
        } elseif ($temp -le ($tempTarget - 6)) {
            $coolStreak++
            if ($coolStreak -ge 12 -and $pl -lt $ceiling) {
                $new = [Math]::Min($ceiling, $pl + 10)
                nvidia-smi -i $gpuIdx -pl $new 2>&1 | Out-Null
                Add-Content -Path $logFile -Value "$(Get-Date -Format HH:mm:ss) [COOL $temp C / 60s] PL $pl -> $new W"
                $coolStreak = 0
            }
        } else {
            $coolStreak = 0
        }
        Start-Sleep -Seconds 5
    }
}

$watchdogLog = Join-Path $root 'gpu\temp-guard.log'
Set-Content -Path $watchdogLog -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') run-bitcrack.ps1 started; target ${TempTarget}C, floor ${TempFloor}W, ceiling ${PowerLimitW}W"
$wd = Start-Job -ScriptBlock $wdScript -ArgumentList $GpuIndex, $TempTarget, $TempFloor, $PowerLimitW, $watchdogLog

Write-Host "  OK  Temp watchdog started (log: $watchdogLog)" -ForegroundColor Green
Write-Host ""
Write-Host "  Starting BitCrack...  (Ctrl+C to stop)" -ForegroundColor Cyan
Write-Host ""

$bitcrackLog = Join-Path $root 'gpu\bitcrack.log'
Set-Content -Path $bitcrackLog -Value "" -Encoding ASCII

# WS PowerShell 5.1 wraps each `2>&1`-redirected stderr line as a
# NativeCommandError ErrorRecord, which under `$ErrorActionPreference='Stop'`
# terminates immediately. BitCrack writes its progress to stdout, so we don't
# need to merge. Let stderr go straight to the console; capture stdout to the
# log via Tee-Object.
$prevEAP = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
    # No -f flag: BitCrack uses \r to overwrite progress in-place. /f forces
    # a flush + newline per update, which through Tee-Object cuts throughput
    # by ~10x (e.g. 36 MKey/s instead of 350). The API splits on \r anyway.
    & $BitCrackPath -i $AddressFile -o $OutFile -b $BlocksPerSm -t $ThreadsPerBlock -d $GpuIndex |
        Tee-Object -FilePath $bitcrackLog
}
catch {
    Write-Host "BitCrack errored: $_" -ForegroundColor Red
}
finally {
    $ErrorActionPreference = $prevEAP
}
finally {
    Write-Host ""
    Write-Host "  Stopping watchdog..."
    if ($wd) {
        try { Stop-Job -Job $wd -ErrorAction SilentlyContinue } catch {}
        try { Remove-Job -Job $wd -Force -ErrorAction SilentlyContinue } catch {}
    }
    Write-Host "  Restoring power limit to $originalLimit W..."
    Set-PowerLimit $originalLimit | Out-Null
    Write-Host "  Done." -ForegroundColor Green
}
