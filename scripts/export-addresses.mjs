// Reads public/satoshi-data.js, extracts every P2PKH address from the
// SATOSHI_HASH160 map, and writes one address per line to gpu/addresses.txt
// (the input format BitCrack / KeyHunt-Cuda expect with `-i`).
//
// Usage:  node scripts/export-addresses.mjs

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root      = join(__dirname, '..');
const inFile    = join(root, 'public', 'satoshi-data.js');
const outDir    = join(root, 'gpu');
const outFile   = join(outDir, 'addresses.txt');

const text = readFileSync(inFile, 'utf8');

// The data file declares `const _SD = [...]` at module scope. We wrap it in
// an IIFE inside eval() so we can capture _SD without globalThis gymnastics.
let data;
try {
  data = eval(`(function(){ ${text}; return _SD; })()`);
} catch (e) {
  console.error('Could not parse', inFile, '-', e.message);
  process.exit(1);
}

if (!Array.isArray(data)) {
  console.error('_SD did not evaluate to an array');
  process.exit(1);
}

if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

const addresses = data.map(e => e[1]).filter(Boolean);
writeFileSync(outFile, addresses.join('\n') + '\n');

console.log(`Wrote ${addresses.length.toLocaleString()} addresses to ${outFile}`);
console.log(`First three: ${addresses.slice(0, 3).join(', ')}`);
