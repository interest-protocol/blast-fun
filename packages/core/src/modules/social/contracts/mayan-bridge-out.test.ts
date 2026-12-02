import assert from "node:assert/strict";
import test from "node:test";

import {
  checkMayanBridgeOutQuote,
  estimatesBridgeOutReceipt,
  mayanBridgeOutQuoteRequest,
  staysWithinBridgeOutApproval,
  type MayanBridgeOutQuoteRequest,
} from "./mayan-bridge-out.ts";

const USDC_ON_SUI = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
const USDC_ON_ETHEREUM = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const ETH = "0x0000000000000000000000000000000000000000";
const NOW = 1_795_918_000_000;
const ask = { chain: "ethereum", from: "USDC", to: "USDC", amountIn64: "20000000" } as const;

const direct = {
  type: "FAST_MCTP",
  fromChain: "sui",
  toChain: "ethereum",
  fromToken: { contract: USDC_ON_SUI, chainId: 1999, wChainId: 21, decimals: 6 },
  toToken: { contract: USDC_ON_ETHEREUM, chainId: 1, wChainId: 2, decimals: 6 },
  effectiveAmountIn64: ask.amountIn64,
  hasAuction: false,
  deadline64: "1795918799",
  gasless: false,
  gasDrop: 0,
  bridgeFee: 0,
  referrerBps: 0,
  protocolBps: 3,
  slippageBps: 50,
  fastMctpInputContract: USDC_ON_SUI,
  fastMctpInputCurrencyId: "0x75cfbbf8c962d542e99a1d15731e6069f60a00db895407785b15d14f606f2b4a",
  circleMaxFee64: "250",
  redeemRelayerFee: 0.983454,
  refundRelayerFee64: "983454",
  minMiddleAmount: 19.90491727035,
  minAmountOut: 19.2,
  minReceivedBaseUnits: "19200000",
};

test("a direct Ethereum USDC quote cannot show more than the minimum after fees", () => {
  assert.deepEqual(checkMayanBridgeOutQuote(direct, ask, NOW), {
    minimumOut: 18_826_134n,
    minimumUsdcInTransit: 20_000_000n,
    refundFeeUsdc: null,
    minimumRefundUsdc: null,
  });
});

test("a SUI to USDC quote starts at the minimum intermediate USDC, not the SUI amount", () => {
  const suiAsk = { ...ask, from: "SUI", to: "USDC", amountIn64: "30000000000" } as const;
  const quote = {
    ...direct,
    effectiveAmountIn64: suiAsk.amountIn64,
    fromToken: { ...direct.fromToken, contract: "0x2::sui::SUI", decimals: 9 },
    minMiddleAmount: 19.52602226535,
  };
  assert.deepEqual(checkMayanBridgeOutQuote(quote, suiAsk, NOW), {
    minimumOut: 18_356_895n,
    minimumUsdcInTransit: 19_526_022n,
    refundFeeUsdc: null,
    minimumRefundUsdc: null,
  });
});

test("an Ethereum ETH order floors the minimum to the eight decimals encoded in the transaction", () => {
  const ethAsk = { ...ask, to: "native" } as const;
  const quote = {
    ...direct,
    hasAuction: true,
    toToken: { ...direct.toToken, contract: ETH, decimals: 18 },
    minAmountOut: 0.0101584884035764,
    minReceivedBaseUnits: "10158488403576400",
  };
  assert.deepEqual(checkMayanBridgeOutQuote(quote, ethAsk, NOW), {
    minimumOut: 10_158_480_000_000_000n,
    minimumUsdcInTransit: 20_000_000n,
    refundFeeUsdc: 983_454n,
    minimumRefundUsdc: 19_016_296n,
  });
});

test("the repriced ETH order cannot lower the minimum payout or worsen the refund", () => {
  const approval = { minimumOut: 10_158_480_000_000_000n, maximumRefundFeeUsdc: 983_454n, minimumRefundUsdc: 19_016_296n };
  const quote = {
    minimumOut: approval.minimumOut, minimumUsdcInTransit: 20_000_000n,
    refundFeeUsdc: approval.maximumRefundFeeUsdc, minimumRefundUsdc: approval.minimumRefundUsdc,
  };
  assert.equal(staysWithinBridgeOutApproval(quote, approval), true);
  assert.equal(staysWithinBridgeOutApproval({ ...quote, minimumOut: quote.minimumOut - 1n }, approval), false);
  assert.equal(staysWithinBridgeOutApproval({ ...quote, refundFeeUsdc: quote.refundFeeUsdc + 1n }, approval), false);
  assert.equal(staysWithinBridgeOutApproval({ ...quote, minimumRefundUsdc: quote.minimumRefundUsdc - 1n }, approval), false);
  assert.equal(staysWithinBridgeOutApproval({ ...quote, refundFeeUsdc: null }, approval), false);
});

test("refuses mismatched routes and economically invalid refunds", () => {
  const badQuotes: ReadonlyArray<[string, unknown, MayanBridgeOutQuoteRequest]> = [
    ["another path", { ...direct, type: "MCTP" }, ask],
    ["another chain", { ...direct, toChain: "base" }, ask],
    ["another amount", { ...direct, effectiveAmountIn64: "20000001" }, ask],
    ["another token", { ...direct, toToken: { ...direct.toToken, contract: ETH } }, ask],
    ["additional fees", { ...direct, bridgeFee: 0.01 }, ask],
    ["stale quote", { ...direct, deadline64: "1795918060" }, ask],
    ["zero output", { ...direct, redeemRelayerFee: 20 }, ask],
    ["missing refund fee", { ...direct, hasAuction: true, refundRelayerFee64: null, toToken: { ...direct.toToken, contract: ETH, decimals: 18 } }, { ...ask, to: "native" }],
  ];
  for (const [name, quote, request] of badQuotes) {
    assert.equal(checkMayanBridgeOutQuote(quote, request, NOW), null, name);
  }
});

test("parsed source amounts fit in a Sui u64", () => {
  assert.equal(mayanBridgeOutQuoteRequest.safeParse({ ...ask, amountIn64: "18446744073709551615" }).success, true);
  assert.equal(mayanBridgeOutQuoteRequest.safeParse({ ...ask, amountIn64: "18446744073709551616" }).success, false);
  assert.equal(mayanBridgeOutQuoteRequest.safeParse({ ...ask, amountIn64: "bananas" }).success, false);
  assert.equal(checkMayanBridgeOutQuote({ ...direct, effectiveAmountIn64: "invalid" }, ask, NOW), null);
});

test("a Solana order requires its own chain and scales SOL to nine decimals", () => {
  const request = { ...ask, chain: "solana", to: "native" } as const;
  const quote = {
    ...direct,
    toChain: "solana",
    hasAuction: true,
    toToken: { chainId: 0, wChainId: 1, contract: ETH, decimals: 9 },
    minAmountOut: 0.276255031,
    minReceivedBaseUnits: "276255031",
  };
  assert.equal(checkMayanBridgeOutQuote(quote, request, NOW)?.minimumOut, 276_255_030n);
  assert.equal(checkMayanBridgeOutQuote(quote, { ...request, chain: "base" }, NOW), null);
});

test("direct Solana uses its quoted fee for a receipt estimate", () => {
  const request = { ...ask, chain: "solana" } as const;
  const quote = {
    ...direct,
    toChain: "solana",
    toToken: { chainId: 0, wChainId: 1, contract: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 },
  };
  assert.equal(estimatesBridgeOutReceipt(request), true);
  assert.equal(checkMayanBridgeOutQuote(quote, request, NOW)?.minimumOut, 19_010_592n);
  assert.equal(checkMayanBridgeOutQuote({ ...quote, protocolBps: undefined }, request, NOW), null);
});
