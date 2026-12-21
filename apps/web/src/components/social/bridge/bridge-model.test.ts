import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

import {
  actionDisabled,
  actionLabel,
  actionPending,
  actionReason,
  parseBridgeAmount,
  amountText,
  bridgeAction,
  bridgeBalanceText,
  CHAINS,
  cutDigits,
  DESTINATIONS,
  exceedsBalance,
  presetField,
  quoteErrorText,
  quoteRows,
  transferState,
  usdBand,
  type ActionInput,
} from "./bridge-model.ts";

const [ETH, USDC] = CHAINS.base.tokens;
const [POL] = CHAINS.polygon.tokens;

test("typed amounts become atoms; presets and the balance check keep gas back for native tokens", () => {
  assert.equal(parseBridgeAmount("20", USDC.decimals).atoms, 20_000_000n);
  assert.equal(parseBridgeAmount("1,000.5", USDC.decimals).atoms, 1_000_500_000n);
  assert.deepEqual(parseBridgeAmount("0.0000001", USDC.decimals), { atoms: null, error: "Use up to 6 decimal places. Code: bridge_amount_precision." });
  assert.equal(parseBridgeAmount("", ETH.decimals).atoms, null);
  for (const input of ["1e-3", "-0.01", "+0.01", "1,2", "0.00.1", "abc"]) {
    assert.deepEqual(parseBridgeAmount(input, ETH.decimals), { atoms: null, error: "Enter a positive number like 0.01. Code: bridge_amount_invalid." }, input);
  }
  assert.equal(parseBridgeAmount("0.01", ETH.decimals).atoms, 10_000_000_000_000_000n);

  assert.equal(presetField(5_000_000n, USDC, "max"), "5");
  assert.equal(presetField(25n, { ...USDC, decimals: 8 }, "max"), "0.00000025");
  assert.equal(presetField(5_000_003n, USDC, "50"), "2.500001", "fractional atoms round down");
  assert.equal(presetField(1_000_000_000_000_000n, ETH, "max"), "0.00098", "0.001 ETH less the 0.00002 reserve");
  assert.equal(presetField(1_000_000_000_000_000n, ETH, "75"), "0.000735", "the preset uses the amount after the reserve");
  assert.equal(presetField(10_000_000_000_000n, ETH, "max"), "0", "balance under the reserve");
  assert.equal(presetField(1_000_000_000_000_000_000n, POL, "max"), "0.7", "1 POL less the 0.3 reserve");
  assert.equal(exceedsBalance(5_000_000n, 5_000_000n, USDC), false);
  assert.equal(exceedsBalance(980_000_000_000_000n, 1_000_000_000_000_000n, ETH), false);
  assert.equal(exceedsBalance(980_000_000_000_001n, 1_000_000_000_000_000n, ETH), true);
});

test("quote rows: tiny fees, missing USD and time", () => {
  const rows = quoteRows({ expectedAmountOut: 7.071843, minReceived: 7.00474, fee: 0.004, etaSeconds: 0 }, CHAINS.solana.tokens[0], DESTINATIONS[1]!);
  assert.deepEqual(rows, { amount: "7.07184", minimum: "7.00474", fee: "< $0.01", eta: "About 1\u00a0s" });
  const unknownFee = quoteRows({ expectedAmountOut: 1, minReceived: 1, fee: null, etaSeconds: 150 }, ETH, DESTINATIONS[0]!);
  assert.deepEqual([unknownFee.eta, unknownFee.fee], ["About 3\u00a0min", "\u2014"]);
  assert.equal(quoteRows({ expectedAmountOut: 1, minReceived: 1, fee: 0, etaSeconds: 1 }, USDC, DESTINATIONS[1]!).fee, "$0.00");
  assert.equal(quoteRows({ expectedAmountOut: 1, minReceived: 1 }, USDC, DESTINATIONS[1]!).eta, "—", "no time given, no time shown");
});

test("amounts drop digits instead of rounding up, even where the browser ignores roundingMode", () => {
  // The cut itself, which is all Firefox 111–115 gets: it ignores roundingMode and rounds up.
  assert.deepEqual([7.004749, 0.29, 0.000123456789, 1_234_567.89, 0, -7.004749, 1.9999999999999998, 3e-9].map((value) => cutDigits(value, 6)), [7.00474, 0.29, 0.000123456, 1_234_560, 0, -7.00474, 1.99999, 3e-9]);
  assert.equal(amountText(7.004749, 6), "7.00474");
  assert.equal(amountText(0.000123456789, 9), "0.000123456", "significant digits win over the decimal cap, as before");
  assert.equal(amountText(1_234_567.89, 6), "1,234,560");
});

test("Mayan's explorer status maps to the row state", () => {
  assert.equal(transferState("COMPLETED"), "done");
  assert.equal(transferState("REFUNDED"), "refunded");
  assert.equal(transferState("INPROGRESS"), "pending");
  assert.equal(transferState(undefined), "pending");
});

test("quote errors read as plain sentences with Mayan's limits, each saying what to do", () => {
  const base = CHAINS.base;
  const read = (error: unknown, token = ETH) => quoteErrorText(error, base, token);
  assert.equal(read({ code: 9999, message: "Swap SDK is outdated!" }, USDC), "Paused. You can still deposit on Sui. Code: bridge_paused.");
  assert.equal(read({ code: "AMOUNT_TOO_SMALL", data: { minAmountIn: 0.05 } }, USDC), "Minimum is 0.05\u00a0USDC. Code: bridge_amount_too_small.");
  assert.equal(read({ code: "AMOUNT_TOO_LARGE", data: { maxAmountIn: 300 } }, USDC), "Maximum is 300\u00a0USDC. Code: bridge_amount_too_large.");
  assert.equal(read({ code: "AMOUNT_TOO_SMALL", message: "Amount too small (min ~0.00043 ETH)", data: { minAmountIn: 0.00043 } }), "Minimum is 0.00043\u00a0ETH. Code: bridge_amount_too_small.");
  assert.equal(read({ code: "BRIDGE_LIMIT_EXCEEDED", message: "CCTP does not have enough capacity for this amount. Max per swap: 75.94588242742242" }), "Max right now: 75.94\u00a0ETH. Code: bridge_amount_too_large.");
  assert.equal(read({ code: "BRIDGE_LIMIT_EXCEEDED", message: "Over capacity." }), "Try a smaller amount. Code: bridge_amount_too_large.");
  assert.equal(read({ code: "ALLOWANCE_TOO_LOW", message: "Over the fast limit." }), "Try a smaller amount. Code: bridge_amount_too_large.");
  assert.equal(read({ code: "SDK_VERSION_TOO_OLD", message: "Upgrade sdk" }), "Paused. You can still deposit on Sui. Code: bridge_paused.");
  assert.equal(read({ code: "ROUTE_NOT_FOUND" }), "No route for ETH. Choose USDC as the coin to send. Code: bridge_no_route.");
  assert.equal(read({ code: "ROUTE_NOT_FOUND" }, USDC), "No route for USDC. Try another chain. Code: bridge_no_route.");
  assert.equal(read(new TypeError("Failed to fetch")), "Couldn’t get a price. Code: bridge_quote_failed.");
  assert.equal(read(null), "Couldn’t get a price. Code: bridge_quote_failed.");
  assert.match(read({ code: "TOKEN_NOT_FOUND" }), /Mayan doesn’t support ETH on Base/);
  assert.match(read({ code: "BRIDGE_SLIPPAGE_LIMIT" }), /within 5% slippage/);
  assert.match(read({ code: "ROUTE_NOT_FOUND", message: "aggregator error: no route: liquidity unavailable" }), /No liquidity at this amount/);
  assert.equal(read({ code: "ROUTE_NOT_FOUND", message: "aggregator error: http error: routes status 400 Bad Request" }), read(null));
  assert.equal(read({ code: "UNKNOWN", data: { minAmountIn: 1 } }), read(null));
  assert.match(read({ code: "AMOUNT_TOO_SMALL" }), /Try a larger amount/);
  assert.match(read({ code: "AMOUNT_TOO_LARGE" }), /Try a smaller amount/);
  for (const minAmountIn of [52, 100, -1, 0, NaN, Infinity, null]) {
    assert.match(quoteErrorText({ code: "AMOUNT_TOO_SMALL", data: { minAmountIn } }, base, USDC, "100000000"), /Try a larger amount/);
  }
  assert.match(quoteErrorText({ code: "AMOUNT_TOO_LARGE", data: { maxAmountIn: 120 } }, base, USDC, "100000000"), /Try a smaller amount/);
});

const READY: ActionInput = {
  paused: false,
  signedIn: true,
  blastAddress: `0x${"ab".repeat(32)}`,
  sourceConnected: true,
  wrongChain: false,
  atoms: 1n,
  balanceReady: true,
  insufficient: false,
  quoting: false,
  quoteFailed: false,
  hasQuote: true,
  busy: false,
  needsApproval: false,
  rateChanged: false,
};

test("the one button names the next step, in order", () => {
  const cases: [Partial<ActionInput>, string, string | null, boolean][] = [
    [{ paused: true, signedIn: false }, "Bridge", null, true],
    [{ signedIn: false, sourceConnected: false }, "Sign in", null, false],
    [{ blastAddress: null }, "Bridge", "Getting your Blast wallet ready…", true],
    [{ sourceConnected: false, atoms: null }, "Connect Base wallet", null, false],
    [{ wrongChain: true }, "Switch to Base", null, false],
    [{ evmUnconfirmed: true, atoms: null }, "I checked, start over", null, false],
    [{ evmUnconfirmed: true, wrongChain: true }, "I checked, start over", null, false],
    [{ evmUnconfirmed: true, busy: true }, "Bridge", null, true],
    [{ atoms: null }, "Bridge", "Enter an amount.", true],
    [{ balanceReady: false }, "Bridge", null, true],
    [{ insufficient: true }, "Bridge", "Not enough USDC.", true],
    [{ busy: true, needsApproval: true }, "Bridge", null, true],
    [{ quoting: true }, "Bridge", null, true],
    [{ hasQuote: false }, "Bridge", null, true],
    [{ hasQuote: false, quoteFailed: true }, "Try again", null, false],
    [{ quoteFailed: true, quoting: true }, "Bridge", null, true],
    [{ needsApproval: true }, "Approve USDC", null, false],
    [{ rateChanged: true }, "Bridge at new rate", null, false],
    [{}, "Bridge", null, false],
  ];
  for (const [change, label, reason, disabled] of cases) {
    const action = bridgeAction({ ...READY, ...change });
    assert.equal(actionLabel(action, CHAINS.base, USDC), label, JSON.stringify(change));
    assert.equal(actionReason(action, USDC)?.text ?? null, reason, JSON.stringify(change));
    assert.equal(actionDisabled(action), disabled, label);
  }
});

test("the button spins only while something is on its way, never after Mayan refuses an amount", () => {
  const waits = (change: Partial<ActionInput>, balanceFailed = false) => actionPending(bridgeAction({ ...READY, ...change }), balanceFailed);
  assert.equal(waits({ blastAddress: null }), "Loading your account");
  assert.equal(waits({ balanceReady: false }), "Loading your balance");
  assert.equal(waits({ balanceReady: false }, true), null, "a failed balance read has its own retry");
  assert.equal(waits({ hasQuote: false }), "Getting a price");
  assert.equal(waits({ hasQuote: false, quoteRefused: true }), null);
  assert.equal(actionDisabled(bridgeAction({ ...READY, hasQuote: false, quoteRefused: true })), true);
  assert.equal(waits({ hasQuote: false, quoteRefused: true, quoting: true }), "Getting a price", "a changed amount asks again");
});

test("every chain and coin logo is a file the app serves", () => {
  const logos = [...Object.values(CHAINS).flatMap((chain) => [chain.logo, ...chain.tokens.map((token) => token.logo)]), ...DESTINATIONS.map((token) => token.logo)];
  for (const logo of new Set(logos)) assert.ok(logo && existsSync(new URL(`../../../../public${logo}`, import.meta.url)), logo ?? undefined);
});

test("the analytics band is coarse and marks amounts near the BLINK cap", () => {
  assert.deepEqual([undefined, 2, 20, 120, 299].map(usdBand), ["unknown", "<10", "10-100", "100-250", "250+"]);
});

test("the balance line cuts to six places, never rounds up, and never shows a held coin as zero", () => {
  assert.equal(bridgeBalanceText(4_612_654_423_117_055_599n, 18), "4.612654");
  assert.equal(bridgeBalanceText(25_416_101_600_513_364_934_679n, 18), "25,416.1");
  assert.equal(bridgeBalanceText(9_300_003_431_671n, 6), "9.3M");
  assert.equal(bridgeBalanceText(1_999_999_999_999n, 6), "1.99M", "millions are cut too");
  assert.equal(bridgeBalanceText(1_000_000_000_000n, 6), "1M", "the short form starts at one million exactly");
  assert.equal(bridgeBalanceText(1_000_000_000n, 6), "1,000", "grouping starts at one thousand exactly");
  assert.equal(bridgeBalanceText(500_000_000n, 18), "0.0000000005");
  assert.equal(bridgeBalanceText(0n, 18), "0");
});
