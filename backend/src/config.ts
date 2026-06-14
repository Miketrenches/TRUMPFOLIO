/**
 * Trumpfolio · runtime configuration
 *
 * The 12 holdings (with substitutions for tokens not yet on xStocks),
 * their Solana mint addresses, and the percentage weight each one gets
 * out of every claimed fee cycle.
 *
 * Source for xStocks mints: Backed Finance authority
 *   S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS
 *
 * Some disclosed names have no Jupiter route (SOL or USDC) on xStocks.
 * We buy the closest liquid sector peer and note it on the site:
 *
 *   - DELL  →  AVGO (Broadcom)        Hardware / Semiconductors
 *   - MU    →  GOOGL (Alphabet)       Large-cap tech (was MRVL)
 *   - XOM   →  SPY (S&P 500 ETF)      No energy xStock routes on Jupiter
 *   - JPM   →  BRK.B (Berkshire)      Financials
 *   - GS    →  HOOD (Robinhood)       Financials / fintech
 *   - V     →  COIN (Coinbase)        Payments / fintech
 *   - MA    →  MSFT (Microsoft)       Large-cap tech
 */

import 'dotenv/config';
import { PublicKey } from '@solana/web3.js';

export type Holding = {
  symbol: string;       // ticker shown on the site
  name: string;         // display name
  xMint: string;        // Solana mint of the xStock SPL/Token-2022 token
  weight: number;       // percentage (e.g. 13.7 means 13.7%)
  enabled: boolean;     // false → skipped, weight redistributed
  note?:  string;       // optional: footnote shown in the website ledger
};

export const HOLDINGS: Holding[] = [
  { symbol: 'NVDA',  name: 'NVIDIA',         xMint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', weight: 13.70, enabled: true  },
  { symbol: 'TSLA',  name: 'Tesla',          xMint: 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', weight: 12.33, enabled: true  },
  { symbol: 'AAPL',  name: 'Apple',          xMint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp', weight: 11.64, enabled: true  },
  { symbol: 'SPY',   name: 'SPDR S&P 500',   xMint: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', weight:  9.59, enabled: true,  note: 'liquid substitute for XOM — XOMx has no Jupiter route' },
  { symbol: 'BRK.B', name: 'Berkshire Hathaway', xMint: 'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x', weight:  8.90, enabled: true,  note: 'liquid substitute for JPM — JPMx has no Jupiter route' },
  { symbol: 'PLTR',  name: 'Palantir',       xMint: 'XsoBhf2ufR8fTyNSjqfU71DYGaE6Z3SUGAidpzriAA4', weight:  8.22, enabled: true  },
  { symbol: 'AVGO',  name: 'Broadcom',       xMint: 'XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo', weight:  7.53, enabled: true,  note: 'sector substitute for DELL until DELLx lists' },
  { symbol: 'INTC',  name: 'Intel',          xMint: 'XshPgPdXFRWB8tP1j82rebb2Q9rPgGX37RuqzohmArM', weight:  6.85, enabled: true  },
  { symbol: 'HOOD',  name: 'Robinhood',      xMint: 'XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg', weight:  6.85, enabled: true,  note: 'liquid substitute for GS — GSx has no Jupiter route' },
  { symbol: 'GOOGL', name: 'Alphabet',       xMint: 'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN', weight:  5.48, enabled: true,  note: 'sector substitute for MU — MRVLx has no Jupiter route' },
  { symbol: 'COIN',  name: 'Coinbase',       xMint: 'Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu', weight:  4.79, enabled: true,  note: 'liquid substitute for V — Vx has no Jupiter route' },
  { symbol: 'MSFT',  name: 'Microsoft',      xMint: 'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX', weight:  4.11, enabled: true,  note: 'liquid substitute for MA — MAx has no Jupiter route' },
];

/**
 * Renormalise weights so the *enabled* holdings sum to 100%.
 * If DELL and MU come back online later, just flip `enabled` to true.
 */
export function normaliseWeights(): Array<Holding & { bps: number }> {
  const enabled = HOLDINGS.filter(h => h.enabled);
  const totalRaw = enabled.reduce((s, h) => s + h.weight, 0);
  return enabled.map(h => ({
    ...h,
    bps: Math.round((h.weight / totalRaw) * 10_000),
  }));
}

/** Minimum holder share to receive xStock airdrops. 30 bps = 0.30%. */
export const MIN_HOLDER_BPS = 30;

/** Maximum airdrop share per holder. 600 bps = 6.00%; excess stays in treasury. 0 = no cap. */
export const MAX_HOLDER_BPS = 600;

/** SOL the treasury always keeps for gas — never spent on swaps or airdrops. */
export const TREASURY_RESERVE_LAMPORTS = 1_000_000_000n; // 1 SOL (hard-coded)

/**
 * Strongly-typed view of the .env values, with defaults.
 */
function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}
function num(name: string, fallback: number): number {
  const v = process.env[name];
  return v ? Number(v) : fallback;
}

export const ENV = {
  rpc:               process.env.SOLANA_RPC_URL    ?? 'https://api.mainnet-beta.solana.com',
  ws:                process.env.SOLANA_WS_URL,
  treasuryKey:       process.env.TREASURY_PRIVATE_KEY ?? '',
  trumpfolioMint:    process.env.TRUMPFOLIO_MINT ?? '',
  jupiter: {
    base:            process.env.JUPITER_BASE  ?? 'https://api.jup.ag',
    apiKey:          process.env.JUPITER_API_KEY,
    slippageBps:     num('SLIPPAGE_BPS', 100),
    priorityTier:    process.env.PRIORITY_TIER ?? 'high',
  },
  pump: {
    base:            process.env.PUMP_API_BASE ?? 'https://fun-block.pump.fun',
  },
  reserveLamports:   TREASURY_RESERVE_LAMPORTS,
  minHolderBps:      num('MIN_HOLDER_BPS', MIN_HOLDER_BPS),
  maxHolderBps:      num('MAX_HOLDER_BPS', MAX_HOLDER_BPS),
  minCycleSol:       BigInt(process.env.MIN_CYCLE_SOL    ?? '10000000'),
  dustThreshold:     BigInt(process.env.DUST_THRESHOLD   ?? '1000000'),
  excludeHolders:    (process.env.EXCLUDE_HOLDERS ?? '').split(',').map(s => s.trim()).filter(Boolean),
  dryRun:            process.env.DRY_RUN    === '1' || process.env.DRY_RUN    === 'true',
  claimOnly:         process.env.CLAIM_ONLY === '1' || process.env.CLAIM_ONLY === 'true',
} as const;

/** Native SOL mint constant (wrapped) used by Jupiter. */
export const NATIVE_SOL_MINT = new PublicKey(
  'So11111111111111111111111111111111111111112',
);

/** USDC on Solana — Jupiter routes many xStocks only from USDC (xStocks xChange). */
export const USDC_MINT = new PublicKey(
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
);

/** Throws if the env is not minimally configured to run a real cycle. */
export function assertEnvForLive(): void {
  if (!ENV.treasuryKey)    throw new Error('TREASURY_PRIVATE_KEY is required');
  if (!ENV.trumpfolioMint) throw new Error('TRUMPFOLIO_MINT is required');
  try { new PublicKey(ENV.trumpfolioMint); } catch {
    throw new Error('TRUMPFOLIO_MINT is not a valid Solana address');
  }
}
