/**
 * Multi-core grinder for a vanity Solana mint address.
 *
 * Usage:
 *   npm run grind-mint                            # any spelling of "pump"
 *   npm run grind-mint -- --suffix=trump          # any spelling of "trump"
 *   npm run grind-mint -- --suffix=trump --exact  # exactly "trump" (case-sensitive)
 *   npm run grind-mint -- --prefix=Tf             # starts with Tf
 *   npm run grind-mint -- --workers=8             # cap worker count
 *
 * Outputs:
 *   • the chosen public key (your future CA)
 *   • mint-keypair.json        (Solana CLI byte-array format)
 *   • mint-private-key.txt     (base58 — paste into Phantom / Photon / BullX / Axiom / Bloom)
 *
 * Both files are gitignored and mode 600.
 */

import { Worker } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import bs58 from 'bs58';
import { log } from '../logger.js';

type Args = {
  suffix?:        string;
  prefix?:        string;
  caseSensitive:  boolean;
  workers:        number;
  out:            string;
};

function parseArgs(): Args {
  const out: Args = {
    caseSensitive: false,
    workers:       Math.max(1, availableParallelism() - 1),
    out:           'mint-keypair.json',
  };
  for (const a of process.argv.slice(2)) {
    if (a.startsWith('--suffix='))           out.suffix = a.slice(9);
    else if (a.startsWith('--prefix='))      out.prefix = a.slice(9);
    else if (a === '--exact')                out.caseSensitive = true;
    else if (a.startsWith('--workers='))     out.workers = Math.max(1, Number(a.slice(10)));
    else if (a.startsWith('--out='))         out.out = a.slice(6);
  }
  if (!out.suffix && !out.prefix) out.suffix = 'pump';
  return out;
}

const BASE58_BAD = /[0OIl]/;
function validateAlphabet(s: string): void {
  if (BASE58_BAD.test(s)) {
    throw new Error(`"${s}" contains base58-illegal chars (0, O, I, l). Pick something else.`);
  }
}

function approxOdds(len: number, caseSensitive: boolean): number {
  const ALPH = 58;
  // when case-insensitive, each letter has ~2 valid base58 spellings (T or t).
  // Numerals don't get the boost. Approximate: assume 80% letters.
  const perChar = caseSensitive ? ALPH : ALPH / (0.8 * 2 + 0.2 * 1);
  return Math.pow(perChar, len);
}

function fmtSeconds(s: number): string {
  if (!Number.isFinite(s) || s < 1) return '<1s';
  if (s < 90)       return `${Math.round(s)}s`;
  if (s < 3600)     return `${Math.round(s / 60)}m`;
  if (s < 86_400)   return `${(s / 3600).toFixed(1)}h`;
  return `${(s / 86_400).toFixed(1)}d`;
}

const args = parseArgs();
if (args.suffix) validateAlphabet(args.suffix);
if (args.prefix) validateAlphabet(args.prefix);

const targetLen = (args.suffix?.length ?? 0) + (args.prefix?.length ?? 0);
const expectedTries = approxOdds(targetLen, args.caseSensitive);

log.info(
  {
    suffix:         args.suffix,
    prefix:         args.prefix,
    caseSensitive:  args.caseSensitive,
    workers:        args.workers,
    expectedTries:  expectedTries.toLocaleString(undefined, { maximumFractionDigits: 0 }),
  },
  'grinding vanity mint…',
);

// ────────────────────────────────────────────────────────────────────
// Spin up the worker pool
// ────────────────────────────────────────────────────────────────────
const workerUrl = new URL('./grind-worker.ts', import.meta.url);
const pool: Worker[] = [];
let totalTries = 0;
const t0 = Date.now();
let found = false;

for (let i = 0; i < args.workers; i++) {
  const w = new Worker(workerUrl, {
    workerData: {
      suffix:        args.suffix ?? null,
      prefix:        args.prefix ?? null,
      caseSensitive: args.caseSensitive,
    },
  });
  w.on('message', (msg: { type: 'stats'; tries: number } | { type: 'found'; address: string; secretKey: number[] }) => {
    if (msg.type === 'stats') {
      totalTries += msg.tries;
      return;
    }
    if (msg.type === 'found' && !found) {
      found = true;
      finish(msg.address, msg.secretKey);
    }
  });
  w.on('error', (e) => log.error({ err: e }, 'worker error'));
  pool.push(w);
}

// Periodic progress log with rate + ETA
const ticker = setInterval(() => {
  const elapsed = (Date.now() - t0) / 1000;
  const rate    = totalTries / Math.max(elapsed, 0.1);
  const remaining = Math.max(0, expectedTries - totalTries);
  const eta = remaining / Math.max(rate, 1);
  log.info(
    {
      tries:   totalTries.toLocaleString(),
      rate:    Math.round(rate).toLocaleString() + '/s',
      eta:     fmtSeconds(eta),
      elapsed: fmtSeconds(elapsed),
    },
    'still grinding…',
  );
}, 3000);

function finish(address: string, secretKeyArr: number[]): void {
  clearInterval(ticker);
  for (const w of pool) w.terminate().catch(() => {});

  const secretKey = Uint8Array.from(secretKeyArr);
  const jsonPath  = path.resolve(args.out);
  const b58Path   = path.resolve('mint-private-key.txt');

  fs.writeFileSync(jsonPath, JSON.stringify(Array.from(secretKey)));
  fs.writeFileSync(b58Path, bs58.encode(secretKey));
  try {
    fs.chmodSync(jsonPath, 0o600);
    fs.chmodSync(b58Path,  0o600);
  } catch { /* Windows */ }

  const elapsed = (Date.now() - t0) / 1000;
  log.info(
    {
      address,
      tries:    totalTries.toLocaleString(),
      elapsed:  fmtSeconds(elapsed),
      keypair:  path.basename(jsonPath),
      base58:   path.basename(b58Path),
    },
    '✔ vanity mint found',
  );
  log.info(
    [
      '',
      'Next steps:',
      `  1. Set in .env →  TRUMPFOLIO_MINT=${address}`,
      '  2. Treat both keypair files like a wallet seed — never commit, never paste in chat.',
      '  3. When you launch with a third-party launcher (Photon / BullX / Axiom / Bloom):',
      '       paste the contents of mint-private-key.txt (base58) into the "custom mint" field.',
      '',
    ].join('\n'),
  );
  process.exit(0);
}
