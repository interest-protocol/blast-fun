import assert from "node:assert/strict";
import test from "node:test";

import type { SocialTradeQuote } from "@blast/core/modules/social/contracts/trades.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { SUI_FEE_RESERVE_ATOMS, type WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { curveBuyOf, decodeTradeAction, encodeTradeAction } from "#web/components/social/coins/swap-model.ts";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { buyNoticeOf, missingPayCoinText, nextBuyNotice, paymentFunding, prefilledPayment, railPayBalance, routableBalance, selectedCurvePayment, shortText, usePrefilledPayCoin, type CurvePayPrefill } from "./CurvePayment";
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

test("Sell holds only a notice Buy draws above its button, with the quote it was drawn from", () => {
  assert.equal(buyNoticeOf(true, false, "idle", null), null, "an idle route draws nothing, so nothing is held");
  assert.equal(buyNoticeOf(true, true, "ready", quote), null, "a ready route sits in the details");
  assert.equal(buyNoticeOf(false, false, "no-route", null), null, "paid directly");
  assert.deepEqual(buyNoticeOf(true, false, "no-route", quote), { status: "no-route", quote });
  const shown = { status: "quoting", quote: null } as const;
  assert.equal(nextBuyNotice(null, true, shown), shown, "Buy's notice is taken");
  assert.equal(nextBuyNotice(shown, false, null), shown, "Sell keeps it");
  assert.equal(nextBuyNotice(shown, true, { status: "quoting", quote }), shown, "same status: the first quote stays, so a fresh quote object never re-renders");
  assert.equal(nextBuyNotice(shown, true, null), null, "Buy's notice gone: nothing held");
  const short = (reason: "input" | "gas") => ({ status: "insufficient-balance", quote: { ...quote, balance_failure: { reason, coin_type: "0x2::sui::SUI", required_atoms: "2", available_atoms: "1" } } }) as const;
  const coinShort = short("input");
  assert.equal(nextBuyNotice(coinShort, true, short("input")), coinShort, "same wording: kept");
  const gasShort = short("gas");
  assert.equal(nextBuyNotice(coinShort, true, gasShort), gasShort, "short of gas instead of the coin: the held copy follows Buy's new wording");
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

test("a routed SUI payment keeps the gas reserve, and its shortfall says the figures", () => {
  assert.equal(routableBalance(SUI_COIN_TYPE, 1_000_000_000n), 1_000_000_000n - SUI_FEE_RESERVE_ATOMS);
  assert.equal(routableBalance(SUI_COIN_TYPE, SUI_FEE_RESERVE_ATOMS), 0n);
  assert.equal(routableBalance(DEEP, 5n), 5n);
  assert.equal(shortText(sui, 1_000_000_000n), "Not enough SUI: up to 0.98\u00a0SUI can pay, 0.02\u00a0SUI stays for gas.");
  // Max and the over-balance warning use what may pay.
  assert.deepEqual(railPayBalance({ status: "ready", atoms: 1_000_000_000n }, SUI_COIN_TYPE), { status: "ready", atoms: 980_000_000n });
  assert.deepEqual(railPayBalance({ status: "ready", atoms: 5n }, DEEP), { status: "ready", atoms: 5n });
  assert.deepEqual(railPayBalance({ status: "loading" }, SUI_COIN_TYPE), { status: "loading" });
  assert.equal(shortText(deep, 5n), "Not enough DEEP for this payment.");
  assert.equal(shortText(sui, null), "Not enough SUI for this payment.");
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
