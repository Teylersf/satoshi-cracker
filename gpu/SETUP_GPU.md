# GPU Mode — driving an NVIDIA card from the Next.js app

This folder is where the GPU side lives: the address list, the BitCrack binary, the output log. Everything in this directory is gitignored except `SETUP_GPU.md`.

## The honest picture

> The Next.js app's CPU mode never touches the GPU — browsers can't dispatch secp256k1 work to CUDA. To actually use a 3090, you run **BitCrack** (a native CUDA tool, GPL-2.0) as a sidecar. The bridge is a single shared file: `gpu/gpu_found.txt`. The Next.js watcher tails it and POSTs new matches back to `/api/save-match`, so the **Found Keys** panel on the page stays in sync.

A 3090 with BitCrack does **~1.5–3 billion keys/sec**. Realistic chance of finding any Patoshi key in a human lifetime: still indistinguishable from zero (2²⁵⁶ keyspace). The card will be fully engaged, though, which is what you wanted.

## Architecture

```
┌─────────────────────────┐         ┌──────────────────────────┐
│   Next.js dev server    │  POST   │  scripts/gpu-watcher.mjs │
│   /api/save-match       │ ◀────── │   (tails gpu_found.txt)  │
│   /api/found-keys       │         └──────────────────────────┘
│   appends found_keys.txt│                       ▲
└─────────────────────────┘                       │ new lines
              ▲                                   │
              │ page polls                        │
              │                          ┌────────┴───────────┐
              │                          │  cuBitCrack.exe    │
              │                          │  (CUDA, your 3090) │
              │                          │  writes:           │
              │                          │  gpu/gpu_found.txt │
              │                          └────────────────────┘
              │                                   ▲
       ┌──────┴──────┐                            │ -i
       │   Browser   │                            │
       │   page UI   │                  gpu/addresses.txt
       └─────────────┘                  (21,953 lines)
```

## Prerequisites

You need all four. The setup script (`scripts/setup-gpu.ps1`) checks them.

| Component | What it gives you | Install |
|---|---|---|
| NVIDIA driver | `nvidia-smi`, the GPU itself | Already installed (you have a 3090) |
| **CUDA Toolkit 12.x** | `nvcc` (CUDA compiler), CUDA headers | https://developer.nvidia.com/cuda-downloads — pick Windows / x86_64 / 11 / exe(local). ~3 GB. |
| **Visual Studio 2022 Build Tools** | `msbuild`, MSVC compiler | https://aka.ms/vs/17/release/vs_BuildTools.exe — during install, check **"Desktop development with C++"** |
| **Git for Windows** | `git` | https://git-scm.com/download/win |

After installing all four, **open a "x64 Native Tools Command Prompt for VS 2022"** (Start menu → that exact name) and run `pwsh` from inside it. That command prompt sets the environment variables MSBuild needs to find CUDA + MSVC. Other shells often work but this one is guaranteed.

## One-shot setup

From inside that x64 Native Tools shell:

```powershell
cd C:\Users\theri\Desktop\satoshi\nextjs-app
npm run gpu:setup
```

That runs `scripts/setup-gpu.ps1`, which:

1. Checks `nvidia-smi`, `nvcc`, `git`, `msbuild` are on PATH and reports any missing.
2. Prints your GPU's name, driver, VRAM, current power limit.
3. Generates `gpu/addresses.txt` from `public/satoshi-data.js` (calls the Node extractor).
4. `git clone`s BitCrack into `gpu/BitCrack/`.
5. Builds it with `msbuild BitCrack.sln /p:Configuration=Release /p:Platform=x64`.
6. Verifies the output binary exists.

If MSBuild fails on the CUDA targets (a known first-time issue on some setups), open `gpu/BitCrack/BitCrack.sln` in Visual Studio 2022 directly and click **Build → Build Solution**. The IDE fixes path issues automatically. The binary lands in `gpu/BitCrack/cudaBitCrack/bin/Release/cuBitCrack.exe`.

## Running

You'll have **three shells running** simultaneously:

**Shell 1 — the web app:**
```powershell
cd C:\Users\theri\Desktop\satoshi\nextjs-app
npm run dev
# leave this running, open http://localhost:3000
```

**Shell 2 — the GPU brute-forcer (must be Administrator):**
```powershell
# Right-click PowerShell → Run as Administrator
cd C:\Users\theri\Desktop\satoshi\nextjs-app
npm run gpu:run
# or with custom limits:
pwsh scripts\run-bitcrack.ps1 -PowerLimitW 200 -TempTarget 65
```

> Admin is needed because `nvidia-smi -pl` writes to the GPU's power-management settings. If you don't run as admin, the script warns and continues — BitCrack still runs, just without the soft cap. The card's own thermal limit will eventually throttle (usually at 83°C for a 3090, very loud).

**Shell 3 — the watcher (bridges GPU output to the web UI):**
```powershell
cd C:\Users\theri\Desktop\satoshi\nextjs-app
npm run gpu:watch
```

## Temperature management

`run-bitcrack.ps1` ships with a watchdog. Defaults:

- **Starting power limit:** 250 W (your 3090's stock TDP is 350 W; 250 W ≈ 70% power, ≈ 90% performance, much lower temps).
- **Temperature target:** 70 °C.
- **Floor:** 150 W. Watchdog will never reduce below this.

Feedback loop (every 5 s):

| Condition | Action |
|---|---|
| temp > target | drop power limit by 10 W (down to floor) |
| temp ≤ target − 6 for a full minute | raise power limit by 10 W (up to starting value) |
| else | hold steady |

All changes are logged to `gpu/temp-guard.log` with timestamps. To tail it:

```powershell
Get-Content gpu/temp-guard.log -Wait
```

**Tuning:**

- Hotter ambient (summer / case with poor airflow) → try `-PowerLimitW 200 -TempTarget 65`.
- Want max performance, you have good cooling → `-PowerLimitW 350 -TempTarget 80` (or just don't pass any flags — stock).
- Silent operation overnight → `-PowerLimitW 180 -TempTarget 60`.

The script restores your card's original power limit on exit (clean stop or Ctrl+C). If it crashes hard (BSOD etc.), reset manually:

```powershell
nvidia-smi -i 0 -pl <your original W>     # e.g. 350 for stock 3090
```

## Output

BitCrack writes matches to `gpu/gpu_found.txt` in this format:

```
Address:           1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa
Private (hex):     0000000000000000000000000000000000000000000000000000000000000001
Private (WIF):     KwDiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn
Compressed:        yes
```

The watcher parses each `Address:` / `Private (hex):` pair, dedupes against keys it has already forwarded, and POSTs to `http://localhost:3000/api/save-match`. The Next.js server appends a formatted entry to `found_keys.txt` in the project root, which the page picks up on its next refresh.

## Stopping cleanly

In each shell: **Ctrl+C** once. The runner script catches the interrupt, kills the watchdog job, and calls `nvidia-smi -pl <original>` to restore the power limit before exiting.

If you skip the watcher or web server, BitCrack still works standalone — its output file is the source of truth.

## Troubleshooting

**"nvcc not found"** — CUDA Toolkit isn't installed or its bin folder isn't on PATH. The toolkit usually adds itself to PATH; restart your shell after install.

**"msbuild not found"** — You're in a regular shell. Open the **"x64 Native Tools Command Prompt for VS 2022"** instead and start PowerShell from there.

**Build fails on CUDA targets** — Open `gpu/BitCrack/BitCrack.sln` in Visual Studio 2022 directly. First-time builds sometimes need the IDE to set up CUDA include paths.

**`Set-PowerLimit` fails / `nvidia-smi: Insufficient Permissions`** — Run PowerShell as Administrator. Without admin, the script warns and BitCrack still runs without the soft cap.

**BitCrack reports 0 keys/sec** — Your address file is probably empty. Re-run `npm run gpu:export`.

**Page's Found Keys card doesn't update** — Make sure the watcher is running and that the Next.js dev server is up. The watcher logs each POST; check its output.

**Temp still climbs above target** — Lower the starting `-PowerLimitW` (e.g. 200, 180). Below ~150 W the GPU gets too slow to be useful. If even that doesn't help, check case airflow / fan curves with MSI Afterburner.

## Alternative GPU tools

The watcher's regex (`scripts/gpu-watcher.mjs`) is tuned for BitCrack's output format. If you'd rather use **KeyHunt-Cuda** or **VanitySearch**, point the watcher at their output file via the `WATCH_FILE` env var:

```powershell
$env:WATCH_FILE='gpu\my_other_tool_out.txt'
node scripts\gpu-watcher.mjs
```

You'll likely need to adjust `parseMatches()` for the other tool's format — it's a 15-line function.
