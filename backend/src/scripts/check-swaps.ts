/**
 * Quote every xStock leg on Jupiter without signing anything.
 * Probes SOL first, then USDC (many xStocks only route from USDC).
 *
 *   npm run check:swaps
 */

import { HOLDINGS, ENV, NATIVE_SOL_MINT, USDC_MINT } from '../config.js';
import { treasury } from '../solana.js';
import { log } from '../logger.js';

const TEST_LAMPORTS = 10_000_000n; // 0.01 SOL per quote
const QUOTE_DELAY_MS = 1_500;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const headers: Record<string, string> = {};
if (ENV.jupiter.apiKey) headers['x-api-key'] = ENV.jupiter.apiKey;

let walletPk = 'unknown';
try {
  walletPk = treasury().publicKey.toBase58();
} catch {
  /* ok for quote-only */
}

async function quote(inputMint: string, outputMint: string, amount: bigint): Promise<boolean> {
  const url = new URL(`${ENV.jupiter.base}/swap/v2/order`);
  url.searchParams.set('inputMint', inputMint);
  url.searchParams.set('outputMint', outputMint);
  url.searchParams.set('amount', amount.toString());
  url.searchParams.set('slippageBps', String(ENV.jupiter.slippageBps));
  url.searchParams.set('taker', walletPk);
  const res = await fetch(url, { headers });
  return res.ok;
}

async function usdcProbeAmount(): Promise<bigint> {
  const url = new URL(`${ENV.jupiter.base}/swap/v2/order`);
  url.searchParams.set('inputMint', NATIVE_SOL_MINT.toBase58());
  url.searchParams.set('outputMint', USDC_MINT.toBase58());
  url.searchParams.set('amount', TEST_LAMPORTS.toString());
  url.searchParams.set('slippageBps', String(ENV.jupiter.slippageBps));
  url.searchParams.set('taker', walletPk);
  const res = await fetch(url, { headers });
  if (!res.ok) return 5_000_000n;
  const data = (await res.json()) as { outAmount?: string };
  return BigInt(data.outAmount ?? '5000000');
}

let ok = 0;
let fail = 0;

const usdcAmount = await usdcProbeAmount();

for (const h of HOLDINGS.filter(x => x.enabled)) {
  await sleep(QUOTE_DELAY_MS);

  try {
    const solOk = await quote(NATIVE_SOL_MINT.toBase58(), h.xMint, TEST_LAMPORTS);
    if (solOk) {
      ok += 1;
      log.info({ symbol: h.symbol, mint: h.xMint, route: 'SOL' }, 'quote · OK');
      continue;
    }

    await sleep(QUOTE_DELAY_MS);
    const usdcOk = await quote(USDC_MINT.toBase58(), h.xMint, usdcAmount);
    if (usdcOk) {
      ok += 1;
      log.info({ symbol: h.symbol, mint: h.xMint, route: 'USDC' }, 'quote · OK');
      continue;
    }

    fail += 1;
    log.warn({ symbol: h.symbol, mint: h.xMint }, 'quote · FAIL (no SOL or USDC route)');
  } catch (e) {
    fail += 1;
    log.warn({ symbol: h.symbol, err: e }, 'quote · FAIL');
  }
}

log.info({ ok, fail, total: HOLDINGS.filter(x => x.enabled).length }, 'check:swaps · summary');
process.exit(fail > 0 ? 1 : 0);
