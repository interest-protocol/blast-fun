import assert from "node:assert/strict";
import { readFileSync } from "#web/test/css-design-px.ts";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CoinSheet, type CoinSheetTrading, type CoinSheetWallet } from "./CoinSheet";
import { sheetWalletFee } from "./swap-model";
import type { CoinScreen } from "./coin-model";
import { FIXTURE_WALLET_ADDRESS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";

/** No quote is asked on the server (effects do not run): a screen shows what it has before any answer. */
const TRADING: CoinSheetTrading = {
  signedIn: true,
  onSignIn: () => undefined,
  requestQuote: () => new Promise(() => undefined),
  listCoins: async () => [],
  trade: async () => ({ status: "failed", message: "That didn’t go through", code: null }),
};

/** Social UI-14: the coins sheet's markup on each screen (the live design's copy), and the states it adds (OA-13, OA-14). */

const READY: CoinSheetWallet = { status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: FIXTURE_COINS };
const text = (html: string) => html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

function render(
  stack: readonly CoinScreen[],
  options: Readonly<{
    wallet?: CoinSheetWallet;
    trading?: CoinSheetTrading;
    inline?: boolean;
  }> = {},
) {
  return renderToStaticMarkup(
    <CoinSheet
      first={stack.at(-1)!}
      inline={options.inline}
      onClose={() => undefined}
      onCopy={() => undefined}
      onRetry={() => undefined}
      open
      session={1}
      trading={options.trading ?? TRADING}
      wallet={options.wallet ?? READY}
    />,
  );
}

test("Deposit shows the full Sui address and the desktop QR code", () => {
  const deposit = render([{ kind: "dep" }]);
  assert.ok(text(deposit).includes(FIXTURE_WALLET_ADDRESS));
  assert.match(text(deposit), /Sui network/);
  assert.match(deposit, /viewBox="0 0 37 37"/);
  assert.match(deposit, /<button(?=[^>]*aria-label="Copy address")[^>]*class="lr2-cp/);
  assert.doesNotMatch(deposit, /aria-label="Search your coins"/);
});

// Fable, 2026-12-24: in a sheet lower than its form the button was the last line, so a message pushed it out of sight.
test("Swap docks its button and its message to the sheet's bottom edge", () => {
  assert.match(render([{ kind: "trade", key: "sui" }]), /<div class="dock"[^>]*><div class="end">(?:(?!<\/section>).)*<button[^>]*data-trade=""/);
});

test("R3-33 (Swap board): the trade screen is the universal swap — You sell, its presets, the flip, You get, the detail, the button", () => {
  const html = render([{ kind: "trade", key: "sui" }]);
  // The board's boxes: the label and balance over the amount and its coin, the dollar value under it.
  // USD estimates stay unavailable until a quote arrives; the button comes before the detail, whose rows start hidden.
  // The ecosystem market link follows the detail (#765).
  assert.match(
    text(html),
    /^Swap You pay Balance 412\.38 SUI SUI 25% 50% 75% Max Edit You get Balance 860 USDC — USDC You get at least — Blast fee — Network fee Paid by Blast Details .*Enter an amount Enter an amount$/,
  );
  // The Buy/Sell segmented control and the old labels are gone.
  assert.doesNotMatch(html, /role="tablist"|Buy or sell|Trading opens soon/);
  assert.match(html, /aria-label="Change sell token \(SUI\)"/);
  assert.match(html, /aria-label="Change receive token \(USDC\)"/);
  assert.match(html, /aria-label="Flip: sell USDC for SUI instead" data-flip="" title="Flip" class="plain swapFlip"/);
  assert.match(html, /<button(?=[^>]* data-trade="")[^>]*><span[^>]*>Enter an amount<\/span><\/button>/, "the off button says why itself");
  // USDC is selectable on the sell side too (R3-33-AC-10).
  assert.match(render([{ kind: "trade", key: "usdc" }]), /aria-label="Change sell token \(USDC\)"/);
});

test("Swap refinements stay on the dialog and its coin picker", () => {
  assert.match(render([{ kind: "trade", key: "usdc" }]), /class="[^"]*swapDialog/);
  assert.match(render([{ kind: "pickt", side: "in" }]), /class="[^"]*swapDialog/);
  assert.doesNotMatch(render([{ kind: "dep" }]), /swapDialog/);
  const inline = render([{ kind: "trade", key: "usdc" }], { inline: true });
  assert.match(inline, /swapDialog/, "inline swaps use the same spacing and typography as the Blast swap sheet");
  assert.match(text(inline), /You get at least — Blast fee — Network fee Paid by Blast Details/, "what the swap costs shows without opening anything");
  assert.match(inline, /<button[^>]*aria-expanded="false"[^>]*>(?:(?!<\/button>).)*Details/, "the rest waits under Details");
  const walletPaid = render([{ kind: "trade", key: "usdc" }], { wallet: { ...READY, fee: "wallet" } });
  assert.doesNotMatch(walletPaid, /Network fee covered/);
  assert.match(text(walletPaid), /Paid from your SUI/);
});

test("Deposit without a wallet offers what comes next: a sign-in, or another try", () => {
  const visitor = render([{ kind: "dep" }], { wallet: { status: "visitor" }, trading: { ...TRADING, signedIn: false } });
  assert.match(text(visitor), /Sign in to get your address/);
  const error = render([{ kind: "dep" }], { wallet: { status: "error" } });
  assert.match(text(error), /Your wallet couldn’t load\. Try again/);
  // The code stays off the trader's screen, on the element for a support report (TRUE-6).
  assert.doesNotMatch(text(error), /Code:/);
  assert.match(error, /data-diagnostic="Code: service_unavailable\."/);
});

test("UI-14 / visual check 2026-10-05 (COIN-1): the coins sheet is 460px wide at every width, so 760 gets the gate's centred card", () => {
  // The gate's `.sheet.trade { width: min(460px, 100%) }` sits outside its ≤760 rule; on a phone min() is the full width.
  const css = readFileSync(new URL("./coins.module.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const top = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  assert.match(top, /\[data-blast-ui\] \.sheet\.sheet \{[^}]*width: min\(460px, 100%\);/);
  assert.ok(![...css.matchAll(/@media[^{]*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)].some(([, inner]) => /\.sheet\.sheet[^{]*\{[^}]*width/.test(inner!)), "no width rule for the sheet inside a media query");
});

test("until the wallet read lands the swap says nothing about the fee, so it never claims a cost and then drops the line", () => {
  const swap = (wallet: CoinSheetWallet) => text(render([{ kind: "trade", key: "usdc" }], { wallet }));
  for (const status of ["loading", "creating", "visitor"] as const) {
    assert.doesNotMatch(swap({ status }), /Paid from your SUI/, status);
  }
  assert.match(swap({ ...READY, fee: "wallet" }), /Network fee Paid from your SUI/, "a wallet that pays its own fee still says so once its read lands");
  assert.doesNotMatch(swap(READY), /Paid from your SUI/);
  // The swap's fee payer comes from the wallet read: a placeholder while it is out, nothing without a wallet.
  assert.equal(sheetWalletFee({ status: "loading" }), "reading");
  assert.equal(sheetWalletFee({ status: "creating" }), "reading");
  assert.equal(sheetWalletFee({ status: "visitor" }), null);
  assert.equal(sheetWalletFee({ status: "error", message: "x" } as CoinSheetWallet), null);
  assert.equal(sheetWalletFee(READY), READY.fee);
  assert.equal(sheetWalletFee({ ...READY, fee: "wallet" }), "wallet");
});
