import assert from "node:assert/strict";
import test from "node:test";

import type { SocialTradeQuote } from "@blast/core/modules/social/contracts/trades.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { SUI_FEE_RESERVE_ATOMS, type WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { curveBuyOf, decodeTradeAction, encodeTradeAction } from "#web/components/social/coins/swap-model.ts";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { missingPayCoinText, paymentBlock, paymentFunding, prefilledPayment, railPayBalance, routableBalance, selectedCurvePayment, usePrefilledPayCoin, type CurvePayPrefill } from "./CurvePayment";
import type { CurveTradeInput } from "./curve-adapter";

const quote = { min_out: "123" } as SocialTradeQuote;

test("a routed payment above the balance is still priced from the refused quote", () => {
  assert.equal(paymentFunding(true, "insufficient-balance", quote), "123");
  assert.equal(paymentFunding(true, "ready", quote), "123");
  for (const status of ["idle", "quoting", "temporary-error", "expired", "no-route"] as const) {
    assert.equal(paymentFunding(true, status, quote), null, status);
  }
  assert.equal(paymentFunding(true, "insufficient-balance", null), null);
  assert.equal(paymentFunding(false, "insufficient-balance", quote), undefined, "unrouted pays with the typed amount");
});

const DEEP = "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP";
const view = (coinType: string, symbol: string, decimals: number, atoms = 0n): WalletCoinView => ({
  key: symbol === "SUI" || symbol === "USDC" ? symbol.toLowerCase() : coinType, coinType, symbol, name: symbol, decimals, atoms,
  amount: 0, price: 1, value: null, iconUrl: null, round: true, presale: null,
});
const usdcQuote = view(USDC_COIN_TYPE, "USDC", 6);
const sui = view(SUI_COIN_TYPE, "SUI", 9, 3_000_000_000n);
const deep = view(DEEP, "DEEP", 6, 900_000_000n);

test("Buy pays with the person's pick first, then the routed default, then the curve's quote coin", () => {
  assert.equal(selectedCurvePayment(usdcQuote, null, null), usdcQuote);
  assert.equal(selectedCurvePayment(usdcQuote, null, sui), sui, "the quote coin is short: the routed default");
  assert.equal(selectedCurvePayment(usdcQuote, deep, sui), deep, "a pick always wins");
  assert.equal(selectedCurvePayment(usdcQuote, view(USDC_COIN_TYPE, "USDC", 6, 9n), sui), usdcQuote, "picking the quote coin pays it directly");
  assert.equal(selectedCurvePayment(null, deep, sui), null);
});

test("Home's ⚡ review on a curve coin opens Buy on the coin it names, with no amount", () => {
  const coin = { coin_type: "0x" + "a".repeat(64) + "::frog::FROG", symbol: "FROG", name: "Frog", decimals: 6, icon_url: null, usd_price: null, presale_id: null, launch_id: "0xlaunch" };
  const buy = curveBuyOf(decodeTradeAction(encodeTradeAction({ side: "buy", coin, payKey: DEEP, slippageBps: 200 })))!;
  assert.equal(buy.payKey, DEEP);
  assert.equal(buy.amount, undefined);
  const opened = prefilledPayment({ payKey: buy.payKey!, amount: buy.amount, seq: 1 }, [sui, deep])!;
  assert.equal(opened.coin, deep);
  assert.equal(opened.amount, "", "no amount is prefilled");
  assert.equal(selectedCurvePayment(usdcQuote, opened.coin, sui), deep, "selected over the routed default");
  assert.equal(prefilledPayment({ payKey: DEEP, seq: 2 }, [sui]), null, "a coin the wallet no longer holds leaves the quote coin");
  assert.equal(prefilledPayment({ payKey: "sui", amount: "4.5", seq: 3 }, [sui, deep])?.amount, "4.5");
});

test("a routed SUI payment keeps the gas reserve", () => {
  assert.equal(routableBalance(SUI_COIN_TYPE, 1_000_000_000n), 1_000_000_000n - SUI_FEE_RESERVE_ATOMS);
  assert.equal(routableBalance(SUI_COIN_TYPE, SUI_FEE_RESERVE_ATOMS), 0n);
  assert.equal(routableBalance(DEEP, 5n), 5n);
  // Max and the over-balance warning use what may pay.
  assert.deepEqual(railPayBalance({ status: "ready", atoms: 1_000_000_000n }, SUI_COIN_TYPE), { status: "ready", atoms: 980_000_000n });
  assert.deepEqual(railPayBalance({ status: "ready", atoms: 5n }, DEEP), { status: "ready", atoms: 5n });
  assert.deepEqual(railPayBalance({ status: "loading" }, SUI_COIN_TYPE), { status: "loading" });
});

test("the button says why a payment in another coin cannot go through, and each press only reads or opens", () => {
  const calls: string[] = [];
  const paths = { refresh: () => void calls.push("refresh"), reread: () => void calls.push("reread"), pickCoin: () => void calls.push("pick") };
  const block = (over: Partial<Parameters<typeof paymentBlock>[0]>) =>
    paymentBlock({ status: "ready", quote: null, selected: sui, balance: { status: "ready", atoms: 1_000_000_000n }, needed: 1n, ...over }, paths);
  const press = (over: Parameters<typeof block>[0]) => {
    const { reason, fix, goTo } = block(over)!;
    (fix ?? goTo)!();
    return [reason, calls.pop()];
  };
  assert.equal(block({}), null);
  for (const status of ["idle", "quoting"] as const) assert.equal(block({ status, needed: 0n }), null, status);
  assert.deepEqual(press({ needed: 980_000_001n }), ["Keep 0.02\u00a0SUI for the network fee", "reread"], "the wallet covers it, the fee does not fit");
  assert.deepEqual(press({ needed: 1_000_000_001n }), ["Not enough SUI", "reread"]);
  assert.equal(block({ needed: 980_000_000n }), null, "all that may pay");
  assert.deepEqual(press({ selected: deep, status: "insufficient-balance", balance: { status: "loading" } }), ["Not enough DEEP", "reread"]);
  const gas = { balance_failure: { reason: "gas", coin_type: SUI_COIN_TYPE, required_atoms: "2", available_atoms: "1" } } as const;
  assert.deepEqual(press({ selected: deep, status: "insufficient-balance", quote: gas }), ["Not enough SUI for the network fee", "refresh"]);
  assert.deepEqual(press({ selected: deep, status: "no-route" }), ["Can’t pay with DEEP. Pick another coin", "pick"]);
  assert.deepEqual(press({ status: "temporary-error" }), ["Price didn’t load. Try again", "refresh"]);
  assert.deepEqual(press({ status: "expired" }), ["Get a new price", "refresh"]);
  assert.deepEqual(press({ balance: { status: "unavailable", retry: () => void calls.push("balance") } }), ["Balance couldn’t load. Try again", "balance"]);
  assert.equal(block({ balance: { status: "unavailable", retry: null } }), null, "nothing to read again");
});

test("Home's pay coin: pending while the wallet reads, then picked, then its amount entered; a missing coin is said with its figure", async () => {
  const dom = new JSDOM('<div id="mount"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.getElementById("mount")!);
  let input: CurveTradeInput = { launchId: "0xlaunch", direction: "buy", amount: "9", slippageBps: 100n };
  const buy = { getState: () => ({ phase: "editing", input }) as never, edit: (next: CurveTradeInput) => { input = next; } };
  const picks: (string | null)[] = [];
  let retried = 0;
  let notice = "";
  let retry: (() => void) | undefined;
  let dismiss = () => {};
  function Subject({ prefill, status, coins }: Readonly<{ prefill: CurvePayPrefill; status: "loading" | "ready" | "error"; coins: readonly WalletCoinView[] }>) {
    const result = usePrefilledPayCoin(buy, prefill, usdcQuote, { status, coins, message: status === "error" ? "Your wallet could not load." : undefined, retry: () => { retried += 1; } }, coin => picks.push(coin?.symbol ?? null), input.amount);
    notice = result.notice?.text ?? "";
    dismiss = result.dismiss;
    retry = result.notice?.retry;
    return <output>{result.pending ? "pending" : "settled"}</output>;
  }
  const shown = () => document.querySelector("output")!.textContent;
  const render = async (prefill: CurvePayPrefill, status: "loading" | "ready" | "error", coins: readonly WalletCoinView[] = []) => {
    await act(async () => root.render(<Subject prefill={prefill} status={status} coins={coins} />));
  };
  try {
    await render({ payKey: DEEP, seq: 1 }, "loading");
    assert.equal(shown(), "pending");
    assert.deepEqual(picks, []);
    assert.equal(input.amount, "9", "nothing changes before the coin is known");
    await render({ payKey: DEEP, seq: 1 }, "ready", [sui, deep]);
    assert.equal(shown(), "settled");
    assert.deepEqual(picks, ["DEEP"]);
    assert.equal(input.amount, "", "no amount: the old one is cleared, never read in DEEP");
    await render({ payKey: DEEP, seq: 2 }, "error");
    assert.equal(shown(), "pending");
    assert.equal(notice, "Your wallet could not load.");
    retry?.();
    assert.equal(retried, 1, "the error offers Try again");
    await render({ payKey: DEEP, seq: 2 }, "ready", [sui]);
    assert.equal(notice, missingPayCoinText(DEEP));
    assert.match(notice, /^DEEP is no longer in your wallet \(0 DEEP held\)/);
    await render({ payKey: DEEP, seq: 2 }, "ready", [sui]);
    assert.equal(input.amount, "");
    assert.equal(notice, missingPayCoinText(DEEP), "the words stay until something is typed");
    input = { ...input, amount: "5" };
    await render({ payKey: DEEP, seq: 2 }, "ready", [sui]);
    assert.equal(notice, "", "the first amount typed clears the words, so Buy's own notes show");
    await render({ seq: 3 }, "ready", [sui]);
    assert.deepEqual(picks.at(-1), null, "a press with neither amount nor coin drops the earlier pick");
    assert.equal(notice, "");
    // A coin picked by hand while Home's coin is still being found wins.
    await render({ payKey: DEEP, seq: 4 }, "loading");
    assert.equal(shown(), "pending");
    const before = picks.length;
    await act(async () => dismiss());
    assert.equal(shown(), "settled", "the hand pick ends the wait");
    await render({ payKey: DEEP, seq: 4 }, "ready", [sui, deep]);
    assert.equal(picks.length, before, "Home's coin, found later, does not replace the hand pick");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
