import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PeopleTable } from "./PeopleTable.tsx";
import type { PeopleSort, PersonRow } from "./people.ts";

const now = Date.UTC(2026, 11, 30), DAY = 86_400_000;
const wallet = (digit: string) => "0x" + digit.repeat(64);
const person = (digit: string, facts: Partial<PersonRow> = {}): PersonRow => ({
  key: wallet(digit), wallet: wallet(digit), profile: null, rank: 1, valueUsd: "1200", shareBps: 480, profitUsd: "800", profitBps: 20_000, received: false, partial: false,
  boughtUsd: "400", soldUsd: "0", buyCapUsd: "2610000", sellCapUsd: null, heldSinceMs: now - 40 * DAY, heldBps: 10_000, action: "first_buy", actionMs: now - DAY, ...facts,
});
const draw = (props: Partial<ComponentProps<typeof PeopleTable>> & Pick<ComponentProps<typeof PeopleTable>, "rows">) =>
  new JSDOM(renderToStaticMarkup(<PeopleTable kind="holders" label="Holders" now={now} {...props} />)).window.document;
const said = (row: Element | null | undefined) => row?.textContent?.replace(/\s+/g, " ") ?? "";

test("a holder's row says worth, share, profit, entry, how long and what they did lately, each with its name", () => {
  const row = said(draw({ rows: [person("a")] }).querySelector("li"));
  for (const fact of ["Value $1.2K", "Supply 4.8%", "Profit +$800 +200%", "Avg buy MC $2.61M", "Held for 1mo", "Lately First buy 1d ago"]) assert.ok(row.includes(fact), fact + " in " + row);
});

test("coins somebody was sent read Received, and a figure nobody knows is a dash, never a zero", () => {
  const rows = [person("a", { received: true, profitUsd: "0", buyCapUsd: null }), person("b", { profitUsd: null, valueUsd: null, shareBps: null })];
  const [sent, unknown] = [...draw({ rows }).querySelectorAll("li")].map(said);
  assert.match(sent!, /Profit Received/);
  assert.match(unknown!, /Value —Not known.*Supply —Not known.*Profit —Not known/);
  assert.doesNotMatch(unknown!, /\$0/);
});

test("a profit that can't be worked out says why", () => {
  const row = draw({ rows: [person("a", { partial: true, profitUsd: null, profitBps: null }), person("b")] }).querySelector("li")!;
  assert.ok(row.querySelector('[title^="Blast doesn’t have all of this wallet’s trades"]'));
});

// Fails if the line that stands in for a phone's hidden columns is kept from a screen reader.
test("what a narrow row says under the name is said aloud too", () => {
  const line = [...draw({ rows: [person("a")] }).querySelectorAll("li > span")].at(-1)!;
  assert.match(said(line), /4\.8%/);
  assert.equal(line.getAttribute("aria-hidden"), null);
});

test("a large share is marked, but not a service's", () => {
  const rows = [person("a", { shareBps: 4_000 }), person("b", { shareBps: 4_000, service: { kind: "service", name: "Burn address" } })];
  assert.deepEqual([...draw({ rows }).querySelectorAll("li")].map(row => row.querySelector("[data-high]") !== null), [true, false]);
});

test("a trader's row says bought and sold with the market cap of each, and whether they still hold", () => {
  const rows = [person("a", { boughtUsd: "12600", soldUsd: "4200", sellCapUsd: "4880000", heldBps: 8_140 })];
  const row = said(draw({ kind: "traders", rows }).querySelector("li"));
  for (const fact of ["Bought $12.6K at $2.61M", "Sold $4.2K at $4.88M", "Now Holds 81%"]) assert.ok(row.includes(fact), fact + " in " + row);
});

test("the viewer's own place stands over the list, as You, with its rank", () => {
  const doc = draw({ kind: "traders", rows: [person("a")], own: person("b", { rank: 1_214, own: true }) });
  const pinned = doc.querySelector("[data-own]");
  assert.ok(pinned && !pinned.closest("ol"), "it is not a row of the ranking");
  assert.match(said(pinned), /Place 1,214.*You/);
  assert.equal(draw({ kind: "traders", rows: [person("a")] }).querySelector("[data-own]"), null);
});

test("only the orders the whole list can be put in are buttons, and the one in use says which way", () => {
  const order = { by: "value", order: "desc", change() {}, can: new Set<PeopleSort>(["value", "profit"]) } as const;
  const buttons = [...draw({ rows: [person("a")], order }).querySelectorAll("button[aria-pressed]")];
  assert.deepEqual(buttons.map(button => [button.getAttribute("aria-label"), button.getAttribute("aria-pressed")]), [["Value, highest first", "true"], ["Profit", "false"]]);
  assert.equal(draw({ rows: [person("a")] }).querySelector("button[aria-pressed]"), null);
});

test("a column no holder can answer is not drawn, and every row leaves it out", () => {
  const rows = ["a", "b"].map(digit => person(digit, { heldSinceMs: null, action: null, actionMs: null }));
  assert.doesNotMatch(draw({ rows }).body.textContent ?? "", /Held for|Lately/);
});

test("a likely owner is one row that says how many wallets and what they hold together, with the others behind it", () => {
  const rows = [person("a", { group: { shareBps: 611, others: [person("b", { shareBps: 245 })] } }), person("c")];
  const [first, member, last] = draw({ rows }).querySelectorAll<HTMLElement>("li");
  const button = first!.querySelector("button[aria-expanded]");
  assert.match(said(button), /^\+1 wallet · 6\.1% together/);
  assert.deepEqual([button!.getAttribute("aria-expanded"), button!.getAttribute("aria-controls"), member!.hidden, last!.hidden], ["false", member!.id, true, false]);
  assert.match(said(first), /Supply 4\.8%/, "its own share stays its own");
  assert.match(said(member), /Likely same owner/);
  assert.equal(draw({ rows, openGroups: true }).querySelectorAll("li[hidden]").length, 0);
});
