import assert from "node:assert/strict";
import test from "node:test";
import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import type { SocialProfile } from "@blast/core/modules/social/contracts/profiles.ts";

import { PositionList } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { position } from "#web/components/social/profile/use-marked-holdings.ts";
import type { PortfolioCoin } from "@blast/core/web/contracts/portfolio.ts";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";

import { listedType } from "../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { PROFILE_PNL } from "../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { FIXTURE_NOW } from "../../../test/fixtures/social/feed-fixtures.ts";
import { ProfileScreen, type ProfileScreenData } from "#web/app/(app)/(social)/crew/_profile/ProfileScreen.tsx";
import { LOADING_READ, type ProfileRead } from "#web/app/(app)/(social)/crew/_profile/use-profile-read.ts";
import { PENDING_WALLETS } from "#web/app/(app)/(social)/crew/_profile/use-profile-wallets.ts";
import { ProfileView } from "#web/app/(app)/(social)/crew/_profile/ProfileView.tsx";
import { SocialViewerProvider } from "./SignInGate";

/**
 * `/@<callsign>`: who they are, how much they made, then what they hold, traded, launched and
 * called. Yours and anyone else's are one layout; yours adds Edit and the account menu.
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
  assert.match(html, /href="https:\/\/x\.com\/kai_x"[^>]*rel="noopener noreferrer"[^>]*target="_blank"[^>]*>.*?@kai_x/);
  // A visitor's Follow is the kit's pink pill, the sign-in link back to /@kai.
  const follow = html.match(/<a\b[^>]*data-gated="sign-in"[^>]*>Follow\b/)?.[0] ?? "";
  assert.match(follow, /class="k-btn pri lg(?: [^"]+)?"/);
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
  assert.match(text(unlinked), /@ansem.*Unverified/);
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

const OWN: ProfileScreenData = { own: true, wallets: PENDING_WALLETS, read: LOADING_READ };
const NONE: ProfileRead = { pnl: { status: "none" }, worth: null, holdings: { status: "none" } };
const screen = (data: Partial<ProfileScreenData>, profile = KAI) => at(
  <ProfileScreen data={{ ...OWN, ...data }} nowMs={FIXTURE_NOW} onEdit={() => {}} onShare={() => {}} profile={profile} />, { callsign: "kai" });
const period = (range: "all" | "1w", result: NonNullable<ProfileRead["period"]>["result"] = { status: "none" }) => ({ range, result, setRange: () => {}, retry: () => {} });

const KITE = `0x${"4b".repeat(32)}::kite::KITE`;
const kite = { key: KITE, coinType: KITE, symbol: "KITE", name: "Kite", amount: "20 KITE", value: "$52.80", gain: null, usd: 52.8, small: false };
const list = (coin: ComponentProps<typeof PositionList>["coins"][number]) => at(<PositionList coins={[coin]} empty={null} hideSmallBalances onHideSmallBalancesChange={() => {}} onOpen={() => {}} />);

test("a holding with no known cost keeps its value and says why, without inventing a gain", () => {
  const row = list({ ...kite, gainMissing: { note: "The purchase cost is unknown." } });
  assert.match(text(row), /\$52\.80/);
  assert.match(row, /title="The purchase cost is unknown\."/);
  assert.doesNotMatch(text(row), /\$0\.00/);
  const hidden = list({ ...kite, value: "••••", gainMissing: { text: "••••" } });
  assert.match(text(hidden), /••••/);
  assert.doesNotMatch(hidden, /52\.80|unknown/);
});

test("a holding row tells real coins apart: Blast's check after the ticker, and one button that copies the full type", () => {
  const verified = list({ ...kite, verified: true });
  assert.match(verified, /aria-label="Verified"/);
  assert.match(verified, /aria-label="Copy the KITE coin address"/);
  // Copy stands beside the name's own button, never inside it, so a tap copies without opening the position.
  assert.doesNotMatch(verified, /<button[^>]*aria-haspopup="dialog"[^>]*>(?:(?!<\/button>).)*Copy the KITE/s);
  assert.doesNotMatch(list(kite), /Verified/);
  // Every row copies, SUI and Blast's own V1 coins too: a missing icon reads as a broken row.
  assert.match(list({ ...kite, key: "sui", symbol: "SUI", coinType: "0x2::sui::SUI" }), /Copy the SUI coin address/);
});

test("a holding carries Home's verified rule: Blast's team check, or one of Blast's own V1 coins", () => {
  const held = (coin_type: string, verified_team?: true) => position({ coin_type, symbol: "X", balance: "1", value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, ...(verified_team ? { verified_team } : {}) } as PortfolioCoin, false);
  assert.equal(held(KITE).verified, false);
  assert.equal(held(KITE, true).verified, true);
  assert.equal(held(KITE).coinType, KITE);
  assert.equal(held(listedType("OLDIE")).verified, true);
});

test("without a record the card says so and never reads $0.00; what is owed still has its Claim", () => {
  const missing = screen({ read: { ...NONE, period: period("all") } });
  assert.match(text(missing), /Connect a wallet to see positions\./);
  assert.match(text(missing), /No trading record yet\./);
  assert.doesNotMatch(text(missing), /PnL card|Presale claims|\$0\.00/);
  const claims = text(screen({ read: { ...NONE, period: period("all") }, claimable: "32.00" }));
  assert.match(claims, /Presale claims \$32\.00Claim/);
  assert.doesNotMatch(claims, /PnL card/);
  const failed = text(screen({ read: { ...NONE, pnl: { status: "error" } } }));
  assert.doesNotMatch(failed, /No trading record yet|\$0\.00/);
  assert.match(failed, /Trading record unavailable\./);
  const quiet = { ...PROFILE_PNL, assets: [], totals: { total_usd: "0.00", realized_usd: "0.00", unrealized_usd: "0.00" } };
  assert.match(text(screen({ read: { ...NONE, pnl: { status: "ready", value: quiet } } })), /\$0\.00.*No trades yet/, "a wallet that never traded made nothing, which is a result");
  assert.doesNotMatch(text(screen({ read: { ...NONE, pnl: { status: "ready", value: { ...quiet, totals: { ...quiet.totals, total_usd: "12.00" } } } } })), /No trades yet/, "a result came from trades");
});

test("the record reads the total first, then its parts, then the coins that made it; a sync keeps the known total", () => {
  const read: ProfileRead = { ...NONE, worth: "$1,204", pnl: { status: "ready", value: PROFILE_PNL }, period: period("all") };
  const ready = screen({ read });
  assert.match(text(ready), /−\$170\.00.*Portfolio \$1,204.*Realized −\$130\.00.*Unrealized −\$40\.00.*Best coins.*KSTL\+\$80/);
  assert.match(ready, /aria-label="PnL range"/);
  assert.match(text(ready), /PnL card/);
  const syncing = text(screen({ read: { ...read, pnl: { status: "ready", value: { ...PROFILE_PNL, wallet_sync: { ...PROFILE_PNL.wallet_sync, status: "syncing" } } as never } } }));
  assert.match(syncing, /−\$170\.00/);
  assert.match(syncing, /PnL card/);
  assert.doesNotMatch(text(screen({ read, hidden: true })), /170|130|80|1,204/);
});

test("the selected range is independent of the lifetime result", () => {
  const weekly = { period: "1w" as const, start_ms: 0, end_ms: 604800000, realized_usd: "12.00", unrealized_change_usd: "1.00",
    total_usd: "13.00", capital_usd: "100.00", daily_usd: [] };
  const week = text(screen({ read: { ...NONE, period: period("1w", { status: "ready", value: weekly }) } }));
  assert.match(week, /\+\$13\.00\+13(?:\.0)?%.*Realized \+\$12\.00.*Unrealized change \+\$1\.00/);
  const unread = text(screen({ read: { ...NONE, pnl: { status: "ready", value: PROFILE_PNL }, period: period("1w") } }));
  assert.doesNotMatch(unread, /170\.00|\$0\.00|PnL card/, "a week that was not read never borrows the lifetime total");
});

test("a coin without a dollar value is skipped and named, with an approximate total instead of a blank record", () => {
  const unvalued = { presale_id: null, launch_id: `0x${"c".repeat(64)}`, coin_type: "0xc::coin::QSUI", symbol: "QSUI", icon_url: null,
    tracked_balance: "5", basis_usd: null, realized_usd: null, unrealized_usd: null, total_usd: null };
  const value = { ...PROFILE_PNL, totals: { realized_usd: null, unrealized_usd: null, total_usd: null }, assets: [...PROFILE_PNL.assets, unvalued] };
  const record = (over: ProfileRead["period"]) => text(screen({ read: { ...NONE, pnl: { status: "ready", value }, period: over } }));
  const all = record(period("all"));
  assert.match(all, /≈\u00a0−\$170\.00.*Realized −\$130\.00.*Unrealized −\$40\.00.*Skips QSUI/);
  // Owner rule: a shown total always has its card, which carries the same figure and names what it skips.
  assert.match(all, /PnL card/);
  const week = { period: "1w" as const, start_ms: 0, end_ms: 1, realized_usd: null, unrealized_change_usd: null, total_usd: null, capital_usd: null, daily_usd: [] };
  const empty = record(period("1w", { status: "ready", value: week }));
  assert.match(empty, /No 7-day total: Blast can’t add up every trade\./);
  assert.doesNotMatch(empty, /Skips|≈|170\.00|PnL card/, "no total, no card");
  const estimate = { total_usd: "4.20", realized_usd: "5.00", unrealized_change_usd: "-0.80", excluded: ["QSUI"] };
  const approx = record(period("1w", { status: "ready", value: { ...week, estimate } }));
  assert.match(approx, /≈\u00a0\+\$4\.20.*Realized \+\$5\.00.*Unrealized change −\$0\.80.*Skips QSUI/);
  assert.match(approx, /PnL card/);
  assert.doesNotMatch(approx, /No 7-day total/);
  // Several names take a narrow card's whole line, so it counts them there.
  const several = record(period("1w", { status: "ready", value: { ...week, estimate: { ...estimate, excluded: ["QSUI", "NOGAS"] } } }));
  assert.match(several, /Skips 2 coins.*Skips QSUI and NOGAS/);
  assert.doesNotMatch(approx, /Skips 1 coin/);
});

test("your page and anyone else's are one layout: yours adds Edit, the menu and Orders", () => {
  const own = screen({});
  assert.match(text(own), /EditShare/);
  assert.match(text(own), /ProfileHistoryPresalesThesesClaimsVestingInvitesSettings/);
  for (const hash of ["presales", "theses", "settings", "invites", "claims", "vesting"]) assert.ok(own.includes(`href="#${hash}"`), hash);
  assert.match(text(own), /PositionsTradesThesesLaunchesCallsOrders/);
  const other = screen({ own: false });
  assert.doesNotMatch(other, /href="#(?:vesting|settings|invites|claims)"/);
  assert.match(text(other), /FollowShare|Share/);
  assert.match(text(other), /PositionsTradesThesesLaunchesCalls/);
  assert.doesNotMatch(text(other), /History|Orders|Preview|This account is private/);
  for (const html of [own, other]) {
    assert.match(html, /aria-label="Trading record"/);
    assert.match(html, /aria-selected="true"[^>]*>(?:<[^>]*>)*Positions/);
  }
});

test("a thesis stands under the name; nobody is asked for one", () => {
  const written = { ...KAI, bio: "Sui gaming <first>" };
  for (const own of [true, false]) assert.match(screen({ own }, written), /Sui gaming &lt;first&gt;/);
  for (const own of [true, false]) assert.doesNotMatch(text(screen({ own })), /Add a bio/);
});

test("the claim row shows only when something is owed and amounts are shown", () => {
  const read: ProfileRead = { ...NONE, pnl: { status: "ready", value: PROFILE_PNL } };
  assert.match(text(screen({ read, claimable: "32.00" })), /Presale claims \$32\.00Claim/);
  for (const data of [{ claimable: "0.00" }, { claimable: "32.00", hidden: true }, { claimable: null }]) {
    assert.doesNotMatch(text(screen({ read, ...data })), /Presale claims|32\.00/);
  }
  const value = { ...PROFILE_PNL, assets: [], totals: { total_usd: null, realized_usd: "0.00", unrealized_usd: null } };
  const unknown = text(screen({ read: { ...NONE, pnl: { status: "ready", value } } }));
  assert.match(unknown, /Realized \$0\.00/);
  assert.doesNotMatch(unknown, /Unrealized|Realized Unavailable/);
});
