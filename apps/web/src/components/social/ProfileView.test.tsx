import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import { NO_COST_BASIS } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { ProfileCall, SocialProfileCalls } from "@blast/core/modules/social/contracts/profile-page.ts";
import type { SocialProfile } from "@blast/core/modules/social/contracts/profiles.ts";

import { FIXTURE_NOW } from "../../../test/fixtures/social/feed-fixtures.ts";
import { ProfileAsideCards } from "./profile/ProfileAside";
import { ProfileScreen } from "./profile/ProfileScreen";
import { positionColumns, positionRows } from "./profile/profile-positions";
import type { MoneyPill } from "./profile/profile-pill";
import { ProfileView } from "./ProfileView";
import { SocialViewerProvider } from "./SignInGate";

/** Social-feed UI-06 (canonical UI §6): `/@<callsign>`'s view, rendered on the server as the app router would. */

const KAI: Omit<SocialProfile, "as_of"> = {
  callsign: "kai",
  display_name: "Kai <b>Moreno</b>",
  avatar_url: null,
  x_handle: "kai_x",
  verified: true,
  private: false,
  portfolio_public: false,
};
const AS_OF = { checkpoint: 40_000, timestamp_ms: FIXTURE_NOW - 1_000, lag_ms: 1_000 };

function call(status: ProfileCall["presale"]["status"], over: Partial<ProfileCall> = {}): ProfileCall {
  return {
    presale: { presale_id: `0x${"1".padStart(64, "0")}`, symbol: "KSTL", name: "Kestrel", icon_url: "https://cdn.example/k.png", status, venue: "cetus", start_ms: 0, end_ms: FIXTURE_NOW + 3_600_000, fill_pct: 73, quote_symbol: "USDC", quote_decimals: 6, launched_ms: null, first_unlock_ms: null },
    committed_usd: "300.00",
    committed_atoms: "300000000",
    entry_price_usd: "0.0005",
    price_usd: "0.0021",
    multiple: "4.2000",
    value_usd: "1260.00",
    pnl_usd: "960.00",
    last_commit_ms: FIXTURE_NOW,
    series: null,
    ...over,
  };
}

const CALLS: SocialProfileCalls = {
  calls: [call("trading")],
  track_record: { presales_backed: 1, launched: 1, pnl_usd: "960.00" },
  as_of: AS_OF,
};

const router: AppRouterInstance = {
  bfcacheId: "profile-test",
  back: () => undefined,
  forward: () => undefined,
  refresh: () => undefined,
  push: () => undefined,
  replace: () => undefined,
  prefetch: () => undefined,
};

function at(node: ReactNode, viewer?: { callsign: string | null }): string {
  const tree = viewer ? (
    <SocialViewerProvider signedIn callsign={viewer.callsign} getAccessToken={async () => "token"}>
      {node}
    </SocialViewerProvider>
  ) : node;
  return renderToStaticMarkup(
    <AppRouterContext value={router}>
      <PathnameContext value="/crew/kai">{tree}</PathnameContext>
    </AppRouterContext>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, "");

const PILL: MoneyPill = { total: "$20,115.88", today: { text: "2.41%", dir: "up" }, todayUsd: "$473.20", lifetime: { text: "+$15.0K", dir: "up" }, empty: false };

const HELD = [
  { coin_type: `0x${"a".padStart(64, "0")}::fluff::FLUFF`, symbol: "FLUFF", name: "Fluff", decimals: 9, icon_url: null, balance: "1240000000000", value_usd: "1480.20", basis_usd: "1230.00", basis_complete: true, pnl_usd: "250.20", pnl_multiple: "1.2034" },
  { coin_type: `0x${"b".padStart(64, "0")}::ruggd::RUGGD`, symbol: "RUGGD", name: "Ruggd", decimals: 9, icon_url: null, balance: "8400000000000", value_usd: "214.68", basis_usd: "3620.00", basis_complete: true, pnl_usd: "-3405.32", pnl_multiple: "0.0593" },
] as const;

const ROWS = positionRows([...HELD] as never);
const COLUMNS = positionColumns(ROWS);

function board(over: Partial<Parameters<typeof ProfileScreen>[0]["data"]> = {}) {
  return { own: true, mutuals: { status: "none" as const }, pill: PILL, positions: ROWS, columns: COLUMNS, exportControl: <button type="button">Export CSV</button>, ...over };
}

test("UI-06, KA-2: the server HTML is the public profile with no back bar: identity, check, X chip and Follow", () => {
  const html = at(<ProfileView nowMs={FIXTURE_NOW} profile={KAI} />);
  assert.doesNotMatch(html, /data-back-bar/);
  // Names render as text, never markup.
  assert.ok(html.includes("Kai &lt;b&gt;Moreno&lt;/b&gt;"));
  assert.match(html, /aria-label="Verified"/);
  assert.doesNotMatch(html, /Unverified/);
  assert.match(html, /href="https:\/\/x\.com\/kai_x"[^>]*rel="noopener noreferrer"[^>]*target="_blank"/);
  // A visitor's Follow is the sign-in link back to /@kai.
  assert.match(html, /<a class="btn btn-ink follow" data-gated="sign-in" href="\/sign-in\?next=%2F%40kai">Follow/);
  // The page draws no header of its own: the shell's is the only one (Jose, 2026-12-13).
  assert.doesNotMatch(html, /class="[^"]*pageHeader|<h1[^>]*>Profile</);
  // No viewer part on the server, and none of the presale board that used to be here.
  assert.doesNotMatch(html, /Edit profile|Presale portfolio|Your holdings|Presales backed|Backed, now trading|Created/);
});

test("Ansem's call sign is marked Unverified until the profile has a verified link to @blknoiz06", () => {
  const ansem = { ...KAI, callsign: "ansem", display_name: "Ansem" };
  const loading = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...ansem, x_handle: null, verified: false }} />, { callsign: "ansem" });
  assert.doesNotMatch(loading, /Unverified/);

  const unlinked = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...ansem, x_handle: null, verified: false }} />);
  assert.match(text(unlinked), /@ansemUnverified/);
  assert.doesNotMatch(unlinked, /aria-label="Verified"/);

  const differentX = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...ansem, x_handle: "ansem" }} />);
  assert.match(text(differentX), /@ansemUnverified/);

  const unverifiedX = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...ansem, x_handle: "blknoiz06", verified: false }} />);
  assert.match(text(unverifiedX), /@ansemUnverified/);

  const verifiedX = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...ansem, x_handle: "BlkNoiz06" }} />);
  assert.doesNotMatch(verifiedX, /Unverified/);
  assert.match(verifiedX, /aria-label="Verified"/);
});

test("UI-06: an owner's server HTML uses the profile skeleton until hydration resolves ownership", () => {
  const owner = at(<ProfileView nowMs={FIXTURE_NOW} profile={KAI} />, { callsign: "kai" });
  assert.match(owner, /aria-label="Loading profile"/);
  assert.doesNotMatch(owner, /data-gated="sign-in"/);
});

test("UI-06 (§6.2): a private account shows its identity and the private note, and no money at all", () => {
  const html = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...KAI, private: true }} />);
  assert.match(text(html), /This account is privateTheir actions don&#x27;t appear on Blast\./);
  // The pill and the tabs that depend on the portfolio read are not rendered: nothing is widened.
  assert.doesNotMatch(text(html), /Portfolio\$|Positions|History|Posts/);
});

test("the money pill leads the page, with today's move and every Blast trade beside it", () => {
  const html = at(<ProfileScreen data={board()} nowMs={FIXTURE_NOW} onEdit={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.match(text(html), /Portfolio\$20,115\.88/);
  // The arrow and the sign, not the colour, are what says "up".
  assert.match(text(html), /▲ \+\$473\.20 · 2\.41%/);
  assert.match(text(html), /▲ \+\$15\.0K/);
  assert.match(html, /<span class="vh">up \$473\.20, 2\.41% over 24 hours<\/span>/);
  assert.match(html, /<span class="vh">\+\$15\.0K on every Blast trade<\/span>/);
  assert.match(text(html), /24h/);
  assert.match(text(html), /All time/);
});

test("the three tabs are Positions, History and Posts, and Positions leads", () => {
  const html = at(<ProfileScreen data={board()} nowMs={FIXTURE_NOW} onEdit={() => {}} profile={KAI} />, { callsign: "kai" });
  const tabs = [...text(html).matchAll(/(Positions|History|Posts)/g)].map((match) => match[1]);
  assert.deepEqual(tabs.slice(0, 3), ["Positions", "History", "Posts"]);
});

test("a losing position renders in full and in red, beside a winner that keeps its own colour", () => {
  const html = at(<ProfileScreen data={board()} nowMs={FIXTURE_NOW} onEdit={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.match(html, /data-dir="down"[^>]*>(?:(?!<\/span>).)*−94\.07%/s);
  assert.match(html, /data-dir="up"[^>]*>(?:(?!<\/span>).)*\+20\.34%/s);
  // The loss keeps its full value and its cost: nothing is dropped or abbreviated away.
  assert.match(text(html), /\$214\.68/);
  assert.match(text(html), /\$3\.6K/);
});

test("a coin type is shortened on screen and copied in full", () => {
  const html = at(<ProfileScreen data={board()} nowMs={FIXTURE_NOW} onEdit={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.match(html, /aria-label="Copy the FLUFF coin type"/);
  // The whole type reaches the clipboard; the row shows the symbol.
  assert.ok(html.includes(HELD[0].coin_type));
});

test("a column the whole page cannot answer is not drawn", () => {
  const unpriced = HELD.map((coin) => ({ ...coin, basis_complete: false, basis_usd: null, pnl_usd: null, pnl_multiple: null }));
  const rows = positionRows(unpriced as never);
  const html = at(<ProfileScreen data={board({ positions: rows, columns: positionColumns(rows) })} nowMs={FIXTURE_NOW} onEdit={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.doesNotMatch(text(html), /Cost|P&amp;L/);
  // Value still answers for every row, so it keeps its column.
  assert.match(text(html), /Value/);
});

test("an unanswered coins read is not an empty wallet", () => {
  const html = at(<ProfileScreen data={board({ positions: null })} nowMs={FIXTURE_NOW} onEdit={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.match(text(html), /No positions yet/);
});

test("the export is the owner's alone", () => {
  const own = at(<ProfileScreen data={board()} nowMs={FIXTURE_NOW} onEdit={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.match(text(own), /Export CSV/);
  const other = at(<ProfileScreen data={board({ own: false, exportControl: null })} nowMs={FIXTURE_NOW} onEdit={() => {}} profile={KAI} />, { callsign: "mira" });
  assert.doesNotMatch(text(other), /Export CSV/);
});

test("UI-06 (§5.5): the right column: someone's open calls and the presales backed together; one's own watchlist", () => {
  const open = call("open", { multiple: null, price_usd: null, value_usd: null, pnl_usd: null, committed_usd: "15000.00" });
  const others = at(
    <ProfileAsideCards
      calls={{ ...CALLS, calls: [open] }}
      firstName="Luca"
      hidden={false}
      me={{ created: [], positions: [{ presale: open.presale, committed_usd: "100.00", committed_atoms: "100000000", status: "open", claimed_tokens: null, refunded_usd: null, refunded_atoms: null, value_usd: null, multiple: null, ...NO_COST_BASIS }], watchlist: [], coins: [], vestings: [] }}
      nowMs={FIXTURE_NOW}
      own={false}
    />,
  );
  assert.match(text(others), /In right nowKestrel73% filled · 1h 0m left\$15,000/);
  assert.match(text(others), /Backed together1KestrelYou \$100 · Luca \$15,000Open/);
  const own = at(<ProfileAsideCards calls={null} firstName="Kai" hidden={false} me={{ created: [], positions: [], watchlist: [], coins: [], vestings: [] }} nowMs={FIXTURE_NOW} own />);
  assert.match(text(own), /WatchlistNo saved presales/);
  assert.doesNotMatch(text(own), /In right now|Invites|Referred volume/);
});
