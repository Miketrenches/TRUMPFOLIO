/**
 * Step 1: claim creator fees on the Trumpfolio pump.fun token.
 *
 * We use pump.fun's hosted API:
 *   POST https://fun-block.pump.fun/agents/collect-fees
 * which auto-detects whether the coin has a sharing config and builds the
 * correct transaction either way (collect for single-creator, distribute
 * for sharing-config).
 *
 * Reference:
 *   https://github.com/pump-fun/pump-fun-skills/blob/main/coin-fees/SKILL.md
 */

import { VersionedTransaction } from '@solana/web3.js';
import { ENV } from '../config.js';
import { connection, treasury } from '../solana.js';
import { log } from '../logger.js';

type CollectFeesResponse = {
  transaction: string;          // base64 VersionedTransaction
  creator: string;
  isGraduated: boolean;
  usesSharingConfig: boolean;
};

/**
 * Build, sign and send the claim transaction.
 * Returns the lamports of SOL gained by the treasury (positive number).
 */
export async function claimCreatorFees(): Promise<bigint> {
  const wallet = treasury();
  const before = BigInt(await connection.getBalance(wallet.publicKey, 'confirmed'));

  log.info({ before: before.toString() }, 'pump.fun · claiming creator fees');

  const res = await fetch(`${ENV.pump.base}/agents/collect-fees`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      mint:                   ENV.trumpfolioMint,
      user:                   wallet.publicKey.toBase58(),
      frontRunningProtection: false,
      tipAmount:              0,
      encoding:               'base64',
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`pump.fun collect-fees ${res.status}: ${text}`);
  }

  const body = (await res.json()) as CollectFeesResponse;
  log.info(
    { graduated: body.isGraduated, sharing: body.usesSharingConfig },
    'pump.fun · transaction received',
  );

  if (ENV.dryRun) {
    log.warn('DRY_RUN=1 → not signing or sending the claim transaction');
    return 0n;
  }

  const tx = VersionedTransaction.deserialize(Buffer.from(body.transaction, 'base64'));
  tx.sign([wallet]);

  const signature = await connection.sendRawTransaction(tx.serialize(), {
    skipPreflight:      false,
    preflightCommitment:'confirmed',
  });
  const latest = await connection.getLatestBlockhash('confirmed');
  await connection.confirmTransaction({ signature, ...latest }, 'confirmed');

  const after = BigInt(await connection.getBalance(wallet.publicKey, 'confirmed'));
  const claimed = after > before ? after - before : 0n;

  log.info({ signature, claimedLamports: claimed.toString() }, 'pump.fun · fees claimed');
  return claimed;
}
