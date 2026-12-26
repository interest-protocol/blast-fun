import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NO_PAYMENT } from "../../../../test/fixtures/launchpad/trade/no-payment.ts";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";

import { CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { ActionState, FreshReview } from "../transaction/action-machine";
import type { ActionController } from "../transaction/controller";
import { LaunchpadSignerProvider } from "../transaction/LaunchpadSignerProvider";
import type { CurvePayment } from "./CurvePayment";
import { TradeRail, type KnownCoin } from "./TradeRail";
import { amountPicks, DEFAULT_PERCENTS } from "#web/components/blast-ui/preset-prefs.ts";
import { pickedTradePreset, tradePresetAmount } from "./trade-display.ts";
import type { CurveTradeInput } from "./curve-adapter";

const input: CurveTradeInput = { launchId: "0x1", direction: "buy", amount: "10", slippageBps: 100n };
const editing: ActionState<CurveTradeInput> = { phase: "editing", input, attempt: 0, notice: null };
const asset = { symbol: "TOAD", decimals: 6, quote: { coinType: CREATE_TEST_SUI_QUOTE_TYPE, decimals: 9, symbol: "TEST_SUI", iconUrl: null } };

function frozen(state: ActionState<CurveTradeInput>): ActionController<CurveTradeInput> {
  return {
    getState: () => state, subscribe: () => () => {}, onInvalidate: () => () => {},
    edit() {}, submit() {}, chooseSigner() {}, cancel() {}, approve() {}, recheck() {}, acknowledge() {},
  };
}

function render(state = editing, options: { reading?: boolean; problem?: string; asset?: (typeof asset & { coinType?: string; iconUrl?: string | null }) | null; coin?: KnownCoin; direction?: "buy" | "sell"; payment?: Partial<CurvePayment>; estimate?: { receive: string; minimum: string; detail: string; minimumAtomic?: bigint } } = {}) {
  let bridges = 0;
  const session = {
    controllers: { buy: frozen(state), sell: frozen({ ...editing, input: { ...input, direction: "sell" } }) },
    direction: options.direction ?? "buy", setDirection() {}, balances: { quote: 20_000_000_000n, meme: 15_000_000n }, refresh() {}, rereadBalances() {},
  };
  const html = renderToStaticMarkup(<AppRouterContext value={{} as never}><LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => void (bridges += 1)}>
    <TradeRail session={session} asset={options.asset === undefined ? asset : options.asset} coin={options.coin} ready={!options.reading && !options.problem} reading={!!options.reading} problem={options.problem ?? null} estimate={() => options.estimate ?? null} payment={{ ...NO_PAYMENT, ...options.payment }} />
  </LaunchpadSignerProvider></AppRouterContext>);
  return { html, text: html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " "), bridges };
}

/** The main button: its words, whether a press does nothing, and whether it says something is on its way. */
function main(html: string) {
  const [, attributes, inside] = html.match(/<button([^>]*data-trade=""[^>]*)>(.*?)<\/button>/)!;
  return { words: inside!.replace(/<[^>]*>/g, ""), off: /aria-disabled="true"/.test(attributes!), busy: /aria-busy="true"/.test(attributes!) };
}

test("the coin trade rail uses quote marks, exact balances and shared controls without initializing wallets", () => {
  const { html, text, bridges } = render(editing, { estimate: { receive: "1 TOAD", minimum: "1 TOAD", detail: "", minimumAtomic: 1_000_000n } });
  assert.match(text, /Buy Sell/);
  assert.match(text, /You pay Balance 20 TSUI/);
  assert.match(html, /<button [^>]*aria-label="Copy full balance: 20 TEST_SUI"[^>]*>20<\/button><\/span>\u00a0<span class="ticker">TSUI<\/span>/);
  assert.equal([...html.matchAll(/data-trade-coin=""/g)].length, 2, "the pay coin and the coin bought each show their mark");
  assert.match(text, /TSUI/);
  assert.doesNotMatch(text, /TEST_SUI|\bSUI\b|\bUSDC\b/);
  assert.match(html, /aria-label="Trade direction"/);
  assert.match(text, /Max slippage 0\.5% 1% 2%/);
  assert.match(html, /<[^>]*?(?=[^>]*aria-label="Max slippage")(?=[^>]*role="radiogroup")/);
  assert.match(text, /Buy 1 TOAD/);
  assert.equal(bridges, 0);
});

test("the selected slippage percentage reflects a nonstandard prefill", () => {
  for (const slippageBps of [300n, 500n]) {
    const { html } = render({ ...editing, input: { ...input, slippageBps } });
    const checked = [...html.matchAll(/<button[^>]*aria-checked="true"[^>]*>([^<]*)<\/button>/g)];
    assert.deepEqual(checked.map(match => match[1]), [String(slippageBps / 100n) + "%"]);
  }
});

test("a copied TEST_SUI ticker does not receive the canonical quote alias", () => {
  const copied = { ...asset, quote: { ...asset.quote, coinType: "0x123::copy::TEST_SUI" } };
  const shown = render(editing, { asset: copied });
  assert.match(shown.text, /TEST_SUI/);
  assert.doesNotMatch(shown.text, /TSUI/);
});

test("the payment selector sits on the amount's own row and replaces the static unit", () => {
  const { html } = render(editing, { payment: { control: <DisclosureButton aria-label="Pay with TEST_SUI">TEST_SUI</DisclosureButton> } });
  const field = html.slice(html.indexOf('data-trade-panel="pay"'), html.indexOf('data-trade-panel="receive"'));
  assert.ok(field);
  assert.match(field, /<input/);
  assert.match(field, /aria-label="Pay with TEST_SUI"/);
  assert.doesNotMatch(field.slice(field.indexOf('<div class="amtRow"')), /aria-label="TEST_SUI"/);
});

test("routed payment balance never falls back to the curve's own quote balance", () => {
  const loading = render(editing, { payment: { payBalance: { status: "loading" } } });
  assert.match(loading.html, /aria-label="Checking balance"/);
  assert.match(loading.html, /<button[^>]*disabled=""[^>]*>Max<\/button>/);
  assert.doesNotMatch(loading.text, /Balance 20 TSUI/);
  const unavailable = render(editing, { payment: { payBalance: { status: "unavailable", retry() {} } } });
  assert.match(unavailable.text, /You pay (?:Connect|Sign in)|Balance is unavailable|see your balance/);
  assert.doesNotMatch(unavailable.text, /Balance 20 TSUI/);
  const none = render(editing, { payment: { payBalance: { status: "ready", atoms: 0n } } });
  assert.match(none.text, /Balance 0 TSUI/);
  assert.match(none.html, /<button[^>]*disabled=""[^>]*>Max<\/button>/, "nothing to pick a share of");
  assert.doesNotMatch(none.html, /<button(?=[^>]*aria-label="Edit percents")[^>]*disabled=""/, "the percents can still be set");
});

test("while the coin is read the button keeps its verb; a failed read stands on it, with its reason above", () => {
  for (const direction of ["buy", "sell"] as const) {
    const reading = render(editing, { reading: true, direction });
    assert.deepEqual(main(reading.html), { words: direction === "buy" ? "Buy TOAD" : "Sell 10 TOAD", off: true, busy: true });
    assert.match(reading.html, /role="status">Reading the coin</);
  }
  const failed = render(editing, { problem: "The node did not answer." });
  assert.match(failed.text, /The node did not answer\. .*Trading didn’t load\. Try again/);
  assert.deepEqual(main(failed.html), { words: "Trading didn’t load. Try again", off: false, busy: false });
});

test("choosing a signer stays explicit and an ambiguous buy prevents selling", () => {
  const choosing = render({ phase: "choosing-signer", input, attempt: 1 });
  assert.match(choosing.text, /Connect Sui wallet Continue with Blast wallet Cancel/);
  assert.equal(choosing.bridges, 0);
  const state = { phase: "ambiguous", input, attempt: 1, digest: "fixture-digest", reason: "submission-unknown", message: "Check the submitted transaction." } as ActionState<CurveTradeInput>;
  const ambiguous = render(state);
  assert.deepEqual(main(ambiguous.html), { words: "Checking your last buy", off: true, busy: true });
  assert.doesNotMatch(ambiguous.text, /Review buy|Buy and sign/);
  const sell = render(state, { direction: "sell" });
  assert.deepEqual(main(sell.html), { words: "Checking your last buy", off: true, busy: true });
});


test("quote marks preserve meme symbols that contain the quote symbol", () => {
  const collision = { ...asset, symbol: "SUICAT", quote: { ...asset.quote, coinType: CREATE_SUI_QUOTE_TYPE, symbol: "SUI" } };
  const state: ActionState<CurveTradeInput> = { input, attempt: 0, phase: "review", changes: [], review: { id: "fixture", signer: { kind: "wallet", address: "0x1", chain: "sui:mainnet" }, deploymentFingerprint: "fixture", transactionBytes: new Uint8Array(), facts: [
    { key: "trade", label: "Trade", value: "Buy SUICAT with SUI" },
    { key: "balance-quote", label: "Your SUI balance", value: "100 SUI" },
    { key: "amount-out", label: "You receive", value: "20 SUICAT" },
  ] } };
  const rendered = render(state, { asset: collision, estimate: { receive: "20 SUICAT", minimum: "19 SUICAT", detail: "Curve fees 0.1 SUI", minimumAtomic: 19000000n } });
  assert.equal(main(rendered.html).words, "Trade updated. Confirm buy");
  assert.doesNotMatch(rendered.text, /Your quote balance|20 SUICAT/);
  assert.match(rendered.text, /\bSUI\b/);
  const chips = [...rendered.html.matchAll(/data-trade-coin=""[^]*?class="[^"]*ticker[^"]*">([^<]+)</g)].map((match) => match[1]);
  assert.deepEqual(chips, ["SUI", "SUICAT"], "the pay chip names the quote, the receive chip keeps the whole meme symbol");
});


test("curve actions keep the primary button while checking and awaiting the wallet", () => {
  assert.match(render().text, / Buy /);
  assert.doesNotMatch(render().text, /Review buy/);
  for (const phase of ["preflighting", "signing", "reconciling"] as const) {
    const { html } = render({ ...editing, phase, review: { signer: { kind: "privy" } } } as unknown as ActionState<CurveTradeInput>);
    assert.deepEqual(main(html), { words: "Buying…", off: true, busy: true }, phase);
  }
  const outside = render({ ...editing, phase: "signing", review: { signer: { kind: "wallet" } } } as unknown as ActionState<CurveTradeInput>);
  assert.equal(main(outside.html).words, "Confirm in your wallet…", "a wallet with its own window says where to look");
});


test("a curve receipt stays compact, leaves an empty amount ready to type, and a blocked quote offers a refresh", () => {
  const done: ActionState<CurveTradeInput> = { ...editing, input: { ...input, amount: "" }, phase: "succeeded", review: {} as FreshReview, digest: "fixture-digest", explorerUrl: "https://suiscan.xyz/mainnet/tx/fixture-digest" };
  const { html, text } = render(done);
  assert.match(text, /Buy confirmed\./);
  assert.doesNotMatch(text, /Trade again/);
  assert.match(html, /aria-label="View transaction"/);
  const field = html.match(/<input[^>]*id="[^"]*-amount"[^>]*>/)?.[0] ?? "";
  assert.match(field, /value=""/);
  assert.doesNotMatch(field, /disabled/, "the next amount can be typed straight away");
  assert.equal(main(html).words, "Enter an amount");
  assert.doesNotMatch(text, /Transaction details are still loading|Blast deployment/);
  const blocked: ActionState<CurveTradeInput> = { ...editing, phase: "blocked", block: { stage: "preview", code: "ineligible", message: "The price moved.", details: [] } };
  assert.match(render(blocked).text, /The price moved\. .*Refresh and try again/);
});


test("live curves show the shared compact amount panels and output-only buy label", () => {
  const { html, text } = render(editing, { estimate: { receive: "2,380.123456 TOAD", minimum: "2,356.322221 TOAD", detail: "Curve fees 0.1 TEST_SUI", minimumAtomic: 2356322221n } });
  assert.match(html, /swapDialog/);
  assert.match(text, /You get/);
  assert.deepEqual(main(html), { words: "Buy 2,380.12 TOAD", off: false, busy: false });
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(text, /Buy .* with|Estimated receive/);
});

test("live curve selling names the sold amount, not the quote receive amount", () => {
  const { html } = render(editing, { direction: "sell", estimate: { receive: "0.3 TEST_SUI", minimum: "0.297 TEST_SUI", detail: "Curve fees 0.1 TEST_SUI", minimumAtomic: 297000000n } });
  assert.equal(main(html).words, "Sell 10 TOAD");
  assert.doesNotMatch(html, />Sell 0.3/);
});


test("curve amount presets floor fractional atoms and preserve exact Max and tiny balances", () => {
  assert.equal(tradePresetAmount("25", 412380000000n, 9), "103.095");
  assert.equal(tradePresetAmount("max", 123456789123456789n, 9), "123,456,789.123456789");
  assert.equal(tradePresetAmount("50", 2n, 9), "0.000000001");
});

test("the picked share stays marked while the field holds its amount, and only then", () => {
  const balance = 5_000_000_000_000n;
  for (const percents of [[25, 50, 75], [10, 33, 90]] as const) {
    for (const pick of amountPicks(percents)) assert.equal(pickedTradePreset(tradePresetAmount(pick, balance, 9), balance, 9, percents), pick);
  }
  for (const typed of ["1250", "1250.00"]) assert.equal(pickedTradePreset(typed, balance, 9, DEFAULT_PERCENTS), "25");
  // 12,50 is refused by the trade, and two atoms make 50% and 75% the same amount.
  assert.equal(pickedTradePreset("0.000000001", 2n, 9, DEFAULT_PERCENTS), null);
  for (const typed of ["", "0", "1,251", "12,50"]) assert.equal(pickedTradePreset(typed, balance, 9, DEFAULT_PERCENTS), null);
  assert.equal(pickedTradePreset("0", 0n, 9, DEFAULT_PERCENTS), null);
  assert.equal(pickedTradePreset("1,250", null, 9, DEFAULT_PERCENTS), null);
});

test("both amounts show their coin as a mark beside its ticker, on Buy and on Sell", () => {
  const pictured = { ...asset, coinType: "0x2::toad::TOAD", iconUrl: "https://cdn.example/toad.png" };
  const fields = (html: string) => [html.slice(0, html.indexOf('data-trade-panel="receive"')), html.slice(html.indexOf('data-trade-panel="receive"'))];
  const chip = /data-trade-coin=""[^]*?class="[^"]*ticker[^"]*">[^<]+</;
  const [, gets] = fields(render(editing, { asset: pictured }).html);
  assert.match(gets.match(chip)?.[0] ?? "", /src="https:\/\/cdn\.example\/toad\.png"[^]*>TOAD</);
  const [sells, receives] = fields(render(editing, { asset: pictured, direction: "sell" }).html);
  assert.match(sells.match(chip)?.[0] ?? "", /src="https:\/\/cdn\.example\/toad\.png"[^]*>TOAD</);
  assert.match(receives.match(chip)?.[0] ?? "", /data-coin-mark[^]*>TSUI</);
  const [unpictured] = fields(render(editing, { asset: { ...asset, coinType: "0x2::toad::TOAD" }, direction: "sell" }).html);
  assert.match(unpictured.match(chip)?.[0] ?? "", /data-generated[^]*>TOAD</);
});

test("before the route read lands, the page's own coin names the field and the action", () => {
  const coin = { coinType: "0x2::toad::TOAD", symbol: "TOAD", iconUrl: "https://cdn.example/toad.png" };
  const { html } = render(editing, { asset: null, coin, reading: true });
  const gets = html.slice(html.indexOf('data-trade-panel="receive"'));
  assert.match(gets, /data-trade-coin=""[^]*?src="https:\/\/cdn\.example\/toad\.png"[^]*?>TOAD</);
  assert.equal(main(html).words, "Buy TOAD");
  const sells = render(editing, { asset: null, coin, reading: true, direction: "sell" }).html;
  assert.match(sells.slice(0, sells.indexOf('data-trade-panel="receive"')), /data-trade-coin=""[^]*?>TOAD</);
});

test("Buy and Sell draw the same rows, so switching sides never moves the button", () => {
  const rows = (html: string) => [...html.matchAll(/<(?:dt|button)[^>]*>([^<]*)</g)].length;
  const buy = render(editing);
  const sell = render(editing, { direction: "sell" });
  assert.equal(rows(buy.html), rows(sell.html));
  assert.match(sell.text, /You get Balance 20 TSUI .* TSUI You get at least/, "a curve sell receives the quote, named as the card names it");
});

test("a typed amount fills rows that were there already, on Buy and on Sell", () => {
  const labels = (html: string) => [...html.matchAll(/<dt>([^<]*)</g)].map(([, label]) => label);
  const estimate = { receive: "1 TOAD", minimum: "1 TOAD", detail: "0.1 TEST_SUI", minimumAtomic: 1_000_000n };
  const [buy, sell] = [labels(render(editing).html), labels(render(editing, { direction: "sell" }).html)];
  assert.deepEqual([buy.slice(-2), sell.slice(-2)], [["Bonded after buy", "Refund"], ["Burned", "Burn rate"]]);
  assert.deepEqual(labels(render(editing, { estimate }).html), buy);
  assert.deepEqual(labels(render(editing, { direction: "sell", estimate }).html), sell);
});
