import assert from "node:assert/strict";
import test from "node:test";

import { PAD_WALLETS_MAX } from "@blast/core/modules/launchpad-contract/pads.ts";
import { hex } from "../../../../../core/test/kit.ts";
import { createPadReader } from "./read.ts";

const LAUNCH = hex("1a");
const COIN = `${hex("2b")}::moon::MOON`;

function readerOf(answer: (url: URL, body: string) => Response) {
  const seen: { path: string; body: string }[] = [];
  const reader = createPadReader(() => ({
    origin: "https://infra.test",
    fetch: async (input, init) => {
      const url = new URL(String(input));
      seen.push({ path: url.pathname, body: String(init?.body ?? "") });
      return answer(url, String(init?.body ?? ""));
    },
  }));
  return { reader, seen };
}

test("a coin is found by its type; none, or a Blast coin, is null, and a fault or a missing list is an error", async () => {
  const coin = { launch_id: LAUNCH, coin_type: COIN, market_cap_usd: "7500.00", pad: "popular" };
  const { reader } = readerOf((url) => Response.json({ coins: url.searchParams.get("coin_type") === COIN ? [coin] : [] }));
  assert.deepEqual(await reader.coin(COIN), { pad: "popular", launch_id: LAUNCH, coin_type: COIN, market_cap_usd: "7500.00" });
  assert.equal(await reader.coin(`${hex("3c")}::a::A`), null);
  assert.equal(await readerOf(() => Response.json({ coins: [{ ...coin, pad: "blast" }] })).reader.coin(COIN), null);
  for (const status of [404, 503]) await assert.rejects(readerOf(() => Response.json({}, { status })).reader.coin(COIN));
});

test("more wallets than one read takes are asked in turn", async () => {
  const wallets = Array.from({ length: PAD_WALLETS_MAX + 1 }, (_, n) => hex((n + 1).toString(16)));
  const { reader, seen } = readerOf((_url, body) => Response.json({ trades: [{
    cursor: "9-1-2", launch_id: LAUNCH, timestamp_ms: 5, trader: (JSON.parse(body) as { wallets: string[] }).wallets[0], side: "buy", coin_amount: "1", amount_usd: null, market_cap_usd: null,
  }] }));
  assert.deepEqual((await reader.buys([LAUNCH], wallets, 60)).map((trade) => trade.trader), [wallets[0], wallets.at(-1)]);
  assert.deepEqual(JSON.parse(seen[0]!.body), { wallets: wallets.slice(0, 500), launch_ids: [LAUNCH], side: "buy", limit: 60 });
  assert.deepEqual(seen.map(({ path, body }) => [path, (JSON.parse(body) as { wallets: string[] }).wallets.length]), [["/v1/pads/trades", PAD_WALLETS_MAX], ["/v1/pads/trades", 1]]);
  await assert.rejects(readerOf(() => Response.json({}, { status: 404 })).reader.buys([LAUNCH], wallets, 60));
});

test("a Blast coin's traders among some wallets, by address; a curve's launch is looked up, a presale's is not", async () => {
  const [known, cut, unsaid, never] = [hex("a1"), hex("a2"), hex("a3"), hex("a4")];
  const row = { balance: "5", bought_usd: "10.00", profit_usd: "-2.50", rank: 4 };
  const answer = (url: URL) => url.pathname === "/v1/pads/coins" ? Response.json({ coins: [{ launch_id: LAUNCH, coin_type: COIN, market_cap_usd: null, pad: "blast" }] })
    : Response.json({ total: 3, next_offset: null, wallets_checkpoint: 9, traders: [{ ...row, address: known, history_known: true }, { ...row, address: cut, history_known: false }, { ...row, address: unsaid }] });
  const { reader, seen } = readerOf(answer);
  const found = await reader.profits({ coin_type: COIN, presale_id: null }, [known, cut, unsaid, never]);
  const unknown = { checkpoint: 9, traded: true, balance: "5", boughtUsd: null, profitUsd: null };
  assert.deepEqual([...found!], [[known, { ...unknown, boughtUsd: "10.00", profitUsd: "-2.50" }], [cut, unknown], [unsaid, unknown], [never, { ...unknown, traded: false, balance: "0" }]], "a sum is only shown when the server says it saw every trade");
  assert.deepEqual(seen.map(({ path }) => path), ["/v1/pads/coins", `/v1/pads/coins/${LAUNCH}/traders`]);
  assert.deepEqual(JSON.parse(seen[1]!.body), { period: "all", limit: 100, wallets: [known, cut, unsaid, never] });
  await reader.profits({ coin_type: COIN, presale_id: LAUNCH }, [known]);
  assert.equal(seen.length, 3);
  assert.equal((await reader.profits({ coin_type: COIN, presale_id: null }, []))!.size, 0);
  assert.equal(seen.length, 3, "nobody to ask about");
  await reader.profits({ coin_type: COIN, presale_id: LAUNCH }, Array.from({ length: 101 }, (_, n) => hex((n + 1).toString(16))));
  assert.deepEqual(seen.slice(3).map(({ body }) => (JSON.parse(body) as { wallets: string[] }).wallets.length), [100, 1], "an answer always has room for everybody it was asked about");
});

test("a coin from elsewhere has no profits, nor has an answer that is only part of one", async () => {
  assert.equal(await readerOf(() => Response.json({ coins: [] })).reader.profits({ coin_type: COIN, presale_id: null }, [hex("a1")]), null);
  assert.equal(await readerOf(() => Response.json({ total: 200, next_offset: 100, traders: [] })).reader.profits({ coin_type: COIN, presale_id: LAUNCH }, [hex("a1")]), null);
});
