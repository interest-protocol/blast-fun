import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { HistoryRow, HistorySkeleton } from "./HistoryRow.tsx";
import { ClaimRowsSkeleton } from "./PresaleRows.tsx";
import { VestingRecord, VestingRecordSkeleton } from "./VestingRecord.tsx";
import { rows, row, now } from "../vesting/example-data.ts";

/** The row classes in order, so a skeleton row and a loaded row can be compared shape for shape. */
function rowShape(html: string, rowClass: string) {
  const start = html.indexOf(`class="${rowClass}"`);
  assert.ok(start >= 0, `a ${rowClass} row renders`);
  const rest = html.slice(start);
  const end = rest.indexOf(`class="${rowClass}"`, 1);
  const one = end > 0 ? rest.slice(0, end) : rest;
  return [...one.matchAll(/class="(what|amount|explorer|title|side|asset|head|total)"/g)].map((match) => match[1]);
}

const trade = {
  id: "1", digest: "9mRqxKcV3eXyBPsGvN4kU7Lq2DtWfAhZoJ8cY5nT1aE", kind: "trade_buy", venue: "Curve", wallet: "0x" + "a".repeat(64), timestamp_ms: "1789448400000",
  coin_type: "0x2::kite::KITE", symbol: "KITE", decimals: 6, coin_atoms: "20000000", quote_type: "0x3::usdc::USDC",
  quote_atoms: "9500000", quote_decimals: 6, quote_symbol: "USDC", refund_atoms: null, usd_value: "9.50",
} as const;

test("History loads as its own rows: the loaded row's grid and parts, a busy status, no loading sentence", () => {
  const skeleton = renderToStaticMarkup(<HistorySkeleton />);
  const loaded = renderToStaticMarkup(<ul><HistoryRow event={trade} nowMs={Number(trade.timestamp_ms) + 3_600_000} /></ul>);
  assert.equal(skeleton.match(/class="row"/g)?.length, 8);
  assert.deepEqual(rowShape(skeleton, "row"), rowShape(loaded, "row"));
  assert.match(skeleton, /^<div aria-busy="true" aria-label="Reading history"[^>]*role="status"/);
  // Nothing to read while it waits: the words are in the status's name, not on screen.
  assert.doesNotMatch(skeleton.replace(/<span class="sr-only">[^<]*<\/span>/, "").replace(/<[^>]*>/g, " "), /Reading|Loading|…/);
});

test("Vesting loads as its Schedules list: the heading and the loaded schedule row's parts", () => {
  const skeleton = renderToStaticMarkup(<VestingRecordSkeleton />);
  const loaded = renderToStaticMarkup(<VestingRecord rows={rows} now={now} wallet={row.beneficiary} receiving hidden />);
  assert.match(skeleton, /<h2>Schedules<\/h2>/);
  assert.deepEqual(rowShape(skeleton, "schedule row"), rowShape(loaded, "schedule row"));
  assert.match(skeleton, /aria-label="Loading vestings"/);
});

test("Presale claims load as claim rows: the row's mark, two lines and a Claim-sized block, in the Claims list's classes", () => {
  const skeleton = renderToStaticMarkup(<ClaimRowsSkeleton classes={{ list: "claimsList", row: "claimsRow" }} />);
  assert.equal(skeleton.match(/class="posRow claimsRow" data-compact="true"/g)?.length, 2);
  assert.match(skeleton, /class="pfList claimsList"/);
  assert.match(skeleton, /class="posTop"><span aria-hidden="true" class="[^"]*markSkeleton"><\/span><span class="t"><b>/);
  assert.match(skeleton, /class="[^"]*claimSkeleton"/);
  assert.doesNotMatch(skeleton, /class="stepper"/, "a phone row has no stepper");
  assert.match(skeleton, /aria-label="Loading your holdings"/);
  // A wide row carries the sale's stepper, as the loaded desktop row does.
  const wide = renderToStaticMarkup(<ClaimRowsSkeleton compact={false} />);
  assert.doesNotMatch(wide, /data-compact/);
  assert.equal(wide.match(/<ol class="stepper">/g)?.length, 2);
});
