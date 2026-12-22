import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { HistoryHeader, HistoryRow, HistorySkeleton } from "./HistoryRow.tsx";
import { presale } from "./example-presale.ts";
import { RecordGroup } from "./RecordGroup.tsx";
import { CallsList, ClaimRowsSkeleton } from "./PresaleRows.tsx";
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

test("History shares local day boundaries across visits and paged transactions", () => {
  const now = new Date(2026, 9, 20, 12).getTime();
  const yesterday = new Date(2026, 9, 19, 23).getTime();
  const earlier = new Date(2026, 9, 18, 19).getTime();
  const labels = { coins: /Market cap.*Since visit/, wallets: /Type/, likes: /Coin/, transactions: /Amount.*Value/ };
  for (const tab of ["coins", "wallets", "likes", "transactions"] as const) {
    const header = (at: number, previous?: number) => renderToStaticMarkup(<HistoryHeader tab={tab} at={at} previous={previous} now={now} />);
    assert.match(header(now), /<h2[^>]*>Today<\/h2>/);
    assert.equal(header(now - 60_000, now), "");
    assert.match(header(yesterday, now), /Yesterday/);
    assert.match(header(earlier, yesterday), /Earlier/);
    assert.equal(header(earlier - 86_400_000, earlier), "");
    assert.match(header(now), labels[tab]);
  }
});

test("Transactions keep token amounts, USD, and missing values in their columns", () => {
  const now = Number(trade.timestamp_ms) + 19 * 3_600_000;
  const row = renderToStaticMarkup(<HistoryRow nowMs={now} event={trade} />);
  assert.match(row, />19h<.*>Bought<.*class="amount">20<.*>\$9.50</);
  assert.match(row, /View transaction on/);
  const transfer = renderToStaticMarkup(<HistoryRow nowMs={now} previous={trade.timestamp_ms}
    event={{ ...trade, kind: "transfer_in", counterparty: trade.wallet }} />);
  assert.doesNotMatch(transfer, /<h2>|\$9.50/);
  assert.match(transfer, /Received.*from .*class="amount">20<.*>—</);
  const claim = renderToStaticMarkup(<HistoryRow nowMs={now}
    event={{ ...trade, kind: "presale_claim", refund_atoms: "4000000" }} />);
  assert.match(claim, /Claim.*class="amount">20<small>Refund 4\sUSDC/);
});

test("Presale commitments show the paid asset when no tokens or dollar quote are available", () => {
  const commit = { ...trade, kind: "presale_commit", coin_atoms: "0", usd_value: null } as const;
  const nowMs = Number(trade.timestamp_ms);
  const known = renderToStaticMarkup(<HistoryRow nowMs={nowMs} event={commit} />);
  assert.match(known, /Commit.*class="amount">9.5\sUSDC<.*>—</);
  const unknown = renderToStaticMarkup(<HistoryRow nowMs={nowMs} event={{ ...commit, quote_type: null, quote_symbol: null }} />);
  assert.doesNotMatch(unknown, /undefined|null/);
  assert.match(unknown, /9.5\squote/);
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

test("Record distinguishes the same sale in current backings and public activity for Back", () => {
  const call = {
    presale, committed_usd: "12.00", committed_atoms: "12000000", entry_price_usd: null, price_usd: null, multiple: null,
    value_usd: null, pnl_usd: null, last_commit_ms: 1789458400000, why: null, series: null,
  };
  const html = renderToStaticMarkup(<>
    <RecordGroup title="In right now" detail="Backed" rows={[{ presale, sub: "62% filled", right: { top: "$12", tone: null }, status: null }]} />
    <CallsList calls={{ status: "ready", value: { calls: [call] } }} hidden={false} />
  </>);
  assert.equal(html.split('data-list-row="' + presale.presale_id + '"').length, 3);
  assert.equal(new Set([...html.matchAll(/data-list-lane="([^"]+)"/g)].map(match => match[1])).size, 2);
  assert.doesNotMatch(html, /Presales backed|Backed now trading/);
});
