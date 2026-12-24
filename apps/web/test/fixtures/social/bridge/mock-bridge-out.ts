import assert from "node:assert/strict";
import type { TestContext } from "node:test";

import { addresses } from "@mayanfinance/swap-sdk";
import { normalizeStructTag } from "@mysten/sui/utils";
import { MAYAN_BRIDGE_NETWORKS, type MayanBridgeNetwork } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";

export function mockBridgeOutQuote(t: TestContext, chain: MayanBridgeNetwork = "base", onPrepare?: () => void, options: {
  quote?: (defaultQuote: object) => Response;
  settle?: () => Response;
  prepare?: () => Response;
} = {}) {
  const network = MAYAN_BRIDGE_NETWORKS[chain];
  const sui = normalizeStructTag("0x2::sui::SUI");
  const usdc = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
  const pool = `0x${"1".repeat(64)}`;
  const quotes: { amountIn64: string; destinationAddress?: string }[] = [];
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input), "http://127.0.0.1");
    if (url.href === `${addresses.PRICE_URL}/quote`) {
      assert.equal(init?.method, "POST");
      const body = init?.body;
      assert.ok(typeof body === "string");
      const quote = JSON.parse(body) as (typeof quotes)[number];
      quotes.push(quote);
      const route = {
        type: "FAST_MCTP", fromChain: "sui", toChain: chain,
        fromToken: { contract: usdc, chainId: 1999, wChainId: 21, decimals: 6 },
        toToken: { contract: `0x${"0".repeat(40)}`, chainId: network.chainId, wChainId: network.wormhole, decimals: network.decimals },
        effectiveAmountIn64: quote.amountIn64, hasAuction: true, deadline64: String(Math.floor(Date.now() / 1000) + 600),
        gasless: false, gasDrop: 0, bridgeFee: 0, slippageBps: 50, fastMctpInputContract: usdc,
        fastMctpInputCurrencyId: "0x75cfbbf8c962d542e99a1d15731e6069f60a00db895407785b15d14f606f2b4a",
        circleMaxFee64: "0", redeemRelayerFee: 1, refundRelayerFee64: "1000000",
        expectedAmountOut: 0.975125, minAmountOut: 0.97025053, minReceivedBaseUnits: "970250530000000000",
      };
      return options.quote?.(route) ?? Response.json({ minimumSdkVersion: [1, 0, 0], quotes: [route] });
    }
    if (url.hostname === "api-sui.cetus.zone") {
      const amount = url.searchParams.get("amount");
      const output = "1628628951";
      return Response.json({ code: 200, msg: "", data: {
        request_id: "route", amount_in: amount, amount_out: output, deviation_ratio: "0",
        paths: [{ id: pool, from: sui, target: usdc, provider: "CETUS", direction: true, fee_rate: "0.0025", amount_in: amount, amount_out: output, published_at: pool }],
      } });
    }
    requests.push(`${init?.method ?? "GET"} ${url.pathname}`);
    if (url.pathname.endsWith("/settle") && options.settle) return options.settle();
    if (init?.method === "POST" && url.pathname.endsWith("/mayan-bridge-out")) {
      onPrepare?.();
      return options.prepare?.() ?? Response.json({ status: "no_route" });
    }
    if (url.searchParams.has("balance_coin")) {
      return Response.json({ address: `0x${"ab".repeat(32)}`, coin_type: sui, atoms: "1000000000", as_of_ms: Date.now() });
    }
    return Response.json({}, { status: 401 });
  });
  return { quotes, requests };
}
