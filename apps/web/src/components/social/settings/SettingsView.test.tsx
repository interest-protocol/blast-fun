import assert from "node:assert/strict";
import { readFileSync } from "#web/test/css-design-px.ts";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { DEFAULT_NOTIFICATION_PREFERENCES, type SocialSettingsResponse } from "@blast/core/modules/social/contracts/settings.ts";

import { LinkWalletSheet } from "./LinkWalletSheet";
import { SettingsView, type SettingsViewProps } from "./SettingsView";

import { FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { WalletCardView } from "./WalletCard";

const SETTINGS: SocialSettingsResponse = {
  privacy: "public",
  sharing_since_ms: 1,
  commit_too_coin_type: null,
  public_portfolio: false,
  explorer: "suiscan",
  sound: true,
  blast_mode_confirm_actions: false,
  notifications: { ...DEFAULT_NOTIFICATION_PREFERENCES, unlocks: false },
};
const WALLETS = [
  { address: "0x88e1d0a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c35c907af", kind: "slush" as const, linked_at_ms: Date.UTC(2026, 9, 2, 12) },
  { address: "0x3f9a8c21d04b7e91a2c5f6e8b3d0794c1e2a5b6f8d9c0e1f2a3b4c5d6e7b1c21d", kind: "embedded" as const, linked_at_ms: Date.UTC(2026, 9, 1, 12) },
  { address: "0x12ab9f0352c4e1d7a8b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d69f03", kind: "external" as const, linked_at_ms: Date.UTC(2026, 9, 3, 12) },
];
const noop = () => undefined;

function view(props: Partial<SettingsViewProps> = {}): string {
  return renderToStaticMarkup(
    <SettingsView
      callsign="kaimoreno"
      celebrate
      explorer="suiscan"
      mode="account"
      onCelebrate={noop}
      buyAlerts
      onBuyAlerts={noop}
      onCopy={noop}
      onExplorer={noop}
      onLinkWallet={noop}
      onLogOut={noop}
      onNotification={noop}
      onPrivate={noop}
      onPublicPortfolio={noop}
      onRetry={noop}
      onSignIn={noop}
      onTransactionDelay={noop}
      onBlastConfirmation={noop}
      settings={SETTINGS}
      wallets={WALLETS}
      {...props}
    />,
  );
}

const headings = (html: string) => [...html.matchAll(/<h2 class="label" id="[^"]+">([^<]+)<\/h2>/g)].map((match) => match[1]);
const ORDER = ["Appearance", "Notifications", "Transactions", "Privacy", "Wallets", "Account"];
const switches = (html: string) =>
  [...html.matchAll(/<button(?=[^>]*aria-checked="(true|false)")(?=[^>]*aria-label="([^"]+)")(?=[^>]*role="switch")/g)].map((match) => [match[2], match[1]]);

test("UI-07 (§7): a signed-in account sees every group, in the Settings board's order, with its rows and switch states", () => {
  const html = view();
  assert.deepEqual(headings(html), ORDER);
  assert.deepEqual(switches(html), [
    // Appearance names people on the tape; the rest are notifications, then the device and privacy switches.
    ["Show trader names", "true"],
    // Two notification switches, because V2 writes two kinds (Jose,
    // 2026-12-11). The six presale switches and "Up since your call" keep
    // their stored columns and leave the screen: a switch nobody can act on
    // is worse than no switch.
    ["People you follow", "true"],
    ["Graduations", "true"],
    ["Celebrations", "true"],
    ["Transaction delay", "false"],
    ["Confirm Blast mode trades", "false"],
    ["Public portfolio", "false"],
    ["Private account", "false"],
  ]);
  // The board's Theme row: its label, then the shared segmented control.
  assert.match(html, /<b>Theme<\/b><\/span><div aria-label="Theme" class="seg" role="group">/);
  assert.match(html, /<b>Confirm Blast mode trades<\/b><span>Review before every buy and sell<\/span>/);
  assert.match(html, /<b>Public portfolio<\/b><span>Only you can see it<\/span>/);
  assert.match(html, /<b>Private account<\/b><span>Your blasts and claims appear to followers<\/span>/);
  assert.match(html, /<p class="note">Onchain data is public\. A private account can still appear by wallet address in big-move posts, without your name\.<\/p>/);
  // The explorer is the shared select (2026-10-27 redesign), not a segmented control.
  assert.match(html, /<select aria-label="Explorer"[^>]*><option value="suiscan" selected="">Suiscan<\/option><option value="suivision">SuiVision<\/option><\/select>/);
  // Wallets: the Blast wallet first, short addresses, dates, copy labels; then the link row.
  const wallets = html.slice(html.indexOf(">Wallets<"), html.indexOf(">Account<"));
  assert.deepEqual([...wallets.matchAll(/<b>([^<]+)<\/b>/g)].map((match) => match[1]), ["Blast wallet", "Slush", "External wallet", "Link a Sui wallet"]);
  assert.match(wallets, /0x3f9a8c21…e7b1c21d/);
  assert.match(wallets, /0x88e1d0a4…35c907af/);
  assert.match(wallets, /Created Oct 1/);
  assert.match(wallets, /Linked Oct 2/);
  assert.match(wallets, /aria-label="Copy Blast wallet address"/);
  assert.match(wallets, /aria-label="Copy Slush address"/);
  assert.match(wallets, /<b>Link a Sui wallet<\/b>/);
  assert.doesNotMatch(html, /Welcome tour/);
  // The board's "Log out", in red; the account it signs out stays in its accessible name.
  assert.match(html, /aria-label="Log out @kaimoreno"[^>]*><span class="text"><b class="danger">Log out<\/b><\/span><\/button>/);
  assert.equal(html.includes("aria-busy"), false);
});

test("UI-07 (§7): the switches' lines follow their state; privacy is available with a callsign", () => {
  const on = view({ settings: { ...SETTINGS, privacy: "private", public_portfolio: true } });
  assert.match(on, /Blast never shows your name on your actions/);
  assert.match(on, /Anyone can see your balances and holdings/);
  assert.deepEqual(switches(on).slice(-3), [["Confirm Blast mode trades", "false"], ["Public portfolio", "true"], ["Private account", "true"]]);
  const early = view({ callsign: null });
  assert.match(early, /<button(?=[^>]*aria-label="Private account")(?=[^>]*role="switch")(?=[^>]*disabled="")/);
  assert.match(early, /<button(?=[^>]*aria-label="Public portfolio")(?=[^>]*role="switch")(?=[^>]*disabled="")/);
});

test("Settings offers unlink for every linked wallet, never the Blast wallet, on an active account", () => {
  const props = { onUnlinkWallet: noop };
  const labels = [...view(props).matchAll(/aria-label="(Unlink [^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(labels, ["Unlink Slush wallet 0x88e1d0a4…35c907af", "Unlink External wallet 0x12ab9f03…c7d69f03"]);
  assert.doesNotMatch(view({ ...props, mode: "error", settings: null }), /aria-label="Unlink/);
});

test("UI-07: loading keeps the groups' shape (aria-busy, placeholders); an error offers a retry; device settings stay usable", () => {
  const loading = view({ mode: "loading", settings: null });
  assert.doesNotMatch(loading, /^<div aria-busy/);
  assert.match(loading, /<section aria-busy="true" aria-labelledby="settings-transactions"/);
  assert.deepEqual(headings(loading), ORDER);
  assert.deepEqual(switches(loading), [["Show trader names", "true"], ["Celebrations", "true"]]);
  // Four pending switch rows: "People you follow" and "Graduations", plus the
  // two privacy rows. Was ten while Notifications carried eight switches.
  assert.equal((loading.match(/aria-hidden="true" class="text"/g) ?? []).length, 4);
  assert.match(loading, /skeleton fieldSize/);
  const error = view({ mode: "error", settings: null });
  assert.match(error, /role="alert"><p class="title">Your settings couldn’t load<\/p><p class="body">Nothing was changed\. Check your connection, then try again\. Code: request_failed\.<\/p><div class="action"><button type="button"[^>]*>Try again<\/button>/);
  assert.deepEqual(headings(error), ORDER);
  assert.match(error, /Log out @kaimoreno/);
});

test("persisted settings appear independently of wallet balances, and known wallets are available during the Settings read", () => {
  const accountKnown = view({ mode: "loading", settings: null, accountReady: true });
  assert.doesNotMatch(accountKnown, /aria-label="Confirm Blast mode trades"/);
  assert.match(accountKnown, /aria-label="Copy Blast wallet address"/);
  assert.match(accountKnown, /aria-label="Log out @kaimoreno"[^>]*type="button"/);
  assert.doesNotMatch(accountKnown, /aria-label="Log out @kaimoreno"[^>]*disabled/);

  const settingsReady = view({ holdCoins: "pending", settings: { ...SETTINGS, blast_mode_confirm_actions: true } });
  assert.match(settingsReady, /<button(?=[^>]*aria-checked="true")(?=[^>]*aria-label="Confirm Blast mode trades")(?=[^>]*role="switch")/);
  assert.match(settingsReady, /<span aria-hidden="true" class="skeleton fieldSize"/);
});

test("UI-07: a visitor sees all settings groups while account actions require sign-in", () => {
  const html = view({ mode: "visitor", explorer: "suivision", celebrate: false });
  assert.deepEqual(headings(html), ORDER);
  // Six: trader names, the two notification switches, celebrations, Blast-mode
  // confirmation, and the two privacy switches. Was twelve with eight
  // notification switches (Jose, 2026-12-11: only the ones that decide).
  assert.equal(switches(html).length, 6);
  assert.ok(switches(html).some(([name]) => name === "Private account"));
  assert.match(html, /<option value="suiscan">Suiscan<\/option><option value="suivision" selected="">SuiVision<\/option>/);
  assert.match(html, /<b>Sign in<\/b>/);
  assert.doesNotMatch(html, /Log out|0x3f9a8c21/);
  assert.match(html, /Wallets|Private account/);
  const noAccount = view({ mode: "no-account" });
  assert.match(noAccount, /<b class="danger">Log out<\/b>/);
  assert.doesNotMatch(noAccount, /kaimoreno|0x3f9a8c21|0x88e1d0a4/);
});

test("UI-07 (§14.3): the link sheet is a named modal dialog with every Sui wallet the browser offers", () => {
  const pick = async () => ({ status: "cancelled" as const, message: "x" });
  const sheet = (wallets: Parameters<typeof LinkWalletSheet>[0]["wallets"]) =>
    renderToStaticMarkup(<LinkWalletSheet onClose={noop} onLinked={noop} onPick={pick} onRetry={noop} wallets={wallets} />);
  const icon = "data:image/svg+xml;base64,PHN2Zy8+";
  const idle = sheet([
    { id: "slush-extension", name: "Slush", kind: "slush", icon },
    { id: "okx", name: "OKX Wallet", kind: "external" },
    { id: "bad-icon", name: "Remote", kind: "external", icon: "https://example.invalid/logo.png" },
  ]);
  assert.match(idle, /<dialog aria-labelledby="([^"]+)" aria-modal="true" class="sheet" open="" tabindex="-1"><button aria-label="Close"[^>]*data-ui-icon=""[^>]*>/);
  const titleId = /aria-labelledby="([^"]+)"/.exec(idle)![1];
  // OA-28 M2: the shared `Sheet`'s heading (`SheetHeading`), as every other sheet's.
  assert.match(idle, new RegExp(`<h2 class="title" id="${titleId}">Link a Sui wallet</h2><p class="lead">You&#x27;ll sign one message\\. Nothing is sent and it costs no gas\\.</p>`));
  assert.deepEqual([...idle.matchAll(/<button class="btn btn-line wallet" type="button">.*?(?:<\/span>|<img[^>]+\/>)([A-Za-z ]+)<\/button>/g)].map((match) => match[1]), ["Slush", "OKX Wallet", "Remote"]);
  // The wallet's own Wallet Standard icon (a data URL); anything else gets a neutral monogram, never a remote image.
  assert.ok(idle.includes(`src="${icon}"`));
  assert.doesNotMatch(idle, /example\.invalid/);
  assert.deepEqual([...idle.matchAll(/<span aria-hidden="true" class="mono">([A-Z])<\/span>([A-Za-z ]+)<\/button>/g)].map((match) => `${match[1]} ${match[2]}`), ["O OKX Wallet", "R Remote"]);
  // While the browser's wallets load: a skeleton, then an empty state when none can sign.
  assert.match(sheet(null), /aria-busy="true"[^>]*>.*Finding Sui wallets/);
  assert.match(sheet([]), /Install a Sui wallet to link it/);
  assert.doesNotMatch(sheet([]), /class="btn btn-line wallet"/);
});

test("R3-33-AC-11 (Settings board): Your wallet — the total, two tonal coin rows, then Deposit and Withdraw; hidden amounts; loading; a failed read", () => {
  const card = (props: Partial<Parameters<typeof WalletCardView>[0]>) =>
    renderToStaticMarkup(
      <WalletCardView coins={FIXTURE_COINS} hidden={false} onDeposit={noop} onOpen={noop} onWithdraw={noop} pins={[]} value={12480.22} {...props} />,
    );
  const html = card({});
  assert.match(html, /<h2 class="title">Your wallet<\/h2><span class="num total">\$12,480\.22<\/span><div class="rows">/);
  // The address row and the rows' editorial notes are gone (FEATURE-MAP-R3 §14.2).
  assert.doesNotMatch(html, /Blast wallet on Sui|0x3f9a8c21|Ready to commit|Swapped to USDC when you blast|Copy address/);
  // Two coin rows only — USDC and SUI, the coins you blast with — each the shared coin row that opens its sheet.
  const rows = [...html.matchAll(/<button aria-haspopup="dialog" aria-label="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(rows, ["USDC, 860\u00a0USDC: deposit, withdraw or trade", "SUI, 412.38\u00a0SUI: deposit, withdraw or trade"]);
  const words = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.equal(words, "Your wallet $12,480.22 USDC Stablecoin $860.00 860 USDC SUI Sui ecosystem $1,410.34 412.38 SUI Deposit Withdraw", "the name over its category, the value over the amount");
  // The board's actions: the shared primary Deposit and secondary Withdraw, each with its icon.
  assert.match(html, /data-ui-variant="primary"[^>]*><svg[^>]*>.*?<\/svg>Deposit<\/button><button[^>]*data-ui-variant="secondary"[^>]*><svg[^>]*>.*?<\/svg>Withdraw<\/button>/);
  // A wallet without a price for every holding shows no total (never an estimate).
  assert.doesNotMatch(card({ value: null }), /class="num total"/);
  // A favourite leads, as in every list of your coins.
  assert.match(card({ pins: ["sui"] }), /aria-label="SUI, [^"]+".*aria-label="USDC, /);
  assert.equal((card({ hidden: true }).match(/••••/g) ?? []).length, 7, "the total, every amount and value masked, the labels too");
  const loading = card({ coins: null });
  assert.match(loading, /aria-busy="true"/);
  assert.equal((loading.match(/class="pulse"/g) ?? []).length, 2);
  assert.doesNotMatch(loading, /class="num total"/);
  assert.match(card({ coins: null, failed: true, onRetry: noop }), /Your wallet could not load\. Nothing changed\. Code: service_unavailable\..*Try again/);
});

test("Settings board: the wallet card's geometry and the shared coin row's tonal fill (no border)", () => {
  const card = readFileSync(new URL("./WalletCard.module.css", import.meta.url), "utf8");
  assert.match(card, /\.card \{ display: flex; flex-direction: column; gap: 12px; padding: 18px; \}/);
  assert.match(card, /\.title \{ margin: 0; font-size: 15px; font-weight: 650;/);
  assert.match(card, /\.total \{ font-family: var\(--display\); font-size: 30px; font-weight: 650;[^}]*letter-spacing: -\.03em; font-variant-numeric: tabular-nums;/);
  assert.match(card, /\.rows \{ display: flex; flex-direction: column; gap: 6px; \}/);
  assert.match(card, /\.actions \{ display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\); gap: 8px; \}/);
  const row = readFileSync(new URL("../coins/CoinRow.module.css", import.meta.url), "utf8");
  assert.match(row, /--control-radius: 12px;[^}]*gap: 10px;[^}]*background: var\(--control-field\);/);
  assert.doesNotMatch(row, /border:|box-shadow:/);
  assert.match(row, /grid-template-columns: 30px minmax\(0, 1fr\) auto;[^}]*gap: 10px;[^}]*min-height: 44px;/);
});

test("OA-24: the link sheet's monogram is the gate's `.wmono`: 24px, radius 7, chip on ink-2, 12px bold", () => {
  const css = readFileSync(new URL("./LinkWalletSheet.module.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.mono \{ flex: none; width: 24px; height: 24px; border-radius: var\(--r-inner\); background: var\(--chip\); color: var\(--ink-2\); display: grid; place-items: center; font-size: 12px; font-weight: 700; \}/);
  assert.doesNotMatch(css, /\.mark\b/, "no coin-mark box is left");
});

test("the transaction delay is off without an explicit account opt-in, independent of trade confirmation", () => {
  assert.match(view({ settings: { ...SETTINGS, blast_mode_confirm_actions: true } }), /aria-checked="false" aria-label="Transaction delay"/);
  assert.match(view({ settings: { ...SETTINGS, withdrawal_undo: true } }), /aria-checked="true" aria-label="Transaction delay"/);
  for (const mode of ["visitor", "loading", "error", "no-account"] as const) {
    assert.doesNotMatch(view({ mode, settings: null }), /aria-label="Transaction delay"/);
  }
});

test("account Settings offers optional Blast Mode confirmation and never shows an unknown read as off", () => {
  assert.match(view(), /aria-checked="false" aria-label="Confirm Blast mode trades"/);
  assert.match(view({ settings: { ...SETTINGS, blast_mode_confirm_actions: true } }), /aria-checked="true" aria-label="Confirm Blast mode trades"/);
  assert.doesNotMatch(view({ mode: "loading", settings: null }), /aria-label="Confirm Blast mode trades"/);
  assert.doesNotMatch(view({ mode: "error", settings: null }), /aria-label="Confirm Blast mode trades"/);
});

test("Hold pays with: the stored coin once the wallet is read, a placeholder while it reads, never a guess when it fails", () => {
  const sui = "0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI";
  const lp = `0x${"a".repeat(64)}::lp::LP<0x2::sui::SUI>`;
  const ready = view({ settings: { ...SETTINGS, commit_too_coin_type: lp }, holdCoins: [{ coinType: sui, symbol: "SUI" }] });
  assert.match(ready, /aria-label="Hold-to-commit coin"/);
  assert.match(ready, /<option value="">Each sale’s coin<\/option><option value="0x0+2::sui::SUI">SUI<\/option><option value="0xa+::lp::LP&lt;0x2::sui::SUI&gt;" selected="">LP<\/option>/);
  for (const holdCoins of ["pending", "error"] as const) assert.doesNotMatch(view({ holdCoins }), /aria-label="Hold-to-commit coin"/);
});

test("failed account settings never invent notification or privacy switch values", () => {
  const html = view({ mode: "error", settings: null });
  const states = switches(html).map(([name]) => name);
  assert.deepEqual(states, ["Show trader names", "Celebrations"]);
  assert.match(html, /Your privacy preference could not load/);
  assert.match(html, /Your portfolio visibility could not load/);
  // Every switch whose stored value failed to load says so rather than
  // showing a default: the two notification switches and the five transaction and
  // privacy rows. An exact count, so a switch that starts inventing a value
  // is a failure here instead of passing a floor.
  assert.equal((html.match(/Unavailable/g) ?? []).length, 7);
  assert.match(html, /Inspect full Blast wallet address/);
});
