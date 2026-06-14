/**
 * Worker thread for grind-mint.
 * Lives in its own thread and pumps out matches to the parent.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { Keypair } from '@solana/web3.js';

type WD = { suffix: string | null; prefix: string | null; caseSensitive: boolean };
const { suffix, prefix, caseSensitive } = workerData as WD;

const target = (s: string) => (caseSensitive ? s : s.toLowerCase());
const wantSuffix = suffix ? target(suffix) : null;
const wantPrefix = prefix ? target(prefix) : null;

let batchTries = 0;

// Flush stats counter to the parent once a second so the main thread
// can show a combined rate without flooding the channel.
setInterval(() => {
  if (batchTries > 0) {
    parentPort?.postMessage({ type: 'stats', tries: batchTries });
    batchTries = 0;
  }
}, 1000).unref();

while (true) {
  const kp = Keypair.generate();
  const addr = kp.publicKey.toBase58();
  const probe = target(addr);
  batchTries++;

  if (wantSuffix && !probe.endsWith(wantSuffix)) continue;
  if (wantPrefix && !probe.startsWith(wantPrefix)) continue;

  parentPort?.postMessage({
    type: 'found',
    address: addr,
    secretKey: Array.from(kp.secretKey),
  });
  break;
}
