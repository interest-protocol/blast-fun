import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { VestingHistoryExample } from "./VestingHistoryList.example.client.tsx";
import { VestingRecord } from "./VestingRecord.tsx";
import { now, row, rows } from "../vesting/example-data.ts";

const render = (shape: Parameters<typeof VestingHistoryExample>[0]["shape"]) => renderToStaticMarkup(<VestingHistoryExample shape={shape} />);
const items = (html: string) => html.split("<li class").slice(1).map((item) => item.split("</li>")[0]!);
/** The parts of one row in order, to compare a waiting row with a loaded one. */
const shape = (html: string) => [...html.matchAll(/class="(schedule event|head|asset|badge|person|date|total|k-ib lg muted transaction|transaction)"/g)].map((match) => match[1]!.replace("k-ib lg muted ", ""));

test("History rows are built from the Schedules row's parts", () => {
  const list = render("events");
  const schedules = renderToStaticMarkup(<VestingRecord rows={rows} now={now} wallet={row.beneficiary} receiving hidden />);
  for (const part of [/class="record"><section><h2>/, /<a class="schedule /, /class="head"><span class="asset">/, /class="badge" data-state="/]) {
    assert.match(schedules, part);
    assert.match(list, part);
  }
  assert.equal(list.match(/<h2>/g)?.length, 1);
});

test("every event keeps the same columns, with or without a running figure", () => {
  const [claim, ...others] = items(render("events"));
  assert.equal(others.length, 6);
  for (const other of others) assert.deepEqual(shape(other), shape(claim!));
});

test("the row opens its schedule and the transaction is a separate link outside it", () => {
  for (const item of items(render("events"))) {
    const [schedule, outside] = item.split("</a>") as [string, string];
    assert.match(schedule, /href="\/vesting\/0x/);
    assert.match(outside, /^<a [^>]*target="_blank"/);
    assert.match(outside, /aria-label="View (PILOT|MANIFEST) [a-z]+ [^"]+ transaction on /);
  }
});

test("people read as You, their public name, then the short address; figures are compact with the exact amount on hover", () => {
  const [claim, other, , received] = items(render("events")) as [string, string, string, string];
  assert.match(claim, /Beneficiary<b title="0x1+">You</);
  assert.match(claim, /Claimed<b title="1250 PILOT">1\.2K</);
  assert.match(other, />@lunar_fox_9487</);
  assert.match(received, /From<b title="0x4+">0x44…444</);
  assert.match(received, />12\.5M</);
});

test("hidden balances mask every figure and leave no exact amount behind", () => {
  const html = render("hidden");
  assert.doesNotMatch(html, /title="[\d.,]+ (PILOT|MANIFEST)"|1\.2K|12\.5M/);
  assert.match(html, /••••/);
  assert.match(html, /Claimed/);
});

test("loading holds the loaded row's shape; empty says only that", () => {
  const loading = render("loading");
  const first = loading.split('class="item"')[1]!;
  assert.deepEqual(shape(first), shape(items(render("events"))[0]!));
  assert.match(loading, /aria-label="Reading vesting history"/);
  const empty = render("empty");
  assert.match(empty, /No vesting history/);
  assert.doesNotMatch(empty, /0x/);
});
