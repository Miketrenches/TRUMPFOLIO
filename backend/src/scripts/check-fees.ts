/**
 * Inspect the pump.fun fee state of the configured token without claiming.
 * Hits the frontend-api-v3 /coins-v2/{mint} endpoint to confirm graduation
 * state and creator info.
 *
 *   npm run check:fees
 */

import { ENV } from '../config.js';
import { log } from '../logger.js';

if (!ENV.trumpfolioMint) {
  log.error('TRUMPFOLIO_MINT not set in .env');
  process.exit(1);
}

type CoinV2 = {
  name?: string;
  symbol?: string;
  creator?: string;
  complete?: boolean;
  program?: string;
  usd_market_cap?: number;
  bonding_curve?: string;
  pump_swap_pool?: string | null;
};

const res = await fetch(`https://frontend-api-v3.pump.fun/coins-v2/${ENV.trumpfolioMint}`);
if (!res.ok) {
  log.error({ status: res.status }, 'pump.fun · coin lookup failed');
  process.exit(1);
}
const data = (await res.json()) as CoinV2;

log.info(
  {
    name:      data.name,
    symbol:    data.symbol,
    creator:   data.creator,
    complete:  data.complete,
    program:   data.program,
    mc_usd:    data.usd_market_cap,
    bondingCurve: data.bonding_curve,
    pumpSwapPool: data.pump_swap_pool,
  },
  'pump.fun · coin state',
);
