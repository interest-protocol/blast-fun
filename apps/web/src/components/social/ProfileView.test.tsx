import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import type { SocialProfile } from "@blast/core/modules/social/contracts/profiles.ts";

import { ProfilePositionRow } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { position } from "#web/components/social/profile/use-marked-holdings.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";

import { PROFILE_PNL } from "../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { FIXTURE_NOW } from "../../../test/fixtures/social/feed-fixtures.ts";
import { ProfileScreen, type ProfileScreenData } from "#web/app/(app)/(social)/crew/_profile/ProfileScreen.tsx";
import { ProfileView } from "#web/app/(app)/(social)/crew/_profile/ProfileView.tsx";
import { SocialViewerProvider } from "./SignInGate";

/**
 * `/@<callsign>` after the 2026-12-11 "Profile is the only place" board: one 920px column of
 * who you are, your record and your sections, with the doors to Settings, Invites and Claims.
 */

const KAI: Omit<SocialProfile, "as_of"> = {
  callsign: "kai",
  display_name: "Kai <b>Moreno</b>",
  avatar_url: null,
  x_handle: "kai_x",
  verified: true,
  private: false,
  portfolio_public: false,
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
  // The ⚡ preset is the shell's, so the shell's provider stands in for it here.
  return renderToStaticMarkup(
    <AppRouterContext value={router}>
      <PathnameContext value="/crew/kai"><PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>{tree}</PresetPrefsProvider></PathnameContext>
    </AppRouterContext>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, "");

test("the server HTML is the public profile on the board's card: identity, check, X, Follow and the sections", () => {
  const html = at(<ProfileView nowMs={FIXTURE_NOW} profile={KAI} />);
  assert.doesNotMatch(html, /data-back-bar/);
  // Names render as text, never markup.
  assert.ok(html.includes("Kai &lt;b&gt;Moreno&lt;/b&gt;"));
  assert.match(html, /aria-label="Verified"/);
  assert.doesNotMatch(html, /Unverified/);
  assert.match(html, /href="https:\/\/x\.com\/kai_x"[^>]*rel="noopener noreferrer"[^>]*target="_blank"/);
  // A visitor's Follow is the kit's pink pill, the sign-in link back to /@kai.
  const follow = html.match(/<a\b[^>]*data-gated="sign-in"[^>]*>Follow\b/)?.[0] ?? "";
  assert.match(follow, /class="k-btn pri sm(?: [^"]+)?"/);
  assert.match(follow, /href="\/sign-in\?next=%2F%40kai"/);
  // The board's three cards and nothing of the old page: no presale tiles, no gold card, no right column.
  assert.match(html, /aria-label="Kai &lt;b&gt;Moreno&lt;\/b&gt;&#x27;s profile"/);
  assert.doesNotMatch(text(html), /Presales backed|Backed, now trading|Presale portfolio|Your holdings|Sharing activity/);
  // The viewer's own doors never appear to a visitor.
  assert.doesNotMatch(html, /Edit|>Settings<|>Invites<|>Claims</);
});

test("Ansem's call sign is marked Unverified until the profile has a verified link to @blknoiz06", () => {
  const ansem = { ...KAI, callsign: "ansem", display_name: "Ansem" };
  const loading = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...ansem, x_handle: null, verified: false }} />, { callsign: "ansem" });
  assert.doesNotMatch(loading, /Unverified/);

  const unlinked = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...ansem, x_handle: null, verified: false }} />);
  assert.match(text(unlinked), /@ansemUnverified/);
  assert.doesNotMatch(unlinked, /aria-label="Verified"/);

  const differentX = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...ansem, x_handle: "ansem" }} />);
  assert.match(text(differentX), /Unverified/);
  assert.doesNotMatch(differentX, /aria-label="Verified"/);

  const verifiedX = at(<ProfileView nowMs={FIXTURE_NOW} profile={{ ...ansem, x_handle: "BlkNoiz06" }} />);
  assert.doesNotMatch(verifiedX, /Unverified/);
  assert.match(verifiedX, /aria-label="Verified"/);
});

test("an owner's server HTML uses the profile skeleton until hydration resolves ownership", () => {
  const owner = at(<ProfileView nowMs={FIXTURE_NOW} profile={KAI} />, { callsign: "kai" });
  assert.match(owner, /aria-label="Loading profile"/);
  assert.match(owner, /aria-busy="true"/);
  assert.doesNotMatch(owner, /data-gated="sign-in"/);
});

const OWN: ProfileScreenData = { own: true, pnl: { status: "loading" } };

test("a marked holding keeps its value and cost explanation without inventing a gain", () => {
  const coin = { key: "kite", symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", gain: null };
  const marked = at(<ProfilePositionRow coin={{ ...coin, gainMissing: { note: "The purchase cost is unknown." } }} />);
  assert.match(marked, /aria-label="\$52\.80\. Why is KITE gain unavailable\?"/);
  assert.match(text(marked), /\$52\.80/);
  assert.doesNotMatch(text(marked), /—|\$0\.00/);
  const hidden = at(<ProfilePositionRow coin={{ ...coin, value: "••••", gainMissing: { text: "••••" } }} />);
  assert.match(text(hidden), /••••/);
  assert.doesNotMatch(hidden, /52\.80|gain unavailable/);
});

test("a holding row tells real coins apart: Blast's check after the ticker and the short address that copies the full type", () => {
  const coin = { key: "kite", symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", gain: null };
  const KITE = `0x${"4b".repeat(32)}::kite::KITE`;
  const verified = at(<ProfilePositionRow coin={coin} coinType={KITE} holding="20 KITE" verified onOpen={() => {}} action="Sell" />);
  assert.match(verified, /aria-label="Known deployer"/);
  assert.match(verified, /data-typed=""/);
  // The copy control sits outside the row's own button and Sell, so a tap copies without opening the position.
  const copy = new JSDOM(verified).window.document.querySelector('button[aria-label$="Copy full coin address"]')!;
  assert.equal(copy.getAttribute("aria-label"), "0x4b4b…4b4b. Copy full coin address");
  assert.equal(copy.textContent, "0x4b4b…4b4b");
  assert.equal(copy.getAttribute("title"), KITE);
  assert.equal(copy.parentElement!.closest("button"), null);
  // The address stacks under the name in one column, so the mark, the figures and Sell are the row's own children
  // and centre on all three lines, not on the first two (Jose, 2026-12-18: they sat about 9px high).
  const row = copy.closest('[data-slot="profile-position"]')!;
  const stack = copy.parentElement!.parentElement!;
  assert.equal(stack.parentElement, row);
  assert.ok(stack.querySelector('button[aria-haspopup="dialog"]'), "the name and the address share one column");
  assert.equal(row.children.length, 4, "mark, name with address, figures, Sell");
  const plain = at(<ProfilePositionRow coin={coin} coinType={KITE} holding="20 KITE" />);
  assert.doesNotMatch(plain, /Known deployer/);
  assert.match(plain, /aria-label="0x4b4b…4b4b\. Copy full coin address"/);
  // A core coin reads by name, as in the Swap picker.
  const sui = at(<ProfilePositionRow coin={{ ...coin, key: "sui", symbol: "SUI" }} coinType="0x2::sui::SUI" holding="12.5 SUI" />);
  assert.doesNotMatch(sui, /Copy full coin address|data-typed/);
});

test("a holding carries Home's verified rule: Blast's team check, or one of Blast's own V1 coins", () => {
  const held = (coin_type: string, verified_team?: true) => position({ coin_type, symbol: "X", balance: "1", value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, ...(verified_team ? { verified_team } : {}) } as PortfolioCoin, false);
  const KITE = `0x${"4b".repeat(32)}::kite::KITE`;
  assert.equal(held(KITE).verified, false);
  assert.equal(held(KITE, true).verified, true);
  assert.equal(held(KITE).coinType, KITE);
  assert.equal(held("0xc466c28d87b3d5cd34f3d5c088751532d71a38d93a8aae4551dd56272cfb4355::manifest::MANIFEST").verified, true);
});

test("a missing scoped record leaves positions and verified claims available until a scoped response arrives", () => {
  const period = { range: "all" as const, result: { status: "none" as const }, setRange: () => {}, retry: () => {} };
  const screen = (pnl: ProfileScreenData["pnl"], claimable: string | null) =>
    at(<ProfileScreen data={{ ...OWN, pnl, period, claimable }} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />, { callsign: "kai" });
  const missing = screen({ status: "none" }, null);
  assert.match(text(missing), /Connect a wallet to see positions\./);
  assert.doesNotMatch(text(missing), /TradesPortfolio/);
  assert.doesNotMatch(missing, /Trading record|Trading PnL period|PnL card|Try again|Presale claims|\$0\.00/);
  const claims = screen({ status: "none" }, "32.00");
  assert.match(text(claims), /Presale claims \$32\.00Claim/);
  assert.doesNotMatch(claims, /Trading record|PnL card|Try again/);
  const ready = screen({ status: "ready", value: PROFILE_PNL }, null);
  assert.match(ready, /Trading PnL period/);
  assert.match(ready, /PnL card/);
  // A sync in progress keeps the known total on the headline, so it keeps the card beside it too.
  const syncing = screen({ status: "ready", value: { ...PROFILE_PNL, wallet_sync: { ...PROFILE_PNL.wallet_sync, status: "syncing" } } as never }, null);
  assert.match(text(syncing), /−\$170\.00/);
  assert.match(syncing, />PnL card</);
});

test("the selected interval is independent of the lifetime result", () => {
  const weekly = { period: "1w" as const, start_ms: 0, end_ms: 604800000, realized_usd: "12.00", unrealized_change_usd: "1.00",
    total_usd: "13.00", capital_usd: "100.00", daily_usd: [] };
  const screen = (week: boolean) => at(<ProfileScreen data={{ own: true,
    period: { range: "1w", result: week ? { status: "ready", value: weekly } : { status: "none" }, setRange: () => {}, retry: () => {} },
    pnl: week ? { status: "none" } : { status: "ready", value: PROFILE_PNL },
  }} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.match(text(screen(true)), /7 days.*\+\$13\.00/);
  const fallback = screen(false);
  assert.match(text(fallback), /Select All to see lifetime PnL/);
  assert.doesNotMatch(fallback, /170\.00|PnL card/);
});

test("a coin without a dollar value is skipped and named, with an approximate total instead of a blank record", () => {
  const unvalued = { presale_id: null, launch_id: `0x${"c".repeat(64)}`, coin_type: "0xc::coin::QSUI", symbol: "QSUI", icon_url: null,
    tracked_balance: "5", basis_usd: null, realized_usd: null, unrealized_usd: null, total_usd: null };
  const pnl = { ...PROFILE_PNL, totals: { realized_usd: null, unrealized_usd: null, total_usd: null }, assets: [...PROFILE_PNL.assets, unvalued] };
  const screen = (period: NonNullable<ProfileScreenData["period"]>) => at(<ProfileScreen data={{ ...OWN, pnl: { status: "ready", value: pnl }, period }}
    nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />, { callsign: "kai" });
  const allHtml = screen({ range: "all", result: { status: "none" }, setRange: () => {}, retry: () => {} });
  const all = text(allHtml);
  assert.match(all, /≈\u00a0−\$170\.00Realized −\$130\.00 · Unrealized −\$40\.00Skips QSUI/);
  // Owner rule: a shown total always has its card, which carries the same figure and names what it skips.
  assert.match(allHtml, />PnL card</);
  const week = { period: "1w" as const, start_ms: 0, end_ms: 1, realized_usd: null, unrealized_change_usd: null, total_usd: null, capital_usd: null, daily_usd: [] };
  const empty = text(screen({ range: "1w", result: { status: "ready", value: week }, setRange: () => {}, retry: () => {} }));
  assert.match(empty, /PnL · 7 days.*No 7-day total: Blast can’t value every trade in this range\./);
  assert.doesNotMatch(empty, /Skips|≈|170\.00|PnL card/, "no total, no card");
  const estimate = { total_usd: "4.20", realized_usd: "5.00", unrealized_change_usd: "-0.80", excluded: ["QSUI"] };
  const approx = text(screen({ range: "1w", result: { status: "ready", value: { ...week, estimate } }, setRange: () => {}, retry: () => {} }));
  assert.match(approx, /PnL · 7 days.*≈\u00a0\+\$4\.20Realized \+\$5\.00 · Change in unrealized −\$0\.80Skips QSUI/);
  assert.match(approx, /PnL card/);
  assert.doesNotMatch(approx, /No 7-day total/);
});

test("one's own profile: Edit and Share, account navigation, the record and the sections", () => {
  const html = at(<ProfileScreen data={OWN} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.match(text(html), /EditShare/);
  assert.match(text(html), /ProfileHistoryPresalesThesesClaimsVestingInvitesSettings/);
  assert.match(html, /href="#presales"/);
  assert.match(html, /href="#theses"/);
  assert.match(html, /href="#settings"/);
  assert.match(html, /href="#invites"/);
  assert.match(html, /href="#claims"/);
  assert.match(html, /href="#vesting"/);
  assert.match(text(html), /PnL · All time/);
  assert.doesNotMatch(text(html), /TradesPortfolio/, "the owner's profile is the portfolio, with no nested tabs");
  // Someone else's: Follow and Share, no doors.
  const other = at(<ProfileScreen data={{ ...OWN, own: false }} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />, { callsign: "mira" });
  assert.doesNotMatch(other, /href="#vesting"|href="#settings"|href="#invites"|href="#claims"/);
  assert.match(text(other), /Share/);
  assert.doesNotMatch(text(other), /History|Export CSV|Coin card/);
});

test("the record headline carries the PnL with its scope, and the claim row only when something is owed", () => {
  const pnl: ProfileScreenData["pnl"] = {
    status: "ready",
    value: {
      scope: "indexed_sale_coins",
      period: "since_launch",
      addresses: [],
      assets: [],
      totals: { realized_usd: "6.20", unrealized_usd: "12.20", total_usd: "18.40" },
      history_complete: true,
      wallet_sync: { status: "complete" },
      as_of: { checkpoint: 1, timestamp_ms: FIXTURE_NOW, lag_ms: 0 },
    } as never,
  };
  const owed = at(<ProfileScreen data={{ ...OWN, pnl, claimable: "32.00" }} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.match(text(owed), /\+\$18\.40/);
  assert.match(text(owed), /Realized \+\$6\.20 · Unrealized \+\$12\.20/);
  assert.match(text(owed), /Presale claims \$32\.00Claim/);
  for (const data of [{ claimable: "0.00" }, { claimable: "32.00", hidden: true }, { claimable: null }]) {
    const html = at(<ProfileScreen data={{ ...OWN, pnl, ...data }} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />, { callsign: "kai" });
    assert.doesNotMatch(text(html), /Presale claims|32\.00/);
  }
  const partial = { ...pnl, value: { ...pnl.value, totals: { total_usd: null, realized_usd: "0.00", unrealized_usd: null } } };
  const unknown = at(<ProfileScreen data={{ ...OWN, pnl: partial }} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.match(text(unknown), /Realized \$0\.00/);
  assert.doesNotMatch(text(unknown), /—|Unrealized|Realized Unavailable/);
  const nothing = at(<ProfileScreen data={{ ...OWN, pnl }} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />, { callsign: "kai" });
  assert.doesNotMatch(text(nothing), /Presale claims/);
});

test("every profile is public: a visitor sees the record on any account", () => {
  const html = at(<ProfileScreen data={{ ...OWN, own: false }} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={KAI} />);
  assert.match(text(html), /PnL · All time/);
  assert.doesNotMatch(text(html), /This account is private/);
});
