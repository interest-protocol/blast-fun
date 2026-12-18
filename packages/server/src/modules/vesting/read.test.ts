import assert from "node:assert/strict";
import test from "node:test";
import { ObjectError } from "@mysten/sui/client";
import type { QueryResult, QueryResultRow } from "pg";
import type { VestingState } from "@interest-protocol/blast-util-sdk/vesting";
import { VestingReadError } from "@blast/core/modules/vesting/errors.ts";
import { createVestingReads } from "./read.ts";

const id = "0x" + "a".repeat(64);

function fixture(
  options: { indexed?: boolean; covered?: boolean; error?: Error; events?: unknown[] } = {},
) {
  const queries: { text: string; values: readonly unknown[] }[] = [];
  let calls = 0;
  const reads = createVestingReads({
    database: () => ({
      async read<Row extends QueryResultRow>(
        text: string,
        values: readonly unknown[] = [],
      ) {
        queries.push({ text, values });
        let rows: unknown[];
        if (text.includes("AS ready"))
          rows = [{ ready: options.covered ?? true }];
        else if (text.includes("utility_vesting_events"))
          rows = options.events ?? [{ event_id: "2:0:0" }];
        else
          rows = options.indexed
            ? [{ schedule_id: id, applied_checkpoint: "2", indexed: true }]
            : [];
        return {
          rows,
          rowCount: rows.length,
          command: "SELECT",
          oid: 0,
          fields: [],
        } as QueryResult<Row>;
      },
    }),
    client: {
      async getVesting() {
        calls++;
        if (options.error) throw options.error;
        return {
          kind: "linear",
          coinType: "0x2::sui::SUI",
          beneficiary: id,
          totalAmount: 100n,
          released: 0n,
          refundRecipient: null,
          schedule: { startMs: 0n, cliffMs: 0n, periodMs: 1n, periods: 100n },
        } as VestingState;
      },
    },
    metadata: async () => {
      throw new Error("Synthetic optional metadata failure");
    },
    now: () => 123,
  });
  return { reads, queries, calls: () => calls };
}

test("indexed vesting reads retain coverage and the exact committed event cut without provider access", async () => {
  const { reads, queries, calls } = fixture({ indexed: true });
  const detail = await reads.readVesting(id);
  assert.equal(detail.schedule.schedule_id, id);
  assert.equal(detail.now_ms, 123);
  assert.deepEqual(detail.events, [{ event_id: "2:0:0" }]);
  assert.equal(calls(), 0);
  assert.match(queries[0]!.text, /fault_checkpoint IS NULL/);
  assert.match(queries[0]!.text, /c.checkpoint >= s.applied_checkpoint/);
  assert.match(queries[2]!.text, /checkpoint <= \$2/);
  assert.deepEqual(queries[2]!.values, [id, "2"]);
});

test("public chain fallback preserves atom strings and optional metadata failure", async () => {
  const { reads, calls } = fixture();
  const detail = await reads.readVesting(id);
  assert.equal(calls(), 1);
  assert.equal(detail.schedule.indexed, false);
  assert.equal(detail.schedule.total, "100");
  assert.equal(detail.schedule.coin_symbol, null);
  assert.deepEqual(detail.events, []);
});

test("missing indexed coverage never converts an unobserved object into a permanent 404", async () => {
  for (const covered of [false, true]) {
    const { reads } = fixture({
      covered,
      error: new ObjectError("missing", "Synthetic missing", {
        reason: "notFound",
      }),
    });
    await assert.rejects(
      reads.readVesting(id),
      (error) =>
        error instanceof VestingReadError &&
        error.reason === (covered ? "not_found" : "unavailable"),
    );
  }
  const { reads, calls, queries } = fixture();
  await assert.rejects(
    reads.readVesting("invalid"),
    (error) =>
      error instanceof VestingReadError && error.reason === "not_found",
  );
  assert.equal(calls(), 0);
  assert.equal(queries.length, 0);
});

test("unsupported chain object remains a typed failure", async () => {
  const { reads } = fixture({
    error: new TypeError("Synthetic unsupported object"),
  });
  await assert.rejects(
    reads.readVesting(id),
    (error) =>
      error instanceof VestingReadError && error.reason === "unsupported",
  );
});

test("developer attribution is optional and keeps the same covered wallet scope", async () => {
  const { reads, queries } = fixture({ indexed: true });
  await reads.walletVestings(id);
  await reads.walletVestings(id, { includeDeveloper: true });
  assert.doesNotMatch(queries[1]!.text, /chain_read_v1.coins/);
  const query = queries[3]!;
  assert.match(query.text, /LEFT JOIN chain_read_v1.coins coin ON coin.coin_type=s.coin_type/);
  assert.match(query.text, /tx.digest=pq.launch_digest AND tx.success/);
  assert.match(query.text, /THEN launch.sender/);
  assert.match(query.text, /published_launch_id IS NULL/);
  assert.match(query.text, /coalesce\(sale.creator,coin.launcher\)/);
  assert.match(query.text, /s.beneficiary=\$1 OR s.creator=\$1/);
  assert.match(query.text, /c.checkpoint >= s.applied_checkpoint/);
  assert.deepEqual(query.values, [id]);
});

test("wallet history pages each covered schedule through its own event index", async () => {
  const events = Array.from({ length: 26 }, (_, index) => ({ event_id: `9:${26 - index}:0` }));
  const { reads, queries } = fixture({ events });
  const first = await reads.walletVestingHistory(id, null);
  assert.equal(first.events.length, 25);
  assert.equal(first.next, "9:2:0");
  const query = queries[1]!;
  assert.match(query.text, /CROSS JOIN LATERAL/);
  assert.match(query.text, /ORDER BY s.created_checkpoint DESC,s.schedule_id LIMIT 200\) s/);
  assert.match(query.text, /e.schedule_id=s.schedule_id AND e.checkpoint <= s.applied_checkpoint/);
  assert.match(query.text, /s.beneficiary=\$1 OR s.creator=\$1/);
  assert.match(query.text, /c.checkpoint >= s.applied_checkpoint/);
  assert.doesNotMatch(query.text, /\$2/);
  assert.deepEqual(query.values, [id]);

  const after = fixture({ events: events.slice(0, 3) });
  const second = await after.reads.walletVestingHistory(id, ["9", "2", "0"]);
  assert.equal(second.next, null);
  assert.match(after.queries[1]!.text, /\(e.checkpoint,e.tx_slot,e.event_slot\) < \(\$2::bigint,\$3::bigint,\$4::bigint\)/);
  assert.deepEqual(after.queries[1]!.values, [id, "9", "2", "0"]);
});

test("wallet history refuses to answer from a faulted index", async () => {
  const { reads, queries } = fixture({ covered: false });
  await assert.rejects(
    reads.walletVestingHistory(id, null),
    (error) => error instanceof VestingReadError && error.reason === "index_unavailable",
  );
  assert.equal(queries.length, 1);
});
