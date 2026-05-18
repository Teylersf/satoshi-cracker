import { NextResponse } from 'next/server';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { stat, open } from 'node:fs/promises';
import { join } from 'node:path';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const execFileP = promisify(execFile);

type NvidiaStats =
  | {
      ok: true;
      name: string;
      tempC: number;
      powerW: number;
      utilizationPct: number;
      memoryUsedMB: number;
      memoryTotalMB: number;
      driver: string;
    }
  | { ok: false; error: string };

async function getNvidiaSmiStats(): Promise<NvidiaStats> {
  try {
    const { stdout } = await execFileP('nvidia-smi', [
      '--query-gpu=name,temperature.gpu,power.draw,utilization.gpu,memory.used,memory.total,driver_version',
      '--format=csv,noheader,nounits',
    ], { timeout: 4000 });
    const parts = stdout.trim().split(',').map((s) => s.trim());
    if (parts.length < 7) throw new Error('nvidia-smi returned unexpected output');
    const [name, temp, power, util, memUsed, memTotal, driver] = parts;
    return {
      ok: true,
      name,
      tempC: parseInt(temp, 10),
      powerW: parseFloat(power),
      utilizationPct: parseInt(util, 10),
      memoryUsedMB: parseInt(memUsed, 10),
      memoryTotalMB: parseInt(memTotal, 10),
      driver,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
}

type BitCrackStats =
  | { running: true; speedMKeysSec: number; totalKeys: number; targets: number; lastLine: string }
  | { running: false; reason?: string; lastLine?: string };

async function getBitCrackStats(): Promise<BitCrackStats> {
  const file = join(process.cwd(), 'gpu', 'bitcrack.log');
  let size = 0;
  try {
    const s = await stat(file);
    size = s.size;
  } catch {
    return { running: false, reason: 'no log file (BitCrack not started yet)' };
  }
  if (size === 0) return { running: false, reason: 'log empty' };

  // Read last 16 KB. BitCrack with `-f` writes one progress line per update.
  // PowerShell 5.1's Tee-Object defaults to UTF-16 LE, but a future change to
  // the script may use UTF-8 — so decode either.
  const readBytes = Math.min(size, 16384);
  const buf = Buffer.alloc(readBytes);
  const fh = await open(file, 'r');
  try {
    await fh.read(buf, 0, readBytes, Math.max(0, size - readBytes));
  } finally {
    await fh.close();
  }
  // Heuristic: if >25% of bytes are NULs, it's UTF-16 LE.
  let nullCount = 0;
  for (let i = 1; i < buf.length; i += 2) if (buf[i] === 0) nullCount++;
  const isUtf16 = nullCount > buf.length / 4;
  // strip BOM if present
  let start = 0;
  if (isUtf16 && buf[0] === 0xff && buf[1] === 0xfe) start = 2;
  else if (!isUtf16 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) start = 3;
  const tail = isUtf16
    ? buf.subarray(start).toString('utf16le')
    : buf.subarray(start).toString('utf8');
  const lines = tail.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);

  // Find the most recent progress line, walking back.
  // Format: "NVIDIA GeForce R ####MB / ####MB | NNNNN targets 123.45 MKey/s (1,234,567,890 total) [HH:MM:SS]"
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const m = line.match(/(\d+\.?\d*)\s+MKey\/s\s+\(([\d,]+)\s+total\)/i);
    if (m) {
      const tgt = line.match(/(\d+)\s+targets/i);
      return {
        running: true,
        speedMKeysSec: parseFloat(m[1]),
        totalKeys: parseInt(m[2].replace(/,/g, ''), 10),
        targets: tgt ? parseInt(tgt[1], 10) : 0,
        lastLine: line,
      };
    }
  }
  return { running: false, reason: 'no progress line yet', lastLine: lines[lines.length - 1] };
}

export async function GET() {
  const [nvidia, bitcrack] = await Promise.all([getNvidiaSmiStats(), getBitCrackStats()]);
  return NextResponse.json(
    { nvidia, bitcrack, ts: Date.now() },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
