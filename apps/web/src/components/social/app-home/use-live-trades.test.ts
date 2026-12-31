import assert from "node:assert/strict";
import { test } from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { PublicError } from "#web/lib/errors.ts";
import { landTrade } from "./live-trades-model.ts";
import { heardTrade, liveTradesQuery, NAMES_EVERY_MS, readAgainInMs, renewInMs, renewOnReturn, SHARED_MS } from "./use-live-trades.ts";

const NOW = 1_800_000_000_000;
const state = (over: object) => ({ state: { status: "success" as const, error: null, dataUpdatedAt: 0, errorUpdatedAt: 0, errorUpdateCount: 0, ...over } });
const refusal = (retryAfterSeconds: number | null) => new PublicError("Busy", { code: "rate_limited", httpStatus: 429, retryAfterSeconds });

test("a trade that lands has the server's list read again, at most once a minute", () => {
  const read = state({ dataUpdatedAt: NOW - 1_000 });
  assert.equal(readAgainInMs(undefined, 0, NOW), 0);
  assert.equal(readAgainInMs(read, 0, NOW), SHARED_MS - 1_000, "the first trade of a quiet market waits only for an answer that can have it");
  assert.equal(readAgainInMs(read, NOW - 1_000, NOW), NAMES_EVERY_MS - 1_000, "the next ones share a read");
  assert.equal(readAgainInMs(state({ dataUpdatedAt: NOW - 600_000 }), NOW - 600_000, NOW), 0);
  const failed = (error: Error, ago: number) => readAgainInMs(state({ status: "error", error, dataUpdatedAt: NOW - 600_000, errorUpdatedAt: NOW - ago, errorUpdateCount: 1 }), 0, NOW);
  assert.equal(failed(refusal(null), 1_000), NAMES_EVERY_MS - 1_000, "a refusal is not an invitation to ask again at the next trade");
  assert.equal(failed(refusal(300), 1_000), 299_000, "nor before the time the server named");
  assert.equal(failed(new PublicError("No", { code: "refused", httpStatus: 400 }), 0), NAMES_EVERY_MS);
});

test("the committed hint of a trade replaces the early one's amount and dollars", () => {
  const coinType = `0x${"a".repeat(64)}::moon::MOON`;
  const rows = [{ coin_type: coinType, presale_id: null, symbol: "MOON", name: "Moon", icon_url: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 } }] as unknown as readonly AppHomeCoin[];
  const hint = (quoteAtoms: string, usd: string, over: object = {}) => heardTrade({
    atMs: Date.now(), cause: "hint", trade: { checkpoint: 150, cursor: "150:2:3:0", coinType, kind: "trade_buy", quoteType: "0x2::sui::SUI", quoteAtoms, usd, timestampMs: Date.now(), ...over },
  }, rows)!;
  const [trade, ...rest] = [hint("10000000000", "32.00", { provisional: true }), hint("6000000000", "19.20")].reduce<ReturnType<typeof landTrade>>(landTrade, []);
  assert.equal(rest.length, 0);
  assert.deepEqual([...trade!.fills.values()].map(({ usd, quote }) => [usd, quote?.atoms]), [[19.2, "6000000000"]]);
  assert.equal(trade!.position, "150:2:3:0", "now the server can say who made it");
});

test("a list that names somebody is read again before the names lapse, and one that names nobody is left alone", () => {
  const listed = (type: "account" | "address", over: object = {}) => state({ data: { events: [{ actor: { type } }], saidAtMs: NOW }, dataUpdatedAt: NOW, ...over }) as unknown as Parameters<typeof renewInMs>[0];
  const wait = renewInMs(listed("account"));
  assert.ok(typeof wait === "number" && wait > 50_000 && wait < 60_000, String(wait));
  assert.equal(renewInMs(listed("address")), false);
  assert.equal(renewInMs(listed("account", { data: { events: [{ actor: { type: "account" } }], saidAtMs: NOW - 30_000 } })), 40_000, "an answer that was old already doesn't have it read twice as often");
  const failed = listed("account", { status: "error", error: refusal(null), errorUpdatedAt: NOW, errorUpdateCount: 1 });
  assert.ok(Number(renewInMs(failed)) >= 40_000);
  assert.equal(renewOnReturn(listed("account"), NOW + 1_000), true, "the ordinary rule: only when stale");
  assert.equal(renewOnReturn(listed("account"), NOW + 60_000), "always", "its turn passed while the tab was away");
  assert.equal(renewOnReturn(failed, NOW + 1_000), false, "a failure's wait holds on return too");
});

test("the list is asked for with its market caps, and again without from a server that does not know them", async (t) => {
  const page = { window: "24h", from_ms: 0, to_ms: NOW, clock_ms: NOW, events: [], next_cursor: null, as_of: { checkpoint: 1, timestamp_ms: NOW, lag_ms: 0 } };
  const asked: string[] = [];
  let status = 400;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    asked.push(url.slice(url.indexOf("?")));
    return url.includes("market_caps") && status !== 200 ? Response.json({ error: { code: "invalid_parameter", message: "No" } }, { status }) : Response.json(page);
  });
  const read = () => (liveTradesQuery().queryFn as (context: object) => Promise<unknown>)({ signal: new AbortController().signal });
  await read();
  assert.deepEqual(asked.splice(0), ["?window=24h&limit=50&market_caps=1", "?window=24h&limit=50"]);
  status = 503;
  await assert.rejects(read());
  assert.equal(asked.splice(0).length, 1, "a server that is down is not asked twice");
  status = 200;
  await read();
  assert.equal(asked.length, 1);
});
