/**
 * In-memory state for the bot. Reset on restart.
 *
 * Each `cycle()` updates this object so the HTTP server can serve fresh
 * numbers to the website. Persistent audit-log lives in the future SQLite.
 */

export type CycleRecord = {
  startedAt:      string;    // ISO
  endedAt:        string;    // ISO
  durationMs:     number;
  claimedLamports: string;   // string because BigInt isn't JSON serialisable
  spendLamports:  string;
  swapsOk:        number;
  swapsFailed:    number;
  holdersCount:   number;
  distributedLegs: number;
  signatures:     string[];
  error?:         string;
};

export const state = {
  startedAt:        new Date().toISOString(),
  treasuryLamports: 0n,
  holders:          0,
  cycles:           0,
  totalClaimedLamports: 0n,
  totalSpendLamports:   0n,
  lastCycleAt:      null as string | null,
  nextCycleAt:      null as string | null,
  history:          [] as CycleRecord[],
};

/** Push a cycle into history, capped so memory stays bounded. */
export function pushCycle(rec: CycleRecord): void {
  state.history.push(rec);
  if (state.history.length > 500) state.history.shift();
  state.cycles += 1;
  state.lastCycleAt = rec.endedAt;
  if (rec.error) return;
  // running totals
  state.totalClaimedLamports += BigInt(rec.claimedLamports);
  state.totalSpendLamports   += BigInt(rec.spendLamports);
}

/** Snapshot the state for JSON serialisation (BigInts → strings). */
export function snapshot() {
  return {
    startedAt:            state.startedAt,
    treasurySol:          Number(state.treasuryLamports) / 1e9,
    treasuryLamports:     state.treasuryLamports.toString(),
    holders:              state.holders,
    cycles:               state.cycles,
    totalClaimedSol:      Number(state.totalClaimedLamports) / 1e9,
    totalSpendSol:        Number(state.totalSpendLamports) / 1e9,
    totalClaimedLamports: state.totalClaimedLamports.toString(),
    totalSpendLamports:   state.totalSpendLamports.toString(),
    lastCycleAt:          state.lastCycleAt,
    nextCycleAt:          state.nextCycleAt,
  };
}
