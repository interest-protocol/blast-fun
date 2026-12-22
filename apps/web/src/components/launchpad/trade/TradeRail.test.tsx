import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { DisclosureButton } from "#web/components/blast-ui/Button.tsx";
import type { WalletCoinBalance } from "#web/components/social/coins/use-wallet-coin-balance.ts";

import { CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { ActionState, FreshReview } from "../transaction/action-machine";
import type { ActionController } from "../transaction/controller";
import { LaunchpadSignerProvider } from "../transaction/LaunchpadSignerProvider";
import { TradeRail, type KnownCoin } from "./TradeRail";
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

function render(state = editing, options: { reading?: boolean; problem?: string; asset?: (typeof asset & { coinType?: string; iconUrl?: string | null }) | null; coin?: KnownCoin; direction?: "buy" | "sell"; price?: string; paymentControl?: ReactNode; paymentHeld?: ReactNode; payBalance?: WalletCoinBalance; estimate?: { receive: string; minimum: string; detail: string; minimumAtomic?: bigint } } = {}) {
  let bridges = 0;
  const session = {
    controllers: { buy: frozen(state), sell: frozen({ ...editing, input: { ...input, direction: "sell" } }) },
    direction: options.direction ?? "buy", setDirection() {}, balances: { quote: 20_000_000_000n, meme: 15_000_000n }, refresh() {},
  };
  const html = renderToStaticMarkup(<LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => void (bridges += 1)}>
    <TradeRail session={session} asset={options.asset === undefined ? asset : options.asset} coin={options.coin} ready={!options.reading && !options.problem} reading={!!options.reading} problem={options.problem ?? null} price={options.price} estimate={() => options.estimate ?? null} paymentControl={options.paymentControl} paymentHeld={options.paymentHeld} payBalance={options.payBalance} receipt={() => null} />
  </LaunchpadSignerProvider>);
  return { html, text: html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " "), bridges };
}

test("the coin trade rail uses quote marks, exact balances and shared controls without initializing wallets", () => {
  const { html, text, bridges } = render();
  assert.match(text, /Buy Sell/);
  assert.match(text, /You pay Balance 20 TSUI/);
  assert.match(html, /<button [^>]*aria-label="Copy full balance: 20 TEST_SUI"[^>]*>20<\/button><\/span>\u00a0<span class="ticker">TSUI<\/span>/);
  assert.equal([...html.matchAll(/data-trade-coin=""/g)].length, 2, "the pay coin and the coin bought each show their mark");
  assert.match(text, /TSUI/);
  assert.doesNotMatch(text, /TEST_SUI|\bSUI\b|\bUSDC\b/);
  assert.match(html, /aria-label="Trade direction"/);
  assert.match(text, /Max slippage 0\.5% 1% 2%/);
  assert.match(html, /<[^>]*?(?=[^>]*aria-label="Max slippage")(?=[^>]*role="radiogroup")/);
  assert.match(text, /Buy TOAD/);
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
  const { html } = render(editing, { paymentControl: <DisclosureButton aria-label="Pay with TEST_SUI">TEST_SUI</DisclosureButton> });
  const field = html.slice(html.indexOf('data-trade-panel="pay"'), html.indexOf('data-trade-panel="receive"'));
  assert.ok(field);
  assert.match(field, /<input/);
  assert.match(field, /aria-label="Pay with TEST_SUI"/);
  assert.doesNotMatch(field.slice(field.indexOf('<div class="amtRow"')), /aria-label="TEST_SUI"/);
});

test("routed payment balance never falls back to the curve's own quote balance", () => {
  const loading = render(editing, { payBalance: { status: "loading" } });
  assert.match(loading.html, /aria-label="Checking balance"/);
  assert.match(loading.html, /<button[^>]*disabled=""[^>]*>Max<\/button>/);
  assert.doesNotMatch(loading.text, /Balance 20 TSUI/);
  const unavailable = render(editing, { payBalance: { status: "unavailable", retry() {} } });
  assert.match(unavailable.text, /Retry balance/);
  assert.doesNotMatch(unavailable.text, /Balance 20 TSUI/);
  assert.match(render(editing, { payBalance: { status: "ready", atoms: 0n } }).text, /Balance 0 TSUI/);
});

test("loading and failed reads show their recovery states and disable review", () => {
  // The read spins inside the action, at its own size, and draws nothing above the form, so nothing moves when it lands.
  for (const direction of ["buy", "sell"] as const) {
    const reading = render(editing, { reading: true, direction });
    assert.match(reading.html, /<button[^>]*data-trade=""[^>]*disabled=""[^>]*aria-busy="true"[^>]*><span aria-label="Reading trading route" class="indicator action" role="status">/, direction);
    assert.doesNotMatch(reading.html, /class="sr-only"|Checking the trading route/, direction);
  }
  const failed = render(editing, { problem: "The node did not answer." });
  assert.match(failed.text, /Trading couldn't load The node did not answer\. Try again/);
  assert.match(failed.html, /<button[^>]*disabled=""[^>]*><span class="actionLabel">Buy TOAD<\/span>/);
});

test("a subscript-zero pool price keeps its digits and names the quote as the card does", () => {
  const { text } = render(editing, { price: "1 TOAD = 0.0₉246 TEST_SUI" });
  assert.match(text, /Exchange rate 1 TOAD = 0\.0₉246 TSUI/);
  assert.doesNotMatch(text, /TEST_SUI|\$/);
});

test("choosing a signer stays explicit and an ambiguous buy prevents selling", () => {
  const choosing = render({ phase: "choosing-signer", input, attempt: 1 });
  assert.match(choosing.text, /Connect Sui wallet Continue with Blast wallet Cancel/);
  assert.equal(choosing.bridges, 0);
  const state = { phase: "ambiguous", input, attempt: 1, digest: "fixture-digest", reason: "submission-unknown", message: "Check the submitted transaction." } as ActionState<CurveTradeInput>;
  const ambiguous = render(state);
  assert.match(ambiguous.text, /Check transaction/);
  assert.doesNotMatch(ambiguous.text, /Review buy|Buy and sign/);
  const sell = render(state, { direction: "sell" });
  assert.match(sell.text, /A buy is unresolved/);
  assert.match(sell.html, /<button[^>]*disabled=""[^>]*><span class="actionLabel">Sell 10 TOAD<\/span>/);
});


test("quote marks preserve meme symbols that contain the quote symbol", () => {
  const collision = { ...asset, symbol: "SUICAT", quote: { ...asset.quote, coinType: CREATE_SUI_QUOTE_TYPE, symbol: "SUI" } };
  const state: ActionState<CurveTradeInput> = { input, attempt: 0, phase: "review", changes: [], review: { id: "fixture", signer: { kind: "wallet", address: "0x1", chain: "sui:mainnet" }, deploymentFingerprint: "fixture", transactionBytes: new Uint8Array(), facts: [
    { key: "trade", label: "Trade", value: "Buy SUICAT with SUI" },
    { key: "balance-quote", label: "Your SUI balance", value: "100 SUI" },
    { key: "amount-out", label: "You receive", value: "20 SUICAT" },
  ] } };
  const rendered = render(state, { asset: collision });
  assert.match(rendered.text, /Check the updated trade/);
  assert.doesNotMatch(rendered.text, /Your quote balance|20 SUICAT/);
  assert.match(rendered.text, /\bSUI\b/);
  const chips = [...rendered.html.matchAll(/data-trade-coin=""[^]*?class="[^"]*ticker[^"]*">([^<]+)</g)].map((match) => match[1]);
  assert.deepEqual(chips, ["SUI", "SUICAT"], "the pay chip names the quote, the receive chip keeps the whole meme symbol");
});


test("curve actions keep the primary button while checking and awaiting the wallet", () => {
  assert.match(render().text, / Buy /);
  assert.doesNotMatch(render().text, /Review buy/);
  for (const phase of ["preflighting", "signing", "reconciling"] as const) {
    const { html } = render({ ...editing, phase, purpose: "review" } as ActionState<CurveTradeInput>);
    assert.match(html, /<button[^>]*aria-busy="true"/);
    assert.doesNotMatch(html, /<h3>Review/);
  }
});


test("a curve receipt stays compact, leaves an empty amount ready to type, and a blocked quote offers a refresh", () => {
  const done: ActionState<CurveTradeInput> = { ...editing, input: { ...input, amount: "" }, phase: "succeeded", review: {} as FreshReview, digest: "fixture-digest", explorerUrl: "https://suiscan.xyz/mainnet/tx/fixture-digest" };
  const { html, text } = render(done);
  assert.match(text, /Buy confirmed\. Buy TOAD/);
  assert.doesNotMatch(text, /Trade again/);
  assert.match(html, /aria-label="View transaction"/);
  const field = html.match(/<input[^>]*id="[^"]*-amount"[^>]*>/)?.[0] ?? "";
  assert.match(field, /value=""/);
  assert.doesNotMatch(field, /disabled/, "the next amount can be typed straight away");
  assert.match(html, /<button[^>]*disabled=""[^>]*><span class="actionLabel">Buy TOAD<\/span>/, "nothing to buy until an amount is typed");
  assert.doesNotMatch(text, /Transaction details are still loading|Blast deployment/);
  const blocked: ActionState<CurveTradeInput> = { ...editing, phase: "blocked", block: { stage: "preview", code: "ineligible", message: "The price moved.", details: [] } };
  assert.match(render(blocked).text, /The price moved\. Refresh quote/);
});


test("live curves show the shared compact amount panels and output-only buy label", () => {
  const { html, text } = render(editing, { estimate: { receive: "2,380.123456 TOAD", minimum: "2,356.322221 TOAD", detail: "Curve fees 0.1 TEST_SUI", minimumAtomic: 2356322221n } });
  assert.match(html, /swapDialog/);
  assert.match(text, /You get/);
  assert.match(html, /<button[^>]*data-trade=""[^>]*><span class="actionLabel">Buy 2,380.12 TOAD<\/span><\/button>/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(text, /Buy .* with|Estimated receive/);
});

test("live curve selling names the sold amount, not the quote receive amount", () => {
  const { html } = render(editing, { direction: "sell", estimate: { receive: "0.3 TEST_SUI", minimum: "0.297 TEST_SUI", detail: "Curve fees 0.1 TEST_SUI" } });
  assert.match(html, /<button[^>]*data-trade=""[^>]*><span class="actionLabel">Sell 10 TOAD<\/span><\/button>/);
  assert.doesNotMatch(html, />Sell 0.3/);
});


test("curve amount presets floor fractional atoms and preserve exact Max and tiny balances", () => {
  assert.equal(tradePresetAmount("25", 412380000000n, 9), "103.095");
  assert.equal(tradePresetAmount("max", 123456789123456789n, 9), "123,456,789.123456789");
  assert.equal(tradePresetAmount("50", 2n, 9), "0.000000001");
});

test("the picked share stays marked while the field holds its amount, and only then", () => {
  const balance = 5_000_000_000_000n;
  for (const preset of ["25", "50", "75", "max"] as const) assert.equal(pickedTradePreset(tradePresetAmount(preset, balance, 9), balance, 9), preset);
  for (const typed of ["1250", "1250.00"]) assert.equal(pickedTradePreset(typed, balance, 9), "25");
  // 12,50 is refused by the trade, and two atoms make 50% and 75% the same amount.
  assert.equal(pickedTradePreset("0.000000001", 2n, 9), undefined);
  for (const typed of ["", "0", "1,251", "12,50"]) assert.equal(pickedTradePreset(typed, balance, 9), undefined);
  assert.equal(pickedTradePreset("0", 0n, 9), undefined);
  assert.equal(pickedTradePreset("1,250", null, 9), undefined);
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
  assert.match(html, /<span class="actionLabel">Buy TOAD<\/span>/);
  const sells = render(editing, { asset: null, coin, reading: true, direction: "sell" }).html;
  assert.match(sells.slice(0, sells.indexOf('data-trade-panel="receive"')), /data-trade-coin=""[^]*?>TOAD</);
});

test("Buy and Sell draw the same rows, so switching sides never moves the button", () => {
  const rows = (html: string) => [...html.matchAll(/<(?:dt|button)[^>]*>([^<]*)</g)].length;
  const buy = render(editing);
  const sell = render(editing, { direction: "sell" });
  assert.equal(rows(buy.html), rows(sell.html));
  assert.match(sell.text, /You get Balance 20 TSUI .* TSUI Minimum received/, "a curve sell receives the quote, named as the card names it");
});

test("on desktop Sell holds the Buy side's payment notice, unseen and unreachable, so the button stays put", () => {
  const notice = <p role="status">No route from USDC to SUI for this amount.</p>;
  const { html, text } = render(editing, { direction: "sell", paymentHeld: notice });
  const held = html.match(/<div aria-hidden="true" class="[^"]*\bheld\b[^"]*" inert="">(.*?)<\/div>/)?.[1];
  assert.equal(held, '<p role="status">No route from USDC to SUI for this amount.</p>', "held in the rail, hidden and inert");
  assert.ok(html.indexOf("No route from USDC") < html.lastIndexOf("<button"), "above the action, where Buy shows it");
  assert.match(text, /No route from USDC/, "static markup keeps its words; CSS hides them and inert keeps them out of reach");
  assert.doesNotMatch(render(editing, { direction: "sell" }).html, /class="[^"]*\bheld\b[^"]*" inert/, "nothing to hold, no slot");
});
