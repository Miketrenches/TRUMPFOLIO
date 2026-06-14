/**
 * Step 3 (part A): snapshot $TRUMPFOLIO holders.
 *
 * pump.fun tokens are SPL Token-2022. We enumerate token accounts owned by
 * the Token-2022 program filtered by the mint, sum balances per owner
 * (an owner can have multiple ATAs), drop dust and excluded wallets, then
 * compute each holder's basis-point share of **total mint supply** (same
 * math trading terminals use). Holders below min or above max have their
 * airdrop share clipped; excluded wallets receive nothing. Undistributed
 * xStock stays in the treasury.
 */

import { Connection, PublicKey } from '@solana/web3.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { ENV } from '../config.js';
import { connection, treasury } from '../solana.js';
import { log } from '../logger.js';

/** Addresses that must never receive holder airdrops. */
async function buildExcludeSet(mint: PublicKey): Promise<Set<string>> {
  const out = new Set(ENV.excludeHolders);

  // The treasury wallet often holds $TRUMPFOLIO (dev buy / launch wallet).
  // It sends airdrops — it should never receive its own share back.
  if (ENV.treasuryKey) {
    try {
      out.add(treasury().publicKey.toBase58());
    } catch {
      /* dry-run scripts without a valid key */
    }
  }

  // pump.fun bonding curve + graduated pool hold supply but aren't holders.
  try {
    const res = await fetch(`https://frontend-api-v3.pump.fun/coins-v2/${mint.toBase58()}`);
    if (!res.ok) return out;
    const data = (await res.json()) as {
      bonding_curve?: string;
      pump_swap_pool?: string | null;
    };
    if (data.bonding_curve) out.add(data.bonding_curve);
    if (data.pump_swap_pool) out.add(data.pump_swap_pool);
  } catch {
    // non-fatal — manual EXCLUDE_HOLDERS still applies
  }
  return out;
}

export type Holder = {
  owner:  PublicKey;
  amount: bigint;        // raw token atoms
  bps:    number;        // airdrop share in bps (may be capped at maxHolderBps)
  rawBps: number;        // actual share of total mint supply before cap
};

/**
 * Returns the eligible holders for this cycle, plus the eligible total.
 *
 * `eligibleTotal` is the sum of `amount` across returned holders (for logging).
 * Distribution uses each holder's `bps` vs **total mint supply**, not renormalized.
 */
export async function snapshotHolders(): Promise<{
  holders: Holder[];
  eligibleTotal: bigint;
  mintSupply: bigint;
  totalAccounts: number;
}> {
  const mint = new PublicKey(ENV.trumpfolioMint);

  // Find out which token program the mint lives under (Token-2022 vs classic).
  const mintInfo = await connection.getAccountInfo(mint);
  if (!mintInfo) throw new Error('Token mint not found on-chain');
  const tokenProgram = mintInfo.owner;
  if (!tokenProgram.equals(TOKEN_2022_PROGRAM_ID) && !tokenProgram.equals(TOKEN_PROGRAM_ID)) {
    throw new Error(`Unexpected token program: ${tokenProgram.toBase58()}`);
  }

  log.info({ tokenProgram: tokenProgram.toBase58() }, 'holders · enumerating token accounts');

  const supplyRes = await connection.getTokenSupply(mint, 'confirmed');
  const mintSupply = BigInt(supplyRes.value.amount);
  if (mintSupply === 0n) throw new Error('Mint supply is zero');

  // Fetch every token account for this mint.
  // memcmp offset 0 = the 32-byte mint pubkey of the token account.
  // Do NOT filter by dataSize — pump.fun Token-2022 accounts are 170 bytes (base
  // layout + extensions). A 165-byte filter silently drops every real holder and
  // only returns empty legacy-sized accounts.
  const accounts = await connection.getProgramAccounts(tokenProgram, {
    commitment: 'confirmed',
    filters: [{ memcmp: { offset: 0, bytes: mint.toBase58() } }],
  });

  // Sum balances by owner (one owner can have multiple ATAs).
  const byOwner = new Map<string, bigint>();
  for (const { account } of accounts) {
    const data = account.data;
    // Token Account layout: mint(32), owner(32), amount(u64 LE @ 64)
    const owner = new PublicKey(data.subarray(32, 64)).toBase58();
    const amount = data.readBigUInt64LE(64);
    if (amount === 0n) continue;
    byOwner.set(owner, (byOwner.get(owner) ?? 0n) + amount);
  }

  const exclude = await buildExcludeSet(mint);
  const dust = ENV.dustThreshold;

  const filtered: { owner: PublicKey; amount: bigint }[] = [];
  for (const [ownerStr, amount] of byOwner) {
    if (exclude.has(ownerStr)) continue;
    if (amount < dust) continue;
    filtered.push({ owner: new PublicKey(ownerStr), amount });
  }
  filtered.sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));

  const minBps = ENV.minHolderBps;
  const maxBps = ENV.maxHolderBps;

  // % of TOTAL supply (matches Birdeye / Dexscreener / pump.fun), not renormalized.
  const holders: Holder[] = [];
  let skippedMinShare = 0;
  let cappedMaxShare = 0;
  for (const h of filtered) {
    const rawBps = Number((h.amount * 10_000n) / mintSupply);
    if (rawBps < minBps) {
      skippedMinShare += 1;
      continue;
    }
    const bps = maxBps > 0 && rawBps > maxBps ? maxBps : rawBps;
    if (bps !== rawBps) cappedMaxShare += 1;
    holders.push({ owner: h.owner, amount: h.amount, bps, rawBps });
  }

  const eligibleTotal = holders.reduce((s, h) => s + h.amount, 0n);
  const distributedBps = holders.reduce((s, h) => s + h.bps, 0);

  log.info(
    {
      totalAccounts: accounts.length,
      eligibleHolders: holders.length,
      skippedMinShare,
      cappedMaxShare,
      minHolderBps: minBps,
      maxHolderBps: maxBps,
      mintSupply: mintSupply.toString(),
      eligibleTotal: eligibleTotal.toString(),
      distributedBps,
    },
    'holders · snapshot ready',
  );

  return { holders, eligibleTotal, mintSupply, totalAccounts: accounts.length };
}
