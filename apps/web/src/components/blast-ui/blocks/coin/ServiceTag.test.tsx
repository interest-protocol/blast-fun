import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { holderRows } from "./holders-tape.ts";
import { HoldersTape } from "./HoldersTape.tsx";
import { ServiceTag } from "./ServiceTag.tsx";
import { SERVICE_LABELS, serviceSaid, serviceTagWord, serviceWord } from "./service-wallets.ts";

const tag = (service: Parameters<typeof ServiceTag>[0]["service"]) =>
  new JSDOM(renderToStaticMarkup(<ServiceTag service={service} />)).window.document.body;

test("a service wallet's tag shows the kind's word, and its name on hover and to screen readers", () => {
  const body = tag({ kind: "router", name: "Cetus Aggregator" });
  const pill = body.querySelector(".k-tag");
  assert.ok(pill);
  assert.equal(pill.getAttribute("title"), "Cetus Aggregator");
  assert.equal(pill.querySelector('[aria-hidden="true"]')?.textContent, "Router");
  assert.equal(pill.querySelector(".vh")?.textContent, "Router wallet: Cetus Aggregator");
});

test("a generic or unknown service shows its own name, so a burn address reads as one on a phone", () => {
  const burn = tag({ kind: "service", name: "Burn address" }).querySelector(".k-tag");
  assert.equal(burn?.querySelector('[aria-hidden="true"]')?.textContent, "Burn address");
  assert.equal(serviceTagWord({ kind: "market_maker", name: "Wintermute" }), "Wintermute");
  assert.equal(serviceTagWord({ kind: "gas_station", name: "Shinami gas station" }), "Gas station", "a known kind keeps its short word");
  const long = "A".repeat(64);
  const pill = tag({ kind: "service", name: long }).querySelector(".k-tag");
  assert.equal(pill?.getAttribute("title"), long, "a long name is cut on screen, whole on hover");
  assert.equal(pill?.querySelector(".vh")?.textContent, `Service wallet: ${long}`, "and whole for screen readers");
  assert.equal(serviceWord("service"), "Service");
  assert.equal(serviceSaid({ kind: "service", name: "Burn address" }), "Service wallet: Burn address");
  assert.equal(serviceWord("market_maker"), "Service");
  assert.equal(serviceWord("blast"), "Blast");
  assert.equal(serviceWord("gas_station"), SERVICE_LABELS.gas_station);
});

test("a holder that is no service draws no tag", () => {
  assert.equal(tag(undefined).innerHTML, "");
  assert.equal(tag(null).innerHTML, "");
});

test("the holders tape carries each row's service, and leaves it null for everyone else", () => {
  const base = { balance: "100", share_bps: 100, value_usd: null, basis_usd: null, basis_complete: false, average_entry_usd: null, pnl_usd: null, pnl_multiple: null, why: null };
  const holders = [
    { ...base, actor: { type: "address", address: `0x${"d".repeat(64)}`, short: "0xdead…dead" }, service: { kind: "service", name: "Burn address" } },
    { ...base, actor: { type: "address", address: `0x${"a".repeat(64)}`, short: "0xaaaa…aaaa" } },
  ] as unknown as HomeHolderPosition[];
  assert.deepEqual(holderRows(holders, null).map((row) => row.service), [{ kind: "service", name: "Burn address" }, null]);
  const large = holders.map((holder) => ({ ...holder, share_bps: 4_000 }));
  assert.deepEqual(holderRows(large, null).map((row) => row.concentrated), [false, true], "a service wallet's large share is tagged, not warned about");
});

test("a wallet that never bought says so beside its name and with its balance, where a phone shows them", () => {
  const holder = { actor: { type: "address", address: `0x${"a".repeat(64)}`, short: "0xaaaa…aaaa" }, balance: "100", share_bps: 100, value_usd: null, basis_usd: null, basis_complete: false, average_entry_usd: null, average_buy_usd: null, bought_usd: "0.00", first_buy_ms: null, pnl_usd: null, pnl_multiple: null, why: null };
  const said = (extra: object) => renderToStaticMarkup(<HoldersTape holders={[{ ...holder, ...extra }] as unknown as HomeHolderPosition[]} decimals={0} symbol="NOVA" supply={{ atoms: "10000", decimals: 0 }} emptyNote="" />).match(/Received, not bought/g)?.length ?? 0;
  assert.equal(said({}), 2);
  assert.equal(said({ bought_usd: null }), 0, "buys that are private or unread are not called received");
});
