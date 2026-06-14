/**
 * Snapshot current $TRUMPFOLIO holders and print the top 25 + summary.
 * Does NOT send anything.
 *
 *   npm run check:holders
 */

import { snapshotHolders } from '../holders/snapshot.js';
import { log } from '../logger.js';

const { holders, eligibleTotal, totalAccounts } = await snapshotHolders();

log.info({ totalAccounts, eligibleHolders: holders.length, eligibleTotal: eligibleTotal.toString() }, 'snapshot');
for (const h of holders.slice(0, 25)) {
  log.info({
    owner:  h.owner.toBase58(),
    amount: h.amount.toString(),
    pct:    (h.bps / 100).toFixed(2) + '%',
  });
}
