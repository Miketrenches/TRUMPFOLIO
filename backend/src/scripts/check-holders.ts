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
  const row: Record<string, string> = {
    owner:  h.owner.toBase58(),
    amount: h.amount.toString(),
    pct:    (h.bps / 100).toFixed(2) + '%',
  };
  if (h.rawBps !== h.bps) {
    row.rawPct = (h.rawBps / 100).toFixed(2) + '%';
  }
  log.info(row);
}
