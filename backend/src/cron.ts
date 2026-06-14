/**
 * The Trumpfolio cycle, every 5 minutes:
 *
 *   1. claimCreatorFees()         — sweep pump.fun fees into treasury
 *   2. read treasury SOL balance, subtract gas reserve
 *   3. buyBasket()                — swap SOL → 12 xStocks via Jupiter
 *   4. snapshotHolders()          — find current holders + their bps shares
 *   5. distributeLeg() x N        — send each xStock to every holder pro-rata
 *
 * Also serves a small HTTP API on port API_PORT so the public website can
 * read live treasury / holders / cycles / lastCycleAt.
 *
 * Run modes:
 *   tsx src/cron.ts            // loop forever, every 5 minutes
 *   tsx src/cron.ts --once     // run a single cycle and exit
 */

import cron from 'node-cron';
import { ENV, assertEnvForLive, normaliseWeights } from './config.js';
import { connection, treasury } from './solana.js';
import { log } from './logger.js';
import { claimCreatorFees } from './pump/fees.js';
import { buyBasket } from './jupiter/swap.js';
import { snapshotHolders } from './holders/snapshot.js';
import { distributeLeg } from './airdrop/distribute.js';
import { state, pushCycle, type CycleRecord } from './state.js';
import { startApi } from './server.js';

const SCHEDULE = '*/5 * * * *';
const API_PORT = Number(process.env.API_PORT ?? '3001');

async function cycle(): Promise<void> {
  const startedAt = new Date();
  const t0 = startedAt.getTime();
  log.info('────────────── cycle start ──────────────');

  const rec: CycleRecord = {
    startedAt:       startedAt.toISOString(),
    endedAt:         '',
    durationMs:      0,
    claimedLamports: '0',
    spendLamports:   '0',
    swapsOk:         0,
    swapsFailed:     0,
    holdersCount:    0,
    distributedLegs: 0,
    signatures:      [],
  };

  try {
    assertEnvForLive();

    // 1) claim (best-effort — datacenter IPs are often blocked by pump.fun Cloudflare)
    let claimed = 0n;
    try {
      claimed = await claimCreatorFees();
    } catch (e) {
      log.warn(
        { err: e instanceof Error ? e.message : String(e) },
        'pump.fun · claim failed, continuing with existing treasury balance',
      );
    }
    rec.claimedLamports = claimed.toString();

    // Refresh treasury balance for the API counter
    const wallet = treasury();
    state.treasuryLamports = BigInt(
      await connection.getBalance(wallet.publicKey, 'confirmed'),
    );

    if (ENV.claimOnly) {
      log.info({ claimed: claimed.toString() }, 'CLAIM_ONLY=1 → skipping buy + distribute');
      return;
    }

    // 2) compute spend
    const spend = state.treasuryLamports > ENV.reserveLamports
      ? state.treasuryLamports - ENV.reserveLamports
      : 0n;
    rec.spendLamports = spend.toString();
    log.info(
      { claimed: claimed.toString(), balance: state.treasuryLamports.toString(), spend: spend.toString() },
      'cycle · spend computed',
    );

    if (spend < ENV.minCycleSol) {
      log.warn('cycle · spend below MIN_CYCLE_SOL, skipping buy + distribute');
      return;
    }

    // 3) buy
    const swaps = await buyBasket(spend);
    rec.swapsOk     = swaps.filter(s => s.ok).length;
    rec.swapsFailed = swaps.length - rec.swapsOk;
    log.info({ ok: rec.swapsOk, fail: rec.swapsFailed }, 'cycle · swaps done');

    // 4) holders
    const snap = await snapshotHolders();
    rec.holdersCount = snap.holders.length;
    state.holders    = snap.holders.length;
    if (snap.holders.length === 0) {
      log.warn('cycle · no eligible holders, leaving xStocks in treasury for next cycle');
      return;
    }

    // 5) distribute each leg that was actually purchased this cycle
    const allocs = normaliseWeights();
    const bought = new Set(
      swaps.filter(s => s.ok && s.outAtoms > 0n).map(s => s.symbol),
    );
    for (const a of allocs) {
      if (!bought.has(a.symbol)) {
        log.warn({ symbol: a.symbol }, 'distribute · not purchased this cycle, skipping');
        continue;
      }
      try {
        const leg = await distributeLeg(a.symbol, a.xMint, snap.holders);
        rec.signatures.push(...leg.signatures);
        if (leg.ok) rec.distributedLegs += 1;
      } catch (e) {
        log.error({ err: e, symbol: a.symbol }, 'distribute · leg threw');
      }
    }
  } catch (e) {
    log.error({ err: e }, 'cycle failed');
    rec.error = e instanceof Error ? e.message : String(e);
  } finally {
    const endedAt = new Date();
    rec.endedAt    = endedAt.toISOString();
    rec.durationMs = endedAt.getTime() - t0;
    pushCycle(rec);
    state.nextCycleAt = nextDropAt().toISOString();
    log.info({ ms: rec.durationMs, cycles: state.cycles }, '────────────── cycle done ──────────────');
  }
}

/** Returns the next wall-clock multiple-of-5-minutes after now. */
function nextDropAt(): Date {
  const now  = new Date();
  const secs = now.getMinutes() * 60 + now.getSeconds();
  const rem  = 300 - (secs % 300);
  return new Date(now.getTime() + rem * 1000);
}

/** Refresh treasury + holder count for the website API (between full cycles). */
async function refreshLiveStats(): Promise<void> {
  try {
    if (ENV.treasuryKey) {
      const bal = await connection.getBalance(treasury().publicKey, 'confirmed');
      state.treasuryLamports = BigInt(bal);
    }
    if (ENV.trumpfolioMint) {
      const { holders } = await snapshotHolders();
      state.holders = holders.length;
    }
    state.nextCycleAt = nextDropAt().toISOString();
  } catch (err) {
    log.warn({ err }, 'live stats refresh failed');
  }
}

// ────────────────────────────────────────────────────────────────────
// Boot
// ────────────────────────────────────────────────────────────────────
const once = process.argv.includes('--once');

// API always runs so the website's counters work even before launch.
startApi(API_PORT);

// Push fresh numbers to /api/stats every 15s (website polls every 10s).
void refreshLiveStats();
setInterval(() => { void refreshLiveStats(); }, 15_000);

if (once) {
  await cycle();
  process.exit(0);
}

log.info({ schedule: SCHEDULE, dryRun: ENV.dryRun, claimOnly: ENV.claimOnly }, 'trumpfolio-bot · scheduled');
state.nextCycleAt = nextDropAt().toISOString();
cron.schedule(SCHEDULE, () => { void cycle(); });

// kick one cycle immediately on boot — so the API has fresh data right away
void cycle();
