import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import type { HomeHolderPosition } from "@blast/core/web/contracts/coin-market.ts";
import { holderRows } from "./holders-tape.ts";
import { ServiceTag } from "./ServiceTag.tsx";
import { SERVICE_LABELS, serviceSaid, serviceWord } from "./service-wallets.ts";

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

test("a burn address reads as a Service, and a kind this release does not know falls back to Service", () => {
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
