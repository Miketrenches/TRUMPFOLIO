/**
 * Quick sanity check that the wallet env is loaded and the public key is sane.
 *
 *   npm run check:wallet
 */

import { connection, treasury } from '../solana.js';
import { ENV } from '../config.js';
import { log } from '../logger.js';

const wallet = treasury();
const balance = await connection.getBalance(wallet.publicKey, 'confirmed');

log.info(
  {
    pubkey:     wallet.publicKey.toBase58(),
    balanceSol: balance / 1_000_000_000,
    balanceLamports: balance,
    rpc:        ENV.rpc,
    mint:       ENV.trumpfolioMint || '(not set)',
    dryRun:     ENV.dryRun,
  },
  'wallet · ok',
);
