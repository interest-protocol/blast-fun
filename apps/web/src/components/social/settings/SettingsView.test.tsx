import assert from "node:assert/strict";
import { readFileSync } from "#web/test/css-design-px.ts";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { DEFAULT_NOTIFICATION_PREFERENCES, type SocialSettingsResponse } from "@blast/core/modules/social/contracts/settings.ts";

import { HomeAppearanceMenu, PaletteName } from "#web/components/blast-ui/controls.ts";
import { LinkWalletSheet } from "./LinkWalletSheet";
import { SettingsView, type SettingsViewProps } from "./SettingsView";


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

function view(props: Partial<SettingsViewProps> = {}, palette?: string | null): string {
  const settings = (
    <SettingsView
      callsign="kaimoreno"
      celebrate
      explorer="suiscan"
      mode="account"
      onCelebrate={noop}
      buyAlerts
      onBuyAlerts={noop}
      cursorGlow={false}
      onCursorGlow={noop}
      oneBuy={false}
      onOneBuy={noop}
      onExplorer={noop}
      onLinkWallet={noop}
      onLogOut={noop}
      onNotification={noop}
      onRetry={noop}
      onSignIn={noop}
      onTransactionDelay={noop}
      settings={SETTINGS}
      wallets={WALLETS}
      {...props}
    />
  );
  return renderToStaticMarkup(palette === undefined ? settings : (
    <HomeAppearanceMenu value={noop}>
      <PaletteName value={palette}>{settings}</PaletteName>
    </HomeAppearanceMenu>
  ));
}

test("Settings opens the same picker as Home and reflects the selected palette", () => {
  const html = view({}, "Blast Original");
  assert.match(html, /aria-haspopup="dialog"[^>]*aria-label="Theme, Blast Original"[^>]*>Blast Original<\/button>/);
  assert.doesNotMatch(html, /<div(?=[^>]*aria-label="Theme")(?=[^>]*role="radiogroup")/);
  assert.match(view({}, null), /aria-label="Theme"[^>]*><span aria-hidden="true" class="text">/);
});

const headings = (html: string) => [...html.matchAll(/<h2 class="label" id="[^"]+">([^<]+)<\/h2>/g)].map((match) => match[1]);
// Feel is for touch devices: always in the page, and hidden by its style sheet anywhere else.
const ORDER = ["Wallets", "Appearance", "Feel", "Notifications", "Transactions", "Account"];
const switches = (html: string) =>
  [...html.matchAll(/<button(?=[^>]*aria-checked="(true|false)")(?=[^>]*aria-label="([^"]+)")(?=[^>]*role="switch")/g)].map((match) => [match[2], match[1]]);

test("UI-07 (§7): a signed-in account sees every group, in the Settings board's order, with its rows and switch states", () => {
  const html = view();
  assert.deepEqual(headings(html), ORDER);
  assert.deepEqual(switches(html), [
    // Appearance names people on the tape and lights the mouse; the rest are notifications, then the transactions.
    ["Show trader names", "true"],
    ["Mouse glow", "false"],
    ["People and coins you follow", "true"],
    ["Near bonding (90%)", "true"],
    ["Coin bonded", "true"],
    ["Up since your call", "true"],
    ["Ready to claim", "true"],
    ["Last hour of a presale", "true"],
    ["Token unlocks", "false"],
    ["Celebrations", "true"],
    ["Transaction delay", "false"],
    ["Prevent double buys", "false"],
  ]);
  // Without a shell (the standalone preview), keep the device theme control.
  assert.match(html, /<b>Theme<\/b><\/span><div role="radiogroup" aria-label="Theme"/);
  // Everything is public and Blast mode is gone: no privacy group, no trade confirmation.
  assert.doesNotMatch(html, /Public portfolio|Private account|Confirm Blast mode trades|>Privacy</);
  // The explorer is the shared select (2026-10-27 redesign), not a segmented control.
  assert.match(html, /<select aria-label="Explorer"[^>]*><option value="suiscan" selected="">Suiscan<\/option><option value="suivision">SuiVision<\/option><\/select>/);
  // Wallets: the Blast wallet first, short addresses, dates, copy labels; then the link row.
  const wallets = html.slice(html.indexOf(">Wallets<"), html.indexOf(">Appearance<"));
  assert.deepEqual([...wallets.matchAll(/<b>([^<]+)<\/b>/g)].map((match) => match[1]), ["Blast wallet", "Slush", "External wallet", "Link a Sui wallet"]);
  assert.match(wallets, /0x3f9a8c21…e7b1c21d/);
  assert.match(wallets, /0x88e1d0a4…35c907af/);
  assert.match(wallets, /Created Oct 1/);
  assert.match(wallets, /Linked Oct 2/);
  // One copy control per address: the short address itself (hover shows it in full).
  assert.match(wallets, /aria-label="Copy full Blast wallet address: 0x3f9a8c21/);
  assert.match(wallets, /aria-label="Copy full Slush address: 0x88e1d0a4/);
  assert.doesNotMatch(wallets, /aria-label="Copy (Blast wallet|Slush) address"/);
  assert.match(wallets, /<b>Link a Sui wallet<\/b>/);
  assert.doesNotMatch(html, /Welcome tour/);
  // The board's "Log out", in red; the account it signs out stays in its accessible name.
  assert.match(html, /aria-label="Log out @kaimoreno"[^>]*><span class="text"><b class="danger">Log out<\/b><\/span><\/button>/);
  assert.equal(html.includes("aria-busy"), false);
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
  assert.deepEqual(switches(loading), [["Show trader names", "true"], ["Mouse glow", "false"], ["Celebrations", "true"], ["Prevent double buys", "false"]]);
  assert.equal((loading.match(/class="box switchSize"/g) ?? []).length, 8);
  assert.match(loading, /box fieldSize/);
  assert.match(loading, /class="k-sw settings"/);
  // The page's own answer says how many wallets are coming, so the groups below keep their place.
  const rows = (html: string) => html.split('class="walletIcon"').length - 1;
  const waiting = (walletCount?: number) => rows(view({ mode: "loading", settings: null, walletCount }));
  const visitor = rows(view({ mode: "visitor" }));
  assert.deepEqual([waiting(0), waiting(), waiting(3)], [visitor, visitor + 1, rows(view())]);
  const error = view({ mode: "error", settings: null });
  assert.match(error, /role="alert"><p class="title">Your settings couldn’t load<\/p><p class="body">Nothing was changed\. Check your connection, then try again\.<span class="err-code"> Code: request_failed\.<\/span><\/p><div class="action"><button[^>]*>Try again<\/button>/);
  assert.deepEqual(headings(error), ORDER);
  assert.match(error, /Log out @kaimoreno/);
});

test("persisted settings appear independently of wallet balances, and known wallets are available during the Settings read", () => {
  const accountKnown = view({ mode: "loading", settings: null, accountReady: true });
  assert.doesNotMatch(accountKnown, /aria-label="Transaction delay"/);
  assert.match(accountKnown, /aria-label="Copy full Blast wallet address/);
  assert.match(accountKnown, /aria-label="Log out @kaimoreno"[^>]*type="button"/);
  assert.doesNotMatch(accountKnown, /aria-label="Log out @kaimoreno"[^>]*disabled/);

  const settingsReady = view({ settings: { ...SETTINGS, withdrawal_undo: true } });
  assert.match(settingsReady, /<button(?=[^>]*aria-checked="true")(?=[^>]*aria-label="Transaction delay")(?=[^>]*role="switch")/);
});

test("UI-07: a visitor sees all settings groups while account actions require sign-in", () => {
  const html = view({ mode: "visitor", explorer: "suivision", celebrate: false });
  assert.deepEqual(headings(html), ORDER);
  assert.equal(switches(html).length, 11);
  assert.ok(!switches(html).some(([name]) => name === "Private account"));
  assert.match(html, /<option value="suiscan">Suiscan<\/option><option value="suivision" selected="">SuiVision<\/option>/);
  assert.match(html, /<b>Sign in<\/b>/);
  assert.doesNotMatch(html, /Log out|0x3f9a8c21/);
  assert.match(html, /Wallets/);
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
  assert.match(idle, /<dialog aria-labelledby="([^"]+)" aria-modal="true" class="k-glass-thick sheet" open="" tabindex="-1"><button aria-label="Close"[^>]*class="k-ib[^>]*>/);
  const titleId = /aria-labelledby="([^"]+)"/.exec(idle)![1];
  // OA-28 M2: the shared `Sheet`'s heading (`SheetHeading`), as every other sheet's.
  assert.match(idle, new RegExp(`<h2 class="k-title title" id="${titleId}">Link a Sui wallet</h2><p class="lead">You&#x27;ll sign one message\\. Nothing is sent and it costs no gas\\.</p>`));
  assert.deepEqual([...idle.matchAll(/<button class="k-btn xl block start" type="button">.*?(?:<\/span>|<img[^>]+\/>)([A-Za-z ]+)<\/button>/g)].map((match) => match[1]), ["Slush", "OKX Wallet", "Remote"]);
  // The wallet's own Wallet Standard icon (a data URL); anything else gets a neutral monogram, never a remote image.
  assert.ok(idle.includes(`src="${icon}"`));
  assert.doesNotMatch(idle, /example\.invalid/);
  assert.deepEqual([...idle.matchAll(/<span aria-hidden="true" class="mono">([A-Z])<\/span>([A-Za-z ]+)<\/button>/g)].map((match) => `${match[1]} ${match[2]}`), ["O OKX Wallet", "R Remote"]);
  // While the browser's wallets load: a skeleton, then an empty state when none can sign.
  assert.match(sheet(null), /aria-busy="true"[^>]*>.*Finding Sui wallets/);
  assert.match(sheet([]), /Install a Sui wallet to link it/);
  assert.doesNotMatch(sheet([]), /class="k-btn[^"]* start"/);
});

test("OA-24: the link sheet's monogram is the gate's `.wmono`: 24px, the small corner, chip on ink-2, 12px bold", () => {
  const css = readFileSync(new URL("./LinkWalletSheet.module.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.mono \{ flex: none; width: 24px; height: 24px; border-radius: var\(--rd-s\); background: var\(--chip\); color: var\(--ink-2\); display: grid; place-items: center; font-size: 12px; font-weight: 700; \}/);
  assert.doesNotMatch(css, /\.mark\b/, "no coin-mark box is left");
});

test("the transaction delay is off without an explicit account opt-in, independent of trade confirmation", () => {
  assert.match(view({ settings: { ...SETTINGS, blast_mode_confirm_actions: true } }), /aria-checked="false" aria-label="Transaction delay"/);
  assert.match(view({ settings: { ...SETTINGS, withdrawal_undo: true } }), /aria-checked="true" aria-label="Transaction delay"/);
  for (const mode of ["visitor", "loading", "error", "no-account"] as const) {
    assert.doesNotMatch(view({ mode, settings: null }), /aria-label="Transaction delay"/);
  }
});

test("a hold picks its coin itself: Settings has no pay-coin choice", () => {
  const html = view({ settings: { ...SETTINGS, commit_too_coin_type: `0x${"a".repeat(64)}::lp::LP` } });
  assert.doesNotMatch(html, /Hold-to-commit coin|Each sale’s coin/);
});

test("failed account settings never invent notification or privacy switch values", () => {
  const html = view({ mode: "error", settings: null });
  const states = switches(html).map(([name]) => name);
  assert.deepEqual(states, ["Show trader names", "Mouse glow", "Celebrations", "Prevent double buys"]);
  // Every switch whose stored value failed to load says so rather than
  // showing a default: the seven notification switches and the transaction rows. An exact count, so a switch that starts inventing a value
  // is a failure here instead of passing a floor.
  assert.equal((html.match(/Unavailable/g) ?? []).length, 8);
  assert.match(html, /Copy full Blast wallet address/);
});

test("a switch's words turn it too, and never point at one that is not there", () => {
  const names = (html: string) => [...html.matchAll(/<label class="text" for="([^"]+)"><b>([^<]+)<\/b>/g)].map((match) => ({ id: match[1]!, name: match[2]! }));
  const html = view();
  const words = names(html);
  assert.ok(words.length > 5);
  for (const { id, name } of words) {
    const control = html.match(new RegExp(`<button(?=[^>]*id="${id}")[^>]*>`))?.[0] ?? "";
    assert.match(control, /role="switch"/, name);
    assert.ok(control.includes(`aria-label="${name}"`), name);
  }
  assert.ok(!names(view({ mode: "error", settings: null })).some(({ name }) => name === "Transaction delay"));
});
