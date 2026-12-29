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

test("a coin's read ends our wait after 2.5 s, but goes on for whoever shares it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waits = new Map<AbortSignal, number>();
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const { signal } = new AbortController();
    waits.set(signal, ms);
    return signal;
  });
  let shared: AbortSignal | null | undefined;
  const reader = createPadReader(() => ({ origin: "https://infra.test", fetch: (_input, init) => {
    shared = init?.signal;
    return new Promise<Response>(() => undefined);
  } }));
  const read = assert.rejects(reader.coin(COIN), /took too long/);
  t.mock.timers.tick(2_500);
  await read;
  assert.deepEqual([waits.get(shared!), shared!.aborted], [7_000, false]);
});
