/**
 * Step 2: buy the 12 disclosed xStocks via Jupiter's v2 Meta-Aggregator.
 *
 * Endpoints used:
 *   GET  https://api.jup.ag/swap/v2/order    → quote + assembled tx
 *   POST https://api.jup.ag/swap/v2/execute  → signed, managed landing
 *
 * Many xStocks only route from USDC (xStocks xChange). We probe SOL first,
 * then USDC, and batch-fund USDC legs with one SOL→USDC swap per cycle.
 *
 * Reference:
 *   https://dev.jup.ag/docs/swap
 */

import { VersionedTransaction } from '@solana/web3.js';
import { ENV, normaliseWeights, NATIVE_SOL_MINT, USDC_MINT } from '../config.js';
import { connection, treasury } from '../solana.js';
import { log } from '../logger.js';

/** Minimum SOL per swap leg — below this Jupiter often rejects or routes fail. */
const MIN_LEG_LAMPORTS = 5_000_000n; // 0.005 SOL

/** Minimum USDC per leg (6 decimals). */
const MIN_LEG_USDC = 1_000_000n; // 1 USDC

/** Pause between Jupiter API calls to avoid 429 rate limits on the free tier. */
const QUOTE_DELAY_MS = 1_500;

type OrderResponse = {
  transaction: string;     // base64 VersionedTransaction
  requestId: string;
  inAmount:  string;       // raw input atoms
  outAmount: string;       // raw output atoms (estimated)
  priceImpactPct: string;
};

type ExecuteResponse = {
  status:   'Success' | 'Failed';
  signature?: string;
  error?:   string;
};

export type SwapResult = {
  symbol:   string;
  xMint:    string;
  inLamports: bigint;
  outAtoms:   bigint;
  signature?: string;
  ok:       boolean;
  error?:   string;
};

type RouteKind = 'sol' | 'usdc';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function jupHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (ENV.jupiter.apiKey) headers['x-api-key'] = ENV.jupiter.apiKey;
  return headers;
}

async function fetchOrder(
  inputMint: string,
  outputMint: string,
  amount: bigint,
): Promise<{ ok: true; order: OrderResponse } | { ok: false }> {
  const wallet = treasury();
  const url = new URL(`${ENV.jupiter.base}/swap/v2/order`);
  url.searchParams.set('inputMint',  inputMint);
  url.searchParams.set('outputMint', outputMint);
  url.searchParams.set('amount',     amount.toString());
  url.searchParams.set('slippageBps', String(ENV.jupiter.slippageBps));
  url.searchParams.set('taker',      wallet.publicKey.toBase58());

  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(QUOTE_DELAY_MS * (attempt + 1));
    const res = await fetch(url, { headers: jupHeaders() });
    if (res.status === 429) continue;
    if (!res.ok) return { ok: false };
    const order = (await res.json()) as OrderResponse;
    return { ok: true, order };
  }
  return { ok: false };
}

/**
 * Dry-run a quote to see if Jupiter can route input → xStock right now.
 */
async function canRoute(
  inputMint: string,
  outputMint: string,
  amount: bigint,
  minAmount: bigint,
): Promise<boolean> {
  const probe = amount < minAmount ? minAmount : amount;
  const res = await fetchOrder(inputMint, outputMint, probe);
  return res.ok;
}

/** Quote SOL → USDC to size a USDC-denominated leg probe. */
async function solToUsdcQuote(lamports: bigint): Promise<bigint | null> {
  const res = await fetchOrder(
    NATIVE_SOL_MINT.toBase58(),
    USDC_MINT.toBase58(),
    lamports < MIN_LEG_LAMPORTS ? MIN_LEG_LAMPORTS : lamports,
  );
  if (!res.ok) return null;
  return BigInt(res.order.outAmount);
}

/**
 * Buy the whole basket. Takes the lamports we're willing to spend (the
 * fees we just claimed, minus the reserve), splits by weight (bps) and
 * fires off a Jupiter order per holding.
 *
 * Probes SOL routes first, then USDC (Jupiter/xStocks xChange). Only legs
 * Jupiter can route this cycle are purchased; weight from failures rolls
 * into routable legs so 100% of spendable SOL still gets deployed.
 *
 * Returns one SwapResult per holding (success or failure).
 */
export async function buyBasket(spendLamports: bigint): Promise<SwapResult[]> {
  const allocs = normaliseWeights();

  log.info(
    { spend: spendLamports.toString(), legs: allocs.length },
    'jupiter · buying basket',
  );

  // 1) Probe which legs Jupiter can route today (SOL or USDC).
  type LegPlan = (typeof allocs)[number] & {
    lamports: bigint;
    route: RouteKind;
  };
  const routable: LegPlan[] = [];
  const skipped: SwapResult[] = [];

  for (const a of allocs) {
    const lamports = (spendLamports * BigInt(a.bps)) / 10_000n;
    await sleep(QUOTE_DELAY_MS);

    if (lamports < MIN_LEG_LAMPORTS) {
      skipped.push({
        symbol: a.symbol, xMint: a.xMint, inLamports: lamports, outAtoms: 0n, ok: false,
        error: `allocated ${lamports} lamports (< ${MIN_LEG_LAMPORTS} min leg)`,
      });
      continue;
    }

    const solOk = await canRoute(
      NATIVE_SOL_MINT.toBase58(), a.xMint, lamports, MIN_LEG_LAMPORTS,
    );
    if (solOk) {
      routable.push({ ...a, lamports, route: 'sol' });
      continue;
    }

    await sleep(QUOTE_DELAY_MS);
    const usdcProbe = await solToUsdcQuote(lamports);
    const usdcOk = usdcProbe !== null && usdcProbe >= MIN_LEG_USDC
      && await canRoute(USDC_MINT.toBase58(), a.xMint, usdcProbe, MIN_LEG_USDC);

    if (usdcOk) {
      routable.push({ ...a, lamports, route: 'usdc' });
      continue;
    }

    log.warn({ symbol: a.symbol, mint: a.xMint }, 'jupiter · no route this cycle');
    skipped.push({
      symbol: a.symbol, xMint: a.xMint, inLamports: lamports, outAtoms: 0n, ok: false,
      error: 'no Jupiter route (SOL or USDC)',
    });
  }

  if (routable.length === 0) {
    log.error('jupiter · no routable legs this cycle');
    return skipped;
  }

  // 2) Renormalise spend across routable legs only.
  const routableBps = routable.reduce((s, a) => s + a.bps, 0);
  log.info(
    {
      routable: routable.length,
      skipped: skipped.length,
      routableBps,
      solLegs: routable.filter(l => l.route === 'sol').length,
      usdcLegs: routable.filter(l => l.route === 'usdc').length,
    },
    'jupiter · routable legs',
  );

  const results: SwapResult[] = [...skipped];
  const solLegs = routable.filter(l => l.route === 'sol');
  const usdcLegs = routable.filter(l => l.route === 'usdc');

  // 3) SOL-denominated legs.
  for (const a of solLegs) {
    const legLamports = (spendLamports * BigInt(a.bps)) / BigInt(routableBps);
    if (legLamports < MIN_LEG_LAMPORTS) {
      results.push({
        symbol: a.symbol, xMint: a.xMint, inLamports: legLamports, outAtoms: 0n, ok: false,
        error: 'renormalised leg below minimum',
      });
      continue;
    }

    await sleep(QUOTE_DELAY_MS);
    try {
      const swap = await executeSwap(
        a.symbol,
        NATIVE_SOL_MINT.toBase58(),
        a.xMint,
        legLamports,
      );
      results.push(swap);
    } catch (e) {
      log.error({ err: e, symbol: a.symbol }, 'jupiter · SOL leg failed');
      results.push({
        symbol: a.symbol, xMint: a.xMint, inLamports: legLamports, outAtoms: 0n, ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  // 4) USDC-denominated legs — one SOL→USDC fund, then USDC→xStock per leg.
  if (usdcLegs.length > 0) {
    const usdcBps = usdcLegs.reduce((s, a) => s + a.bps, 0);
    const fundLamports = usdcLegs.reduce(
      (s, a) => s + (spendLamports * BigInt(a.bps)) / BigInt(routableBps),
      0n,
    );

    if (fundLamports < MIN_LEG_LAMPORTS) {
      for (const a of usdcLegs) {
        results.push({
          symbol: a.symbol, xMint: a.xMint, inLamports: 0n, outAtoms: 0n, ok: false,
          error: 'USDC fund below minimum',
        });
      }
    } else {
      await sleep(QUOTE_DELAY_MS);
      try {
        const fund = await executeSwap(
          'USDC-FUND',
          NATIVE_SOL_MINT.toBase58(),
          USDC_MINT.toBase58(),
          fundLamports,
        );
        log.info(
          { in: fund.inLamports.toString(), usdc: fund.outAtoms.toString() },
          'jupiter · SOL→USDC fund landed',
        );

        let usdcRemaining = fund.outAtoms;

        for (const [i, a] of usdcLegs.entries()) {
          const legLamports = (spendLamports * BigInt(a.bps)) / BigInt(routableBps);
          const isLast = i === usdcLegs.length - 1;
          const usdcAmount = isLast
            ? usdcRemaining
            : (fund.outAtoms * BigInt(a.bps)) / BigInt(usdcBps);
          usdcRemaining -= usdcAmount;

          if (usdcAmount < MIN_LEG_USDC) {
            results.push({
              symbol: a.symbol, xMint: a.xMint, inLamports: legLamports, outAtoms: 0n, ok: false,
              error: 'USDC leg below minimum',
            });
            continue;
          }

          await sleep(QUOTE_DELAY_MS);
          try {
            const swap = await executeSwap(a.symbol, USDC_MINT.toBase58(), a.xMint, usdcAmount);
            results.push({ ...swap, inLamports: legLamports });
          } catch (e) {
            log.error({ err: e, symbol: a.symbol }, 'jupiter · USDC leg failed');
            results.push({
              symbol: a.symbol, xMint: a.xMint, inLamports: legLamports, outAtoms: 0n, ok: false,
              error: e instanceof Error ? e.message : String(e),
            });
          }
        }
      } catch (e) {
        log.error({ err: e }, 'jupiter · SOL→USDC fund failed');
        for (const a of usdcLegs) {
          const legLamports = (spendLamports * BigInt(a.bps)) / BigInt(routableBps);
          results.push({
            symbol: a.symbol, xMint: a.xMint, inLamports: legLamports, outAtoms: 0n, ok: false,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
    }
  }

  return results;
}

async function executeSwap(
  symbol: string,
  inputMint: string,
  outputMint: string,
  amount: bigint,
): Promise<SwapResult> {
  const wallet = treasury();

  const url = new URL(`${ENV.jupiter.base}/swap/v2/order`);
  url.searchParams.set('inputMint',  inputMint);
  url.searchParams.set('outputMint', outputMint);
  url.searchParams.set('amount',     amount.toString());
  url.searchParams.set('slippageBps', String(ENV.jupiter.slippageBps));
  url.searchParams.set('taker',      wallet.publicKey.toBase58());
  url.searchParams.set('computeUnitPricePercentile', mapPriority(ENV.jupiter.priorityTier));

  const headers = jupHeaders();
  let orderRes: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(QUOTE_DELAY_MS * (attempt + 1));
    orderRes = await fetch(url, { headers });
    if (orderRes.status !== 429) break;
  }
  if (!orderRes || !orderRes.ok) {
    const text = orderRes ? await orderRes.text().catch(() => '') : 'no response';
    throw new Error(`jup /order ${orderRes?.status ?? '?'}: ${text}`);
  }
  const order = (await orderRes.json()) as OrderResponse;

  log.info(
    { symbol, in: order.inAmount, out: order.outAmount, impact: order.priceImpactPct },
    'jupiter · quote',
  );

  if (ENV.dryRun) {
    return {
      symbol,
      xMint: outputMint,
      inLamports: amount,
      outAtoms: BigInt(order.outAmount),
      ok: true,
    };
  }

  const tx = VersionedTransaction.deserialize(Buffer.from(order.transaction, 'base64'));
  tx.sign([wallet]);

  let execRes: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(QUOTE_DELAY_MS * (attempt + 1));
    execRes = await fetch(`${ENV.jupiter.base}/swap/v2/execute`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({
        signedTransaction: Buffer.from(tx.serialize()).toString('base64'),
        requestId:         order.requestId,
      }),
    });
    if (execRes.status !== 429) break;
  }
  if (!execRes || !execRes.ok) {
    const text = execRes ? await execRes.text().catch(() => '') : 'no response';
    throw new Error(`jup /execute ${execRes?.status ?? '?'}: ${text}`);
  }
  const exec = (await execRes.json()) as ExecuteResponse;
  if (exec.status !== 'Success') {
    throw new Error(`jup /execute Failed: ${exec.error ?? 'unknown'}`);
  }

  log.info({ symbol, signature: exec.signature }, 'jupiter · swap landed');

  await connection.confirmTransaction(exec.signature!, 'confirmed').catch(() => {});

  return {
    symbol,
    xMint: outputMint,
    inLamports: amount,
    outAtoms: BigInt(order.outAmount),
    signature: exec.signature,
    ok: true,
  };
}

function mapPriority(tier: string): string {
  switch (tier) {
    case 'low':        return '10';
    case 'medium':     return '25';
    case 'high':       return '50';
    case 'veryHigh':   return '75';
    case 'unsafeMax':  return '99';
    default:           return '50';
  }
}
