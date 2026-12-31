import assert from "node:assert/strict";
import { readFileSync } from "#web/test/css-design-px.ts";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { CoinSheet, type CoinSheetTrading, type CoinSheetWallet } from "./CoinSheet";
import { sheetWalletFee } from "./swap-model";
import type { CoinScreen, WalletCoinView } from "./coin-model";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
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
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => text(match[1]!));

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
      onWithdraw={async () => false}
      open
      session={1}
      trading={options.trading ?? TRADING}
      wallet={options.wallet ?? READY}
    />,
  );
}

test("withdraw picker lists holdings with their balances", () => {
  const withdraw = render([{ kind: "pick", mode: "withdraw" }], {
    wallet: { ...READY, coins: FIXTURE_COINS.map((coin) => (coin.key === "lumn" ? { ...coin, atoms: 0n, amount: 0 } : coin)) } as CoinSheetWallet,
  });
  assert.match(text(withdraw), /Withdraw/);
  assert.deepEqual(buttons(withdraw).slice(1).map((label) => label.split(" ")[0]), ["SUI", "Kestrel", "USDC", "Buck"]);
});

test("R3-10: the All-coins screen is one of the sheet's screens, with its own head and a way back", () => {
  const html = render([{ kind: "all" }]);
  assert.match(html, /<dialog[^>]*open=""/);
  // The head names the screen and counts what is in it.
  assert.match(text(html), /^Your coins 5 coins · \$3,660 All coins/);
  assert.doesNotMatch(html, /aria-label="Back"/, "the first screen has no back button");
  // Every coin is listed with its star, and the stars are buttons, not decoration.
  assert.equal(html.match(/aria-label="Pin [^"]+ to the top" aria-pressed="false"/g)?.length, 5);
  assert.doesNotMatch(html, /disabled/, "nothing is starred yet, so no star is at the limit");
});

test("R3-33-AC-10 (§14.2): a coin is its header and one big balance; Trade is the one primary; the price line has no venue; USDC trades too; deeper screens get a back button", () => {
  const sui = render([{ kind: "coin", key: "sui" }]);
  assert.match(text(sui), /^SUI \$3\.42 412\.38 SUI \$1,410\.34 Trade Deposit Withdraw$/);
  assert.match(sui, /<div class="coinTop">.*<h2 id="[^"]+">SUI<\/h2>/, "the name is the sheet's title, in the coin header");
  assert.match(sui, /<div class="coinBal"><b class="num">412\.38\u00a0SUI<\/b><span class="num">\$1,410\.34<\/span><\/div>/);
  const kstl = render([{ kind: "coin", key: "kstl" }]);
  assert.match(text(kstl), /^Kestrel \$0\.0021 · 4\.2× since the presale 600,000 KSTL \$1,260\.00 Trade Deposit Withdraw$/);
  assert.doesNotMatch(kstl, /trades on|Cetus/);
  assert.doesNotMatch(kstl, /aria-label="Back"/, "opening a coin directly starts at the root");
  // USDC is tradable (the old exclusion is gone).
  assert.deepEqual(buttons(render([{ kind: "coin", key: "usdc" }])).slice(1), ["Trade", "Deposit", "Withdraw"]);
  assert.match(text(render([{ kind: "coin", key: "usdc" }])), /Always worth \$1\.00/);
  // Hidden amounts mask the balance; a sale coin whose sale does not trade cannot be traded.
  assert.equal((text(render([{ kind: "coin", key: "sui" }], {})).match(/••••/g) ?? []).length, 0);
  const notTrading = { ...READY, coins: FIXTURE_COINS.map((coin) => (coin.key === "lumn" ? { ...coin, presale: { ...coin.presale!, trading: false } } : coin)) } as CoinSheetWallet;
  assert.match(render([{ kind: "coin", key: "lumn" }], { wallet: notTrading }), /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Trade<\/button>/);
});

// Fails if the wallet total or selected coin rounds real dust to zero.
test("the wallet total and coin balance both show a holding under half a cent", () => {
  const wallet = { ...READY, coins: [{ ...FIXTURE_COINS[0]!, atoms: 4000n, amount: 0.004, value: 0.004 }] } as CoinSheetWallet;
  assert.match(text(render([{ kind: "all" }], { wallet })), /coins · &lt;\$0\.01/);
  assert.match(render([{ kind: "coin", key: FIXTURE_COINS[0]!.key }], { wallet }), /<span class="num">&lt;\$0\.01<\/span>/);
});

test("Deposit shows the full Sui address and the desktop QR code", () => {
  const deposit = render([{ kind: "dep" }]);
  assert.ok(text(deposit).includes(FIXTURE_WALLET_ADDRESS));
  assert.match(text(deposit), /Sui network/);
  assert.match(deposit, /viewBox="0 0 37 37"/);
  assert.match(deposit, /<button(?=[^>]*aria-label="Copy address")[^>]*class="k-ib/);
  assert.doesNotMatch(deposit, /aria-label="Search your coins"/);
});

test("your coins and the withdraw list draw the check of our coin list or of the wallet read, and a copy draws none", () => {
  const [usdc, , kestrel, lumen] = FIXTURE_COINS as readonly [WalletCoinView, WalletCoinView, WalletCoinView, WalletCoinView];
  const coins = [usdc, { ...kestrel, verifiedTeam: true as const }, { ...lumen, coinType: listedType("BELL") }];
  for (const screen of [{ kind: "all" }, { kind: "pick", mode: "withdraw" }] as const) {
    const page = JSDOM.fragment(render([screen], { wallet: { ...READY, coins } as CoinSheetWallet }));
    const checks = [...page.querySelectorAll(".k-vb")].map((mark) => [mark.parentElement!.textContent!.trim(), mark.getAttribute("aria-label")]);
    assert.deepEqual(checks.toSorted(), [["Kestrel", "Verified"], ["Lumen", "Verified community"]], screen.kind);
  }
});

test("withdraw: the amount box, the To field and its hint, the terms, the button's states; a wallet the server answers wallet-pays pays its own fee", () => {
  const empty = render([{ kind: "pick", mode: "withdraw" }, { kind: "wd", key: "usdc" }]);
  assert.match(text(empty), /Withdraw USDC Amount Max \$ USDC Available 860 USDC To/);
  assert.match(empty, /placeholder="0x… or name\.sui"/);
  assert.match(text(empty), /Double-check it\. Transfers can’t be reversed\. Network fee Free Arrives In a few seconds Enter an amount/);
  assert.match(text(render([{ kind: "wd", key: "usdc" }], { wallet: { ...READY, fee: "wallet" } as CoinSheetWallet })), /Network fee Free/);
  assert.match(text(render([{ kind: "wd", key: "sui" }])), /Network fee Paid by Blast/);
  assert.match(text(render([{ kind: "wd", key: "sui" }], { wallet: { ...READY, fee: "wallet" } as CoinSheetWallet })), /Network fee Paid from your SUI/);
});

// Fable, 2026-12-24: in a sheet lower than its form the button was the last line, so a message pushed it out of sight.
test("Swap and Withdraw dock their button and its message to the sheet's bottom edge", () => {
  assert.match(render([{ kind: "trade", key: "sui" }]), /<div class="dock"[^>]*><div class="end">(?:(?!<\/section>).)*<button[^>]*data-trade=""/);
  assert.match(render([{ kind: "wd", key: "usdc" }]), /<div class="dock"[^>]*><div class="withdrawEnd"><button(?:(?!<\/button>).)*Enter an amount/);
});

test("R3-33 (Swap board): the trade screen is the universal swap — You sell, its presets, the flip, You get, the detail, the button", () => {
  const html = render([{ kind: "coin", key: "sui" }, { kind: "trade", key: "sui" }]);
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
  assert.match(html, /aria-label="Flip: sell USDC for SUI instead" class="swapFlip" data-flip="" title="Flip"/);
  assert.match(html, /<button(?=[^>]* data-trade="")[^>]*><span[^>]*>Enter an amount<\/span><\/button>/, "the off button says why itself");
  // USDC is selectable on the sell side too (R3-33-AC-10).
  assert.match(render([{ kind: "coin", key: "usdc" }, { kind: "trade", key: "usdc" }]), /aria-label="Change sell token \(USDC\)"/);
});

// Astra, 2026-12-31: a Buy of 100 of a coin that was not found asked for 100 USDC.
test("an amount meant for a coin that is not found never becomes as much USDC", () => {
  const paid = (key: string, wallet: CoinSheetWallet = READY) => JSDOM.fragment(render([{ kind: "trade", key, out: "kstl", amount: "100" }], { wallet })).querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.getAttribute("value");
  assert.deepEqual([paid("sui"), paid("usdc")], ["100", "100"]);
  assert.deepEqual([paid("0xdee9::deep::DEEP"), paid("0xdee9::deep::DEEP", { status: "loading" })], ["", ""]);
});

test("Swap refinements stay on the dialog and its coin picker", () => {
  assert.match(render([{ kind: "trade", key: "usdc" }]), /class="[^"]*swapDialog/);
  assert.match(render([{ kind: "pickt", side: "in" }]), /class="[^"]*swapDialog/);
  for (const screen of [{ kind: "fund" }, { kind: "wd", key: "usdc" }, { kind: "dep" }] as const) {
    assert.doesNotMatch(render([screen]), /swapDialog/);
  }
  const inline = render([{ kind: "trade", key: "usdc" }], { inline: true });
  assert.match(inline, /swapDialog/, "inline swaps use the same spacing and typography as the Blast swap sheet");
  assert.match(text(inline), /You get at least — Blast fee — Network fee Paid by Blast Details/, "what the swap costs shows without opening anything");
  assert.match(inline, /<button[^>]*aria-expanded="false"[^>]*>(?:(?!<\/button>).)*Details/, "the rest waits under Details");
  const walletPaid = render([{ kind: "trade", key: "usdc" }], { wallet: { ...READY, fee: "wallet" } });
  assert.doesNotMatch(walletPaid, /Network fee covered/);
  assert.match(text(walletPaid), /Paid from your SUI/);
});

test("wallet loading, setup, errors and visitors keep the forms visible with unavailable balances", () => {
  for (const status of ["loading", "creating", "error", "visitor"] as const) {
    const guest = render([{ kind: "wd", key: "usdc" }], { wallet: { status }, trading: { ...TRADING, signedIn: false } });
    assert.match(guest, /inputMode="decimal"/);
  assert.match(guest, /placeholder="0x… or name\.sui"/);
    // A value or nothing: no dash, and no skeleton while there is no read to wait for.
    assert.doesNotMatch(text(guest), /Available|—|Checking balance/);
    assert.match(text(guest), /Sign in to withdraw/);
    assert.doesNotMatch(guest, /860|412\.38/);
  }
  const error = render([{ kind: "pick", mode: "withdraw" }], { wallet: { status: "error" } });
  assert.match(text(error), /Your wallet could not load\. Try again/);
  // The code stays off the trader's screen, on the element for a support report (TRUE-6).
  assert.doesNotMatch(text(error), /Code:/);
  assert.match(error, /data-diagnostic="Code: service_unavailable\."/);
  assert.doesNotMatch(text(error), /Balance|—/, "a failed read leaves the picker rows without a balance line");
  // Signed in: a wallet still loading draws its balance as pending; a failed one is never drawn as loading.
  const loading = render([{ kind: "wd", key: "usdc" }], { wallet: { status: "loading" } });
  assert.match(loading, /aria-label="Checking balance"/);
  const failed = render([{ kind: "wd", key: "usdc" }], { wallet: { status: "error" } });
  assert.doesNotMatch(text(failed), /Available|Checking balance|—/);
});

test("an unavailable coin falls back to the appropriate coin list", () => {
  assert.match(text(render([{ kind: "coin", key: "not-held" }])), /^Your coins/);
  assert.match(text(render([{ kind: "wd", key: "not-held" }])), /^Withdraw/);
});

test("OA-24: All coins has no chevron before the star; the star is each row's one trailing control", () => {
  const html = render([{ kind: "all" }]);
  const rows = [...html.matchAll(/<div class="coinPinrow[^"]*">(.*?)<\/div>(?=<div class="coinPinrow|<\/div>)/g)].map((match) => match[1]!);
  assert.equal(rows.length, 5);
  for (const row of rows) {
    const [main, star] = row.split(/(?=<button aria-label="Pin )/);
    assert.ok(star, "a star after the row's button");
    // The row's button ends with its value: no chevron (or any icon) after it.
    assert.match(main!, /<span class="v"><b class="num">[^<]+<\/b><\/span><\/button>$/);
  }
});

test("UI-14 / visual check 2026-10-05 (COIN-1): the coins sheet is 460px wide at every width, so 760 gets the gate's centred card", () => {
  // The gate's `.sheet.trade { width: min(460px, 100%) }` sits outside its ≤760 rule; on a phone min() is the full width.
  const css = readFileSync(new URL("./coins.module.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const top = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
  assert.match(top, /\[data-blast-ui\] \.sheet\.sheet \{[^}]*width: min\(460px, 100%\);/);
  assert.ok(![...css.matchAll(/@media[^{]*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)].some(([, inner]) => /\.sheet\.sheet[^{]*\{[^}]*width/.test(inner!)), "no width rule for the sheet inside a media query");
});

test("withdraw: USDC goes to a Sui address only, no other chain", () => {
  assert.doesNotMatch(render([{ kind: "wd", key: "usdc" }]), /another chain|To a Sui address/);
});

test("empty wallets show preferred coins at zero and cannot withdraw them", () => {
  const wallet: CoinSheetWallet = { status: "ready", address: FIXTURE_WALLET_ADDRESS, fee: "sponsored", coins: [] };
  const withdraw = render([{ kind: "pick", mode: "withdraw" }], { wallet });
  assert.equal(withdraw.match(/disabled=""/g)?.length, 3);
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
  // Withdraw promises no payer before the read: a placeholder while it loads, no fee line without a wallet to read.
  const fee = (wallet: CoinSheetWallet) => render([{ kind: "wd", key: "sui" }], { wallet }).match(/<dt>Network fee<\/dt><dd>(.*?)<\/dd>/)?.[1] ?? "";
  assert.match(fee({ status: "loading" }), /^<span aria-hidden="true"/, "loading shows a placeholder");
  for (const wallet of [{ status: "visitor" }, { status: "error", message: "Your wallet could not load." }] as const) {
    assert.doesNotMatch(render([{ kind: "wd", key: "sui" }], { wallet }), /Network fee/, `${wallet.status}: no empty fee line`);
  }
  assert.equal(fee(READY), "Paid by Blast");
  assert.equal(fee({ ...READY, fee: "wallet" }), "Paid from your SUI");
});
