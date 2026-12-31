import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchCoinMarket,
  fetchCoinHolders,
  fetchBigChartTrades,
  fetchCreatorChartTrades,
  fetchMyChartTrades,
} from "./coin-market-reads.ts";
import { proofMarket } from "../../../../../../test/fixtures/workspace/redesign-fixtures.ts";

const coinType = `0x${"a".repeat(64)}::coin::COIN`;
const as_of = { checkpoint: 0, timestamp_ms: 0, lag_ms: 0 };
test("market boundaries retain indexed venues and reject incomplete nested reads", async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const signal = new AbortController().signal;
  const market = proofMarket(coinType);
  let body: unknown = {
    ...market,
    pool: {
      id: `0x${"b".repeat(64)}`,
      venue: "another-indexed-venue",
      coin_atoms: "1",
      quote_atoms: "1",
      as_of_ms: 0,
    },
  };
  globalThis.fetch = async () => Response.json(body);
  assert.deepEqual(await fetchCoinMarket(coinType, signal), body);
  body = { ...market, windows: {} };
  await assert.rejects(
    fetchCoinMarket(coinType, signal),
    /unreadable response/,
  );
  body = {
    coin_type: coinType,
    presale_id: null,
    decimals: 9,
    price_usd: null,
    price_as_of_ms: null,
    holders: [],
    as_of,
  };
  assert.deepEqual(await fetchCoinHolders(coinType, signal), body);
  const holderResponse = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const params = new URL(String(input), "https://example.test").searchParams;
    assert.equal(params.get("avg_buy"), "1");
    assert.equal(params.get("holder_wallet"), "1");
    assert.equal(params.get("buys"), "1");
    return Response.json(body);
  };
  assert.deepEqual(await fetchCoinHolders(coinType, signal, { averageBuy: true, holderWallet: true, buys: true }), body);
  globalThis.fetch = holderResponse;
  body = { ...(body as object), holders: [{}] };
  await assert.rejects(
    fetchCoinHolders(coinType, signal),
    /unreadable response/,
  );
  body = {
    coin_type: coinType,
    from_ms: 0,
    to_ms: 1,
    min_usd: 1000,
    trades: [],
    truncated: false,
    as_of,
  };
  assert.deepEqual(await fetchBigChartTrades(coinType, 0, 1, signal), body);
  body = { ...(body as object), min_usd: null };
  assert.deepEqual(
    await fetchMyChartTrades(async () => null, coinType, 0, 1, signal),
    body,
  );
  body = { ...(body as object), trades: [{}] };
  await assert.rejects(
    fetchMyChartTrades(async () => null, coinType, 0, 1, signal),
    /Code: invalid_response/,
  );
});

/*
 * The coin page's Holders tape asks for the eight rows it shows and for the thesis fields. Both are
 * easy to lose in a refactor and neither fails loudly: ask for the default fifty and the card grows
 * past its reserved height when the read lands; drop `why=1` and the thesis column quietly empties
 * on every row, because `why_rockets` and `why_at_ms` are optional and absent reads as "nobody asked".
 */
test("the holders read carries the row count and the thesis fields it was asked for", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const asked: string[] = [];
  const page = { coin_type: coinType, presale_id: null, decimals: 9, price_usd: null, price_as_of_ms: null, holders: [], as_of };
  globalThis.fetch = async (input: Parameters<typeof fetch>[0]) => {
    asked.push(String(input));
    return Response.json(page);
  };
  const signal = new AbortController().signal;

  await fetchCoinHolders(coinType, signal, { limit: 8, why: true });
  const url = new URL(asked.at(-1)!, "https://blast.fun");
  assert.equal(url.searchParams.get("coin"), coinType);
  assert.equal(url.searchParams.get("limit"), "8");
  assert.equal(url.searchParams.get("why"), "1");
  // Not asked for is not sent: a caller that wants neither gets neither, and the route's default stands.
  await fetchCoinHolders(coinType, signal);
  const plain = new URL(asked.at(-1)!, "https://blast.fun");
  assert.equal(plain.searchParams.get("limit"), null);
  assert.equal(plain.searchParams.get("why"), null);
});

test("an open page keeps its holders when a newer server says more about each of them", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const holder = {
    actor: { type: "address", address: `0x${"c".repeat(64)}`, short: "0xcccc…cccc" }, balance: "7", share_bps: 70, value_usd: null,
    average_entry_usd: null, why: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null,
    service: { kind: "burn", name: "Burned" },
  };
  const page = (more: object) => ({
    coin_type: coinType, presale_id: null, decimals: 9, price_usd: null, price_as_of_ms: null,
    holders: [{ ...holder, actor: { ...holder.actor, ...more }, service: { ...holder.service, ...more }, ...more }],
    as_of: { ...as_of, ...more }, ...more,
  });
  globalThis.fetch = async () => Response.json(page({ added_later: "x" }));
  assert.deepEqual(await fetchCoinHolders(coinType, new AbortController().signal), page({}));
});

test("creator marks use a shared window, allow the chain cutoff and refuse legacy or misrouted pages", async (t) => {
  const signal = new AbortController().signal;
  const now = 1_800_000_000_000;
  const page = { coin_type: coinType, from_ms: now - 30 * 86_400_000, to_ms: now - 1200, min_usd: null, trades: [], truncated: false, as_of };
  let body: unknown = page;
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    asked.push(String(input));
    return Response.json(body);
  });
  assert.deepEqual(await fetchCreatorChartTrades(coinType, signal, now - 10), page);
  assert.match(asked[0]!, /creator=1/);
  assert.equal(asked[0]!.includes("min_usd"), false);
  for (const mismatch of [{ min_usd: 1000 }, { coin_type: coinType.replace("::coin", "::test") }, { from_ms: 0 }, { to_ms: now + 1 }]) {
    body = { ...page, ...mismatch };
    await assert.rejects(fetchCreatorChartTrades(coinType, signal, now), /Creator trades are unavailable/);
  }
  assert.equal(new Set(asked).size, 1);
});
