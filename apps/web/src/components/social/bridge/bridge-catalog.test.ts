import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import { addresses } from "@mayanfinance/swap-sdk";

import { fetchSourceTokens } from "./bridge-catalog.ts";

test("the catalog labels local and bridged variants using origin metadata", async (t) => {
  const token = (id: string, origin?: number) => {
    const contract = `0x${id.repeat(40)}`;
    return {
      contract, chainId: 8453, wChainId: 30, decimals: 6, symbol: "USDT", verified: true, standard: "erc20",
      realOriginChainId: origin, realOriginContractAddress: origin === 30 ? contract : undefined,
    };
  };
  const server = createServer((_request, response) => {
    response.end(JSON.stringify({ base: [token("a", 30), token("b", 2), token("c")] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const priceUrl = addresses.PRICE_URL;
  addresses.PRICE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => { addresses.PRICE_URL = priceUrl; server.close(); });

  const catalog = await fetchSourceTokens("base");
  assert.deepEqual(catalog.filter((entry) => entry.symbol === "USDT").map((entry) => entry.variant), ["native", "bridged", undefined]);
});
