import type { Pool } from "pg";

import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import type { BoundedRead } from "@blast/server/modules/social/home/coins.ts";

/**
 * A `BoundedRead` on `pool`: the read runs in its own short social transaction under `SET LOCAL statement_timeout`,
 * and one still waiting for a connection or its BEGIN after `startWithinMs` never starts. Once it runs, only the
 * database's statement timeout ends it, so its connection returns to the pool instead of being destroyed.
 */
export function boundedTransactionRead(pool: () => Pool, label: string): BoundedRead {
  return async (statementTimeoutMs, read, startWithinMs) => {
    const gate = new AbortController();
    let started = false;
    const lapse = () => { if (!started) gate.abort(new Error(`${label}: not started within ${startWithinMs} ms`)); };
    const timer = startWithinMs === undefined ? undefined : setTimeout(lapse, Math.max(0, startWithinMs)).unref();
    if (startWithinMs !== undefined && startWithinMs <= 0) lapse();
    try {
      return await withTransaction(pool(), (tx) => {
        started = true;
        return read(tx.forModule("social"));
      }, { label, timeouts: { statementTimeoutMs }, signal: gate.signal });
    } finally {
      clearTimeout(timer);
    }
  };
}
