import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { parseTradePackages, TRADE_PACKAGES } from "@blast/core/modules/social/trades/trade-packages.ts";
import { TRADE_PACKAGES_EVERY_MS, watchTradePackages } from "./trade-packages.ts";

test("an upgrade is named within five minutes, a silent Cetus changes nothing, and the setting ends it", async () => {
  const upgraded = `0x${"9".repeat(64)}`;
  let adapter = TRADE_PACKAGES.BLUEFIN![0]!;
  let router = TRADE_PACKAGES.ROUTER![0]!;
  let up = true;
  let asked = 0;
  const fetcher = (async (input: string | URL | Request) => {
    asked += 1;
    if (!up) return new Response("", { status: 502 });
    const provider = new URL(String(input)).searchParams.get("providers")!;
    return Response.json({ code: 200, data: {
      amount_in: 1_000, amount_out: 3, packages: { aggregator_v3: router },
      paths: [{ id: upgraded, provider, from: SUI_COIN_TYPE, target: USDC_COIN_TYPE, direction: true, fee_rate: "0.0025", amount_in: 1_000, amount_out: 3,
        published_at: provider === "BLUEFIN" ? adapter : TRADE_PACKAGES[provider]![0] }],
    } });
  }) as typeof fetch;
  const watch = watchTradePackages({ packages: TRADE_PACKAGES, fetcher });

  assert.deepEqual(await watch(0), []);
  adapter = upgraded;
  assert.equal(await watch(TRADE_PACKAGES_EVERY_MS - 1), undefined);
  assert.equal(asked, 2, "one request for each venue");
  assert.deepEqual(await watch(TRADE_PACKAGES_EVERY_MS), [`BLUEFIN:${upgraded}`]);
  router = `0x${"8".repeat(64)}`;
  assert.deepEqual(await watchTradePackages({ packages: TRADE_PACKAGES, fetcher })(0), [`ROUTER:${router}`, `BLUEFIN:${upgraded}`], "each one an upgrade brought");
  router = TRADE_PACKAGES.ROUTER![0]!;
  up = false;
  assert.equal(await watch(2 * TRADE_PACKAGES_EVERY_MS), undefined);
  up = true;
  assert.deepEqual(await watchTradePackages({ packages: parseTradePackages(`BLUEFIN:${upgraded}`), fetcher })(0), []);
});
