/**
 * Step 3 (part B): distribute the freshly-purchased xStocks to holders,
 * pro-rata by their share of total $TRUMPFOLIO mint supply (same % as trading terminals).
 *
 * For each of the (up to) 12 holdings:
 *   1. Read the treasury's current balance of that xStock.
 *   2. Compute holder allotment = holderShare * basketShare * treasuryBal.
 *   3. Batch SPL/Token-2022 transfers (≈ 12 transfers per v0 transaction).
 *   4. Send + confirm; record each signature.
 *
 * Notes:
 *  - xStocks are issued as Token-2022 on Solana. Always resolve the token
 *    program by reading the mint's account owner — don't assume.
 *  - We create the recipient ATA if it doesn't exist (rent paid by treasury).
 *  - We round down per-holder amounts; tiny remainders stay in the treasury
 *    and roll into the next cycle.
 */

import {
  ComputeBudgetProgram,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
} from '@solana/spl-token';
import pLimit from 'p-limit';
import { ENV } from '../config.js';
import { connection, treasury } from '../solana.js';
import { log } from '../logger.js';
import type { Holder } from '../holders/snapshot.js';

export type LegDistribution = {
  symbol:     string;
  xMint:      string;
  decimals:   number;
  treasuryBalance: bigint;
  perHolder:  Array<{ owner: PublicKey; amount: bigint }>;
  signatures: string[];
  ok:         boolean;
  error?:     string;
};

/** Max transfers we'll pack into one v0 transaction (kept conservative). */
const TRANSFERS_PER_TX = 8;

/**
 * Distribute one leg (one xStock) to all eligible holders.
 */
export async function distributeLeg(
  symbol:  string,
  xMint:   string,
  holders: Holder[],
): Promise<LegDistribution> {
  const wallet = treasury();
  const mint = new PublicKey(xMint);

  // 1) resolve the token program by reading the mint account
  const mintInfo = await connection.getAccountInfo(mint);
  if (!mintInfo) throw new Error(`xStock mint not found: ${xMint}`);
  const tokenProgram = mintInfo.owner;
  if (!tokenProgram.equals(TOKEN_PROGRAM_ID) && !tokenProgram.equals(TOKEN_2022_PROGRAM_ID)) {
    throw new Error(`xStock mint ${symbol} has unknown token program ${tokenProgram.toBase58()}`);
  }

  // decimals live at offset 44 in both layouts
  const decimals = mintInfo.data[44];
  if (decimals === undefined) throw new Error('cannot read decimals from mint account');

  // 2) read treasury balance of this xStock
  const treasuryAta = getAssociatedTokenAddressSync(
    mint, wallet.publicKey, false, tokenProgram,
  );
  const balRes = await connection.getTokenAccountBalance(treasuryAta).catch(() => null);
  const treasuryBalance = BigInt(balRes?.value.amount ?? '0');
  if (treasuryBalance === 0n) {
    log.warn({ symbol }, 'distribute · no balance to distribute, skipping leg');
    return {
      symbol, xMint, decimals, treasuryBalance,
      perHolder: [], signatures: [], ok: true,
    };
  }

  // 3) compute per-holder amounts (raw atoms), round down, keep remainder
  const perHolder = holders.map(h => ({
    owner:  h.owner,
    amount: (treasuryBalance * BigInt(h.bps)) / 10_000n,
  })).filter(p => p.amount > 0n);

  log.info(
    { symbol, recipients: perHolder.length, balance: treasuryBalance.toString(), decimals },
    'distribute · leg start',
  );

  if (ENV.dryRun) {
    log.warn({ symbol }, 'DRY_RUN=1 → skipping send');
    return { symbol, xMint, decimals, treasuryBalance, perHolder, signatures: [], ok: true };
  }

  // 4) batch transfers into versioned transactions, limited concurrency
  const signatures: string[] = [];
  const batches: Array<typeof perHolder> = [];
  for (let i = 0; i < perHolder.length; i += TRANSFERS_PER_TX) {
    batches.push(perHolder.slice(i, i + TRANSFERS_PER_TX));
  }

  const limit = pLimit(3);
  await Promise.all(
    batches.map(batch => limit(async () => {
      const sig = await sendBatch(symbol, mint, tokenProgram, decimals, batch);
      signatures.push(sig);
    })),
  );

  log.info({ symbol, txs: signatures.length }, 'distribute · leg complete');
  return { symbol, xMint, decimals, treasuryBalance, perHolder, signatures, ok: true };
}

async function sendBatch(
  symbol:       string,
  mint:         PublicKey,
  tokenProgram: PublicKey,
  decimals:     number,
  batch:        Array<{ owner: PublicKey; amount: bigint }>,
): Promise<string> {
  const wallet = treasury();
  const treasuryAta = getAssociatedTokenAddressSync(mint, wallet.publicKey, false, tokenProgram);

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }),
  ];

  for (const { owner, amount } of batch) {
    const recipientAta = getAssociatedTokenAddressSync(mint, owner, true, tokenProgram);
    ixs.push(
      createAssociatedTokenAccountIdempotentInstruction(
        wallet.publicKey, recipientAta, owner, mint, tokenProgram,
      ),
      createTransferCheckedInstruction(
        treasuryAta, mint, recipientAta, wallet.publicKey,
        amount, decimals, [], tokenProgram,
      ),
    );
  }

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  const message = new TransactionMessage({
    payerKey:        wallet.publicKey,
    recentBlockhash: blockhash,
    instructions:    ixs,
  }).compileToV0Message();

  const tx = new VersionedTransaction(message);
  tx.sign([wallet]);

  const signature = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight:       false,
    preflightCommitment: 'confirmed',
    maxRetries:          3,
  });
  await connection.confirmTransaction(
    { signature, blockhash, lastValidBlockHeight },
    'confirmed',
  );
  log.debug({ symbol, signature, n: batch.length }, 'distribute · batch landed');
  return signature;
}
