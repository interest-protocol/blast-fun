import assert from "node:assert/strict";
import test from "node:test";

import type { ApiHistoryRow } from "./api.ts";
import { MARKETS } from "./contracts.ts";
import { parchmentTrades } from "./trades.ts";

const WAD = 10n ** 18n;
const { objectId: marketId, symbol } = MARKETS[0]!;
const AT = 1_798_400_000_000;
let id = 0n;
const row = (kind: ApiHistoryRow["kind"], payload: object, more: object = {}) => {
  id += 1n;
  return { id, kind, txDigest: `tx-${id}`, timestampMs: AT + Number(id), payload, ...more } as unknown as ApiHistoryRow;
};
/** $20 at 50x, long from 100 dollars. */
const opened = (positionId: bigint, more: object = {}) =>
  row("open", { positionId, marketId, isLong: true, entryWad: 100n * WAD, margin: 20_000_000n, notional: 1_000_000_000n, winFeeBps: 300n, closeFeePpm: 40n, ...more });
const closed = (positionId: bigint, exit: bigint, more: object = {}) => ({ positionId, fee: 0n, net: 0n, queued: false, builderAmount: 0n, exitWad: exit * WAD / 100n, exitKind: "close", ...more });
const seen = (...rows: ApiHistoryRow[]) => parchmentTrades(rows.toReversed()).map(({ trade }) => trade);

test("a win is what the venue paid after its fees, also the part that still waits", () => {
  const [trade] = seen(row("deposit", {}), opened(7n), row("close", closed(7n, 10_100n, { net: 9_660_000n, fee: 300_000n, queued: true })));
  assert.deepEqual(
    [trade!.symbol, trade!.direction, trade!.size, trade!.size_usd, trade!.average_price_usd, trade!.profit_usd, trade!.fees_usd, trade!.waiting_payout_usd, trade!.ended_by],
    [symbol, "long", "10", "1000.00", "101", "9.66", "0.34", "9.66", "person"],
  );
  assert.ok(trade!.opened_at_ms! < trade!.closed_at_ms);
});

test("a loss follows from the price, and a win that its fee ate up is never shown as a win", () => {
  const [loss] = seen(opened(7n), row("close", closed(7n, 9_900n)));
  assert.deepEqual([loss!.profit_usd, loss!.fees_usd], ["-10.04", "0.04"]);
  const [nothing] = seen(opened(7n), row("close", closed(7n, 10_050n)));
  assert.equal(nothing!.profit_usd, "0.00");
  const [short] = seen(opened(7n, { isLong: false }), row("close", closed(7n, 10_100n)));
  assert.deepEqual([short!.direction, short!.profit_usd], ["short", "-10.04"]);
});

test("a part counts for itself, and what closes later is only the rest", () => {
  const part = row("partial_close", { ...closed(7n, 9_900n), notionalClosed: 500_000_000n, marginClosed: 10_000_000n, returned: 4_980_000n, fees: 20_000n });
  const trades = seen(opened(7n), part, row("liquidate", { positionId: 7n, exitWad: 98n * WAD }));
  assert.deepEqual(trades.map(({ ended_by, size_usd, profit_usd }) => [ended_by, size_usd, profit_usd]), [["liquidated", "500.00", "-10.00"], ["person", "500.00", "-5.02"]]);
});

test("who ended it, and nothing about a position whose opening is not there", () => {
  const ends = seen(
    opened(1n), row("close", closed(1n, 9_900n, { exitKind: "session" })),
    opened(2n), row("close", closed(2n, 10_900n, { net: 1n }), { payoutCap: { keeper: true } }),
    opened(3n), row("close", closed(3n, 9_900n), { triggerKind: "stop_loss", triggerPriceWad: 9_910n * WAD / 100n, triggerFiredAtMs: AT }),
    opened(4n), row("close", closed(4n, 9_900n), { triggerKind: "something_new" }),
    row("close", closed(5n, 9_900n)),
  );
  assert.deepEqual(ends.map(({ ended_by }) => ended_by), [null, "stop_loss", "max_payout", "session_end"]);
  assert.deepEqual([ends[1]!.stop?.asked_usd, ends[1]!.stop?.average_price_usd], ["99.1", "99"]);
});
