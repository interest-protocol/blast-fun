import type { Pool } from "pg";

import { withTransaction } from "@blast/core/modules/database/transaction.ts";
import type { BoundedRead } from "@blast/server/modules/social/home/coins.ts";
import { BudgetLapsed } from "@blast/server/modules/social/optional-source.ts";

/**
 * A `BoundedRead` on `pool`: the read runs in its own short social transaction under `SET LOCAL statement_timeout`.
 * When `startBy` aborts first, a read still waiting for a connection stops waiting, and one whose BEGIN is under way
 * never runs: its transaction rolls back and the connection goes back to the pool. A running read is never cut:
 * only the database's statement timeout ends it, so its connection is pooled, not destroyed.
 */
export function boundedTransactionRead(pool: () => Pool, label: string): BoundedRead {
  return async (statementTimeoutMs, read, startBy) => {
    const lapsed = () => new BudgetLapsed(`${label}: its budget lapsed before it started`, { cause: startBy?.reason });
    try {
      return await withTransaction(pool(), (tx) => {
        if (startBy?.aborted) throw lapsed();
        return read(tx.forModule("social"));
      }, { label, timeouts: { statementTimeoutMs }, acquireSignal: startBy });
    } catch (error) {
      throw startBy?.aborted && error === startBy.reason ? lapsed() : error;
    }
  };
}
