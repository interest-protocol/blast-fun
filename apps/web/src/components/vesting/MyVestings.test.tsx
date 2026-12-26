import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import { now, row } from "#web/components/blast-ui/blocks/vesting/example-data.ts";

import { CreatedRow, EventRow, ReceivingRow } from "./MyVestings.tsx";

const id = (digit: string) => "0x" + digit.repeat(64);
const me = id("1");
const nowMs = 1789448400000;
const claim: VestingHistoryEvent = {
  event_id: "9:1:0", kind: "claimed", timestamp_ms: String(nowMs - 3_600_000), digest: "9mRqxKcV3eXyBPsGvN4kU7Lq2DtWfAhZoJ8cY5nT1aE",
  schedule_id: id("a"), presale_id: null, coin_type: id("c") + "::pilot::PILOT", coin_symbol: "PILOT",
  coin_decimals: 9, coin_icon_url: null, beneficiary: me, creator: id("2"), refund_recipient: id("2"),
  total: "10000000000000", amount: "1250000000000", refunded: null, released: "3000000000000",
};
const other: VestingHistoryEvent = { ...claim, event_id: "8:1:0", beneficiary: id("3"), creator: me };
const event = (of: VestingHistoryEvent, name?: string, hidden = false) => renderToStaticMarkup(<EventRow hidden={hidden} name={name} nowMs={nowMs} row={of} wallet={me} />);
/** The row's parts in order: two rows with the same parts line up. */
const parts = (html: string) => [...html.matchAll(/class="(main|name|sub|figure|value|note|action)"/g)].map(match => match[1]);

test("a vesting row pays its own wallet: Claim stands beside it only while something is due", () => {
  const mine = renderToStaticMarkup(<ReceivingRow hidden={false} now={now} row={row} wallet={row.beneficiary} />);
  assert.match(mine, /aria-label="Claim NOVA from schedule [^"]+"[^>]*>Claim</);
  assert.match(mine, /title="100,000 NOVA">100K</);
  const theirs = renderToStaticMarkup(<ReceivingRow hidden={false} now={now} row={row} wallet={id("9")} />);
  assert.doesNotMatch(theirs, />Claim</);
});

test("a created vesting says whom it pays: You, their name, or their short address", () => {
  const to = (wallet: string, name?: string) => renderToStaticMarkup(<CreatedRow hidden={false} name={name} now={now} row={row} wallet={wallet} />);
  assert.match(to(row.beneficiary), />to You</);
  assert.match(to(me, "@lunar_fox_9487"), />to @lunar_fox_9487</);
  assert.match(to(me), />to 0x44…444</);
});

test("a vesting event reads short with the exact amount on hover, opens its schedule and links its transaction apart", () => {
  const html = event(claim);
  assert.match(html, /title="1,250 PILOT">1\.2K</);
  assert.match(html, /href="\/vesting\/0xa+"/);
  assert.match(html, /<a [^>]*target="_blank"/);
  assert.match(event(other, "@lunar_fox_9487"), /@lunar_fox_9487/);
  assert.deepEqual(parts(event(other)).filter(part => part !== "note"), parts(html).filter(part => part !== "note"));
});

test("hidden amounts mask every figure and leave no exact amount behind", () => {
  for (const html of [event(claim, undefined, true), renderToStaticMarkup(<ReceivingRow hidden now={now} row={row} wallet={row.beneficiary} />)]) {
    assert.match(html, /••••/);
    assert.doesNotMatch(html, /title="[\d.,]+ (PILOT|NOVA)"|1\.2K|100K/);
  }
});
