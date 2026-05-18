// Watches gpu/gpu_found.txt for new BitCrack matches and POSTs each new one
// to /api/save-match — so the web UI's "Found Keys" panel and the
// project-level found_keys.txt stay in sync with whatever the GPU finds.
//
// BitCrack output format (per match, separated by blank lines):
//   Address:     <p2pkh_address>
//   Private (hex):    <64-hex-priv>
//   Private (WIF):    <wif>
//   Compressed: yes|no
//
// Usage:  node scripts/gpu-watcher.mjs
//   env:  WATCH_FILE   (default: gpu/gpu_found.txt)
//         API_URL      (default: http://localhost:3000/api/save-match)
//         POLL_MS      (default: 1500)

import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root      = join(__dirname, '..');
const watchFile = process.env.WATCH_FILE || join(root, 'gpu', 'gpu_found.txt');
const apiUrl    = process.env.API_URL    || 'http://localhost:3000/api/save-match';
const pollMs    = parseInt(process.env.POLL_MS || '1500', 10);

const seenPrivs = new Set();
let lastSize = 0;

function parseMatches(text) {
  // Split on blank-line-separated blocks
  const blocks = text.split(/\n\s*\n+/).map(b => b.trim()).filter(Boolean);
  const matches = [];
  for (const blk of blocks) {
    const addr = blk.match(/^Address:\s*(\S+)/im)?.[1];
    const priv = blk.match(/^Private\s*\(hex\):\s*([0-9a-fA-F]{64})/im)?.[1];
    if (addr && priv) matches.push({ address: addr, privkey: priv.toLowerCase() });
  }
  return matches;
}

async function postOne(m) {
  try {
    const r = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        privkey: m.privkey,
        address: m.address,
        btc:     '50.00000000 BTC (assumed — verify on chain)',
        usd:     'see blockchain.info',
      }),
    });
    if (!r.ok) console.error('POST', apiUrl, '→', r.status);
    else       console.log('  ✓ forwarded to', apiUrl);
  } catch (e) {
    console.error('  ✗ POST failed:', e.message);
  }
}

async function tick() {
  try {
    const s = await stat(watchFile);
    if (s.size === lastSize) return;
    lastSize = s.size;
    const text = await readFile(watchFile, 'utf8');
    const matches = parseMatches(text);
    for (const m of matches) {
      if (seenPrivs.has(m.privkey)) continue;
      seenPrivs.add(m.privkey);
      console.log(`\n*** MATCH ***  ${m.address}  ${m.privkey.slice(0, 16)}…`);
      await postOne(m);
    }
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(e.message);
  }
}

console.log('Watching', watchFile);
console.log('Forwarding new matches to', apiUrl);
console.log(`Polling every ${pollMs}ms — Ctrl+C to stop.\n`);
setInterval(tick, pollMs);
tick();
