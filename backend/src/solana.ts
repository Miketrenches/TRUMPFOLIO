import { Connection, Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { ENV } from './config.js';

/** Singleton RPC connection. */
export const connection = new Connection(ENV.rpc, {
  commitment: 'confirmed',
  wsEndpoint: ENV.ws,
});

/**
 * Treasury wallet. Loaded lazily so dry-run / inspection scripts can run
 * without a private key present.
 */
let _treasury: Keypair | null = null;
export function treasury(): Keypair {
  if (_treasury) return _treasury;
  if (!ENV.treasuryKey) {
    throw new Error('TREASURY_PRIVATE_KEY not set');
  }
  const decoded = bs58.decode(ENV.treasuryKey);
  if (decoded.length !== 64) {
    throw new Error(
      `TREASURY_PRIVATE_KEY must be a 64-byte base58 secret key (got ${decoded.length})`,
    );
  }
  _treasury = Keypair.fromSecretKey(decoded);
  return _treasury;
}
