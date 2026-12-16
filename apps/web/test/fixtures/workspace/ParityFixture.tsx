"use client";

import { shellPortfolioSummary } from "#web/components/social/use-shell-portfolio.ts";
import clsx from "clsx";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppShell } from "../../../src/components/blast-ui/AppShell.tsx";
import type { PortfolioSummaryState } from "../../../src/components/blast-ui/portfolio.ts";
import { EditSheetView } from "#web/components/social/profile/EditProfileSheet.tsx";
import { ProfileSkeleton } from "#web/app/(app)/(social)/crew/_profile/ProfileSkeleton.tsx";
import { ProfileScreen } from "#web/app/(app)/(social)/crew/_profile/ProfileScreen.tsx";
import { ConnectionRowsLoading } from "../../../src/components/social/profile/ConnectionsLoading.tsx";
import { EmptyState } from "../../../src/components/blast-ui/EmptyState.tsx";
import { FollowingList, WatchlistList } from "../../../src/components/social/coin-home/sources.tsx";
import { blankDraft } from "@blast/core/modules/social/create/model.ts";
import { PageHeader } from "../../../src/components/blast-ui/PageHeader.tsx";
import { bricolage, geist, geistMono } from "../../../src/components/blast-ui/fonts.ts";
import { QueryProvider } from "../../../src/lib/query/provider.tsx";
import { SocialViewerProvider } from "../../../src/components/social/SignInGate.tsx";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { FeedOverlaysProvider } from "../../../src/components/social/feed-ui/shell-bridge.tsx";
import { WorkspaceHost } from "../../../src/components/social/blast-mode/workspace/WorkspaceHost.tsx";
import { useWorkspace, type WorkspaceOwnerResolver } from "../../../src/components/social/blast-mode/workspace/workspace-context.ts";
import { createWorkspaceStore } from "../../../src/components/social/blast-mode/workspace/model.ts";
import { encodeWorkspace } from "@blast/core/modules/social/blast-workspace/codec.ts";
import { workspaceJournalKey } from "../../../src/components/social/blast-mode/workspace/journal.ts";
import type { PanelSetup } from "@blast/core/modules/social/blast-workspace/setup.ts";
import { CoinPanel } from "../../../src/components/social/blast-mode/workspace/panels/CoinPanel.tsx";
import { PresalesData } from "../../../src/components/social/blast-mode/workspace/PresalesData.tsx";
import type { CoinReads } from "../../../src/components/social/blast-mode/workspace/panels/coin-reads.ts";
import type { SocialPresaleDetail } from "@blast/core/modules/social/contracts/presales.ts";
import type { Competition } from "@blast/core/modules/social/competitions/contracts.ts";
import { PROFILE_PNL } from "../social/profile/pnl-fixtures.ts";
import { WatchlistCard } from "../../../src/components/social/watchlist/WatchlistCard.tsx";
import { NotificationsView } from "../../../src/components/social/notifications/NotificationsView.tsx";
import { CoinList, DiscoverList } from "../../../src/components/social/coin-home/sources.tsx";
import { HomeSections } from "../../../src/components/social/coin-home/HomeSections.tsx";
import { TableCard } from "../../../src/components/social/coin-home/TableFooter.tsx";
import { WatchlistProvider } from "../../../src/components/social/watchlist/Watchlist.tsx";
import { ConnectionsView } from "#web/app/(app)/(social)/crew/_profile/ConnectionsView.tsx";
import homeStyles from "../../../src/components/social/coin-home/CoinHome.module.css";
import { CreateView } from "../../../src/components/social/create/CreateView.tsx";
import { createStore } from "../../../src/components/social/create/create-store.ts";
import { SaleView } from "../../../src/components/presale-pages/SaleView.tsx";
import { SaleAside } from "../../../src/components/presale-pages/SaleAside.tsx";
import { PresalesList } from "../../../src/components/presale-pages/PresalesList.tsx";
import { ProfileTabs } from "#web/app/(app)/(social)/crew/_profile/ProfileTabs.tsx";
import { InvitesPage } from "../../../src/components/social/referrals/InvitesPage.tsx";
import { ProfileFollow } from "#web/app/(app)/(social)/crew/_profile/ProfileFollow.tsx";
import { CompetitionHero } from "../../../src/components/social/competitions/CompetitionHeader.tsx";
import competitionStyles from "../../../src/components/social/competitions/CompetitionScreen.module.css";
import { LaunchRewards } from "../../../src/components/social/launch-rewards/LaunchRewards.tsx";
import { HOME_DEFAULT_QUERY } from "@blast/core/modules/social/contracts/home.ts";
import { CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { CREATE_DEFAULT_FEE_POLICY } from "@blast/core/modules/social/create/model.ts";
import { filledSample } from "../../../../../packages/core/test/fixtures/social/create/create-fixtures.ts";
import { FIXTURE_NOW } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { walletHolderRewardsBody, walletLaunchRewardsBody } from "../../../../../packages/core/test/fixtures/modules/launchpad-coin/rewards-fixtures.ts";
import { proofCoinTypes, proofCoins, proofHistory, proofMarket, proofThread } from "./redesign-fixtures";
import {
  COMPETITION, HAPPENING, HOLDERS, HOME_COINS, INVITEES, MEMBERS_TOTAL, NOW, OPENS, PORTFOLIO, RANK,
  SALE_COINS, SHELL_PORTFOLIO, SHELL_VIEWER, WATCHLIST, homeCoinsByIds, presalesPage, pricesFor, termsDetail, tradingDetail,
} from "./parity-fixtures";

/**
 * Visual proof for #589's parity reads wired in the web app (and #588's
 * scheduled start): production components with invented data
 * (`parity-fixtures.ts`), each inside the wrapper production gives it.
 * `?surface=` picks one, `?variant=` a state of it, `?theme=` the theme,
 * `?shell=member` a signed-in shell (a stand-in viewer and balance).
 * Reads are answered in the page: a fetch stub for the routes these
 * surfaces call (holders, prices, the happening and Home coins reads, the
 * presales list, the viewer's competition rank). There is
 * no wallet, signature, provider or send path; the signed-in surfaces use a
 * stand-in token no server sees.
 */
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
const FIXTURE_WALLET = `0x${"a1".repeat(32)}`;
function profileFixtureRead(url: URL) {
  if (url.pathname.endsWith("/connections")) {
    if (new URLSearchParams(window.location.search).get("variant") === "trader" && !url.searchParams.has("tab")) return json({ followers: 1284, following: 64 });
    const accounts = new URLSearchParams(window.location.search).get("surface") === "connections-follow" ? [{ callsign: "nova", display_name: "Nova", avatar_url: null, verified: false, private: false }] : [];
    return json(url.searchParams.has("tab") ? { accounts, next_cursor: null } : { followers: accounts.length, following: 0 });
  }
  if (url.pathname === "/api/social/card-identities") return json(Object.fromEntries((url.searchParams.get("callsigns") ?? "").split(",").filter(Boolean).map(callsign => [callsign, null])));
  return null;
}
function authenticatedFixtureRead(path: string, init?: RequestInit) {
  const variant = new URLSearchParams(window.location.search).get("variant");
  const paths = ["/api/social/viewer-state", "/api/social/me/home/following", "/api/social/me/watchlist/keys", "/api/social/me/referrals", "/api/social/me/referrals/invitees"];
  if (!paths.includes(path)) return null;
  if (variant === "data-pending") return new Promise<Response>(() => {});
  if (variant === "error") return Promise.resolve(Response.json({ error: { code: "service_unavailable" } }, { status: 503 }));
  if (path.endsWith("viewer-state")) return json({ reactions: {}, follows: { accounts: { nova: true }, presales: {} }, backers: {}, follows_you: {} });
  if (path.endsWith("watchlist/keys")) return json({ keys: variant === "populated" ? SALE_COINS.coins.map(coin => coin.presale_id) : [] });
  if (path.endsWith("invitees")) return json({ invitees: variant === "populated" ? INVITEES : [], next_cursor: null });
  if (path.endsWith("referrals")) return json({ invited: 0, volume_usd: "0.00", unvalued_trades: 0, accounting: { assets: [], share_bps: 6000, as_of_ms: Date.UTC(2026, 9, 29, 16), pending_events: 0 } });
  const request = typeof init?.body === "string" ? JSON.parse(init.body) as { mode?: string } : {};
  if (request.mode === "preview") return json({ mode: "preview", previews: {}, window: "24h", clock_ms: NOW, as_of: SALE_COINS.as_of });
  const coins = variant === "populated" ? SALE_COINS.coins : [];
  return json({ ...SALE_COINS, mode: "coins", coins, page: 1, pages: 1, total: coins.length, following: coins.length, limit: 10, next_cursor: null });
}
function fixtureUrl(input: Parameters<typeof fetch>[0]) {
  return new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
}
function launchpadFixtureRead(path: string) {
  const walletPath = `/api/launchpad/market/wallets/${FIXTURE_WALLET}`;
  if (path === "/api/launchpad/market/status") return json({ provenance: walletHolderRewardsBody(FIXTURE_WALLET, NOW).provenance });
  if (path === `${walletPath}/launch-rewards`) return json({ ...walletLaunchRewardsBody(FIXTURE_WALLET, "live", NOW), launches: [] });
  if (path === `${walletPath}/vault-rewards` || path === `${walletPath}/launch-holder-rewards`) return json({ ...walletHolderRewardsBody(FIXTURE_WALLET, NOW), payouts: [] });
  return null;
}
if (typeof window !== "undefined" && !(window as { __parityFetch?: boolean }).__parityFetch) {
  (window as { __parityFetch?: boolean }).__parityFetch = true;
  const original = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = fixtureUrl(input);
    const path = url.pathname;
    const authenticatedRead = authenticatedFixtureRead(path, init);
    if (authenticatedRead) return authenticatedRead;
    const profileRead = profileFixtureRead(url);
    if (profileRead) return profileRead;
    if (path === "/api/social/home/holders") return json(HOLDERS);
    if (path === "/api/social/prices") return json(pricesFor(url.searchParams.getAll("presale")));
    if (path === "/api/social/happening") return json(HAPPENING);
    if (path === "/api/social/home/coins") return json({ ...homeCoinsByIds(url.searchParams.getAll("presale")), pool_volumes: {} });
    if (path === "/api/social/home/activity") return json({ presale_id: url.searchParams.get("presale"), participants: [], totals: SALE_COINS.coins[0]!.activity, next_cursor: null, window: "24h", clock_ms: NOW, as_of: SALE_COINS.as_of });
    if (path === "/api/social/home/market") return json(proofMarket(url.searchParams.get("coin") ?? proofCoinTypes.KSTL));
    if (path === "/api/social/presales" && (init?.method ?? "GET") === "GET") {
      return json(catalogPage((url.searchParams.get("status") ?? "live") as "live" | "upcoming" | "ended", firstParams?.get("variant")));
    }
    if (path === "/api/social/me/competitions/rank") return json(RANK);
    if (path === "/api/social/me/vesting") return json({ wallet: FIXTURE_WALLET, schedules: [] });
    if (path === `/api/social/presales/${tradingDetail().presale.presale_id}`) return json(tradingDetail());
    // The coin page's ticket (SaleTradePanel) reads the swap's featured competitions: none.
    if (path === "/api/social/competitions") return json({ competitions: [], coins: [], as_of_ms: Date.now(), next_change_at_ms: null });
    return launchpadFixtureRead(path) ?? original(input, init);
  };
}

const noop = () => undefined;
const noSubscription = () => () => {};
// Read once: a surface (the presales list) rewrites the address bar, and the page must keep its surface.
const firstParams = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
const param = (name: string, fallback: string) => () => firstParams?.get(name) ?? fallback;
const getAccessToken = async () => "fixture-token";
/** A signed-in viewer for the surfaces that need one: a stand-in token, no server session. */
function SignedIn({ children, visiting = false }: Readonly<{ children: ReactNode; visiting?: boolean }>) {
  // The ⚡ preset is the shell's, and the shell wraps every route: the profile's own positions read it.
  return (
    <SocialViewerProvider signedIn sessionPending={false} callsign={visiting ? "nova" : "kaimoreno"} getAccessToken={getAccessToken}>
      <PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}>{children}</PresetPrefsProvider>
    </SocialViewerProvider>
  );
}

/* ---------- Blast mode: the coin focus board (Holders) and Discover's Presales rows ---------- */

const coinReads: CoinReads = {
  coin: async () => ({ ...proofCoins.KSTL, price_as_of_ms: Date.now() }),
  chart: async (asset) => proofHistory(asset.coin_type, true),
  holders: async () => proofCoins.KSTL.top_holders ?? null,
  activity: async () => proofThread("KSTL"),
};
function memoryStorage(entries: Readonly<Record<string, string>>) {
  const map = new Map(Object.entries(entries));
  return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) };
}
function blastWorkspace(view: "holders" | "rows") {
  const store = createWorkspaceStore();
  store.add({ panel_id: "A", coin_type: proofCoinTypes.KSTL, presale_id: null, chain: "sui", network: "mainnet" });
  store.setPresentation("focus");
  store.focus("A");
  store.selectDataView("Presales");
  // The holders proof gives the board the width; the rows proof opens Discover on its Presales view.
  store.setDataCollapsed(view === "holders");
  const encoded = encodeWorkspace(store.getSnapshot());
  if (!encoded.ok) throw new Error(encoded.reason);
  return memoryStorage({ [workspaceJournalKey({ actor: { kind: "guest" }, chain: "sui", network: "mainnet" })]: encoded.bytes });
}
const noHistoryReads: CoinReads = { ...coinReads, chart: async () => null };
function FocusPanel({ panel }: Readonly<{ panel: PanelSetup }>) {
  const { dispatch } = useWorkspace();
  return <CoinPanel focus panel_id={panel.panel_id} asset={panel} coin_setup={panel.coin} onSetupChange={(coin) => dispatch.patchPanel(panel.panel_id, { coin })} effective_visibility actions={{ trade: null, authenticated: false, actor_key: "guest", signIn: noop }} reads={firstParams?.get("variant") === "empty" ? noHistoryReads : coinReads} />;
}
function BlastMode({ view }: Readonly<{ view: "holders" | "rows" }>) {
  const [storage] = useState(() => blastWorkspace(view));
  const resolve = useCallback<WorkspaceOwnerResolver>(async () => ({ kind: "guest" }), []);
  return <WorkspaceHost resolveOwner={resolve} ownerKey={`parity-${view}`} entryGeneration={1} onExit={noop} storage={storage} slots={{ panel: FocusPanel, data: { Presales: PresalesData } }} />;
}

/* ---------- Home: the coin cards ---------- */

function Home({ empty }: Readonly<{ empty: boolean }>) {
  const list = { source: "discover" as const, window: "24h" as const, nowMs: NOW, trading: false, sort: "relevant" as const, onSort: noop, page: 1, rows: 10, onPage: noop, onRows: noop };
  return (
    <FeedOverlaysProvider value={{ openCommit: noop, openCommitTo: noop }}>
      <div className={homeStyles.home}>
        <PageHeader title="Home" />
        <div className={homeStyles.board}>
          <HomeSections
            empty={null}
            prefs={{ order: ["coins", "posts", "traders"], hidden: ["posts", "traders"] }}
            sections={{
              coins: { children: <TableCard><>{empty ? <DiscoverList initial={{ ...SALE_COINS, coins: [], total: 0, page: 1, pages: 1, next_cursor: null }} props={list} query={HOME_DEFAULT_QUERY} /> : <CoinList coins={HOME_COINS} props={list} />}</></TableCard> },
              posts: { children: null },
              traders: { children: null },
            }}
          />
        </div>
      </div>
    </FeedOverlaysProvider>
  );
}

/* ---------- Create: the Raise step's Opens ---------- */

function raiseState(variant: string) {
  createStore.reset({
    phase: "ready",
    draftId: "00000000-0000-4000-8000-0000000000f2",
    version: 1,
    fees: CREATE_DEFAULT_FEE_POLICY,
    cetusTiers: { [CREATE_QUOTE_TYPE]: [[200, 10_000]], [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
    bluefinOptions: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
    publish: { available: false, reasons: ["presale_not_deployed"] },
    selfAddress: "0x3f9a8c21d04b7e91a2c5f6e8b3d0794c1e2a5b6f8d9c0e1f2a3b4c5d6e7b1c21",
    nowMs: Date.now(),
    draft: { ...filledSample(), start_ms: OPENS[variant] ?? null },
    step: "raise",
    // The field was left once, so its check shows (as after a blur).
    touched: new Set(["start_ms"]),
  });
  return createStore.get();
}

/* ---------- Pages ---------- */

const NOTIFICATIONS = [
  { id: "2", kind: "fill" as const, title: "Meridian is 73% filled", sub: "You have 1,000 SUI in · 6h left", occurred_at_ms: NOW - 60 * 60_000, read: false, href: "/presale/mrdn", presale: { presale_id: WATCHLIST[3]!.presale_id, name: "Meridian", symbol: "MRDN", icon_url: "" }, actor: null },
];

function useFixturePeriod() {
  const [range, setRange] = useState<"1w" | "1m" | "all">("all");
  const days = range === "1w" ? 7 : 30;
  return { range, setRange, retry: noop, result: range === "all" ? { status: "none" as const } : {
    status: "ready" as const, value: { period: range, start_ms: NOW - days * 86_400_000, end_ms: NOW,
      realized_usd: "100.00", unrealized_change_usd: "-50.00", total_usd: "50.00", capital_usd: "150.00",
      daily_usd: Array.from({ length: days + 1 }, (_, i) => (50 * i / days).toFixed(2)) },
  } } as const;
}

function profileWallet(variant: string) {
  return {
    ...PORTFOLIO,
    commitments: { committed_usd: "850.00", claimable_usd: variant === "empty" ? "0.00" : "32.00" },
    wallet_sync: PROFILE_PNL.wallet_sync,
    coins: variant === "empty" ? [] : PORTFOLIO.coins?.map((coin) => coin.symbol === "KSTL"
      ? { ...coin, value_usd: "200.00" }
      : { ...coin, symbol: "EXT", coin_type: "0xe::coin::EXT" }) ?? [],
  };
}

function profilePnl(variant: string) {
  const mixed = variant === "mixed";
  return {
    ...PROFILE_PNL,
    ...(mixed && { history_complete: false, totals: { realized_usd: null, unrealized_usd: null, total_usd: null } }),
    assets: [...PROFILE_PNL.assets.map((item) => item.symbol === "KSTL"
      ? { ...item, coin_type: proofCoinTypes.KSTL, tracked_balance: "649500000000000", icon_url: null, invested_usd: "400.00", open_trade: { invested_usd: "400.00", realized_usd: "120.00", bought: true, prices: [1.8e-13, 2.4e-13, 2.2e-13, 4.1e-13] } }
      : { ...item, coin_type: proofCoinTypes.LUMN, invested_usd: "500.00", last_closed_trade: { invested_usd: "500.00", realized_usd: "-250.00", bought: true, prices: [10, 9.5, 8, 8.2, 6, 6.7, 5] } }),
      ...(mixed ? [
        { ...PROFILE_PNL.assets[0]!, icon_url: null, symbol: "SABLE", coin_type: "0xc::coin::SABLE", presale_id: "0x" + "c".repeat(64), basis_usd: null, realized_usd: "12.40", unrealized_usd: null, total_usd: null },
        { ...PROFILE_PNL.assets[1]!, symbol: "BLUB", coin_type: "0xd::coin::BLUB", presale_id: "0x" + "d".repeat(64), realized_usd: "0.00", total_usd: "0.00" },
        { ...PROFILE_PNL.assets[1]!, symbol: "NOVA", coin_type: "0xe::coin::NOVA", presale_id: "0x" + "e".repeat(64), basis_usd: null, realized_usd: null, unrealized_usd: null, total_usd: null },
        { ...PROFILE_PNL.assets[1]!, symbol: "OHM", coin_type: "0xf::coin::OHM", presale_id: "0x" + "f".repeat(64), realized_usd: "1426.95", total_usd: "1426.95" },
      ] : []),
    ],
  };
}

function fixtureProfile(variant: string, cover: string | null, own: boolean) {
  return {
    callsign: "kaimoreno",
    display_name: "Kai Moreno",
    bio: "Building Blast. Long everything that trades.",
    cover_url: cover,
    avatar_url: variant === "trader" ? "https://i.blast.test/kai.jpg" : null,
    x_handle: "kai_x",
    verified: variant !== "mixed",
    private: variant === "private",
    portfolio_public: !own,
  };
}

/**
 * The profile board: `own-profile` is the viewer's own (Edit, Share, account navigation and the claim
 * row), `profile` is a visitor's view of the same account with its public portfolio, so the
 * positions rows draw from a real read rather than the live socket.
 */
function ProfileSurface({ surface, variant }: Readonly<{ surface: string; variant: string }>) {
  const own = surface === "own-profile";
  const [editing, setEditing] = useState(false);
  const [cover, setCover] = useState<string | null>(null);
  const editor = <EditSheetView
    open={editing} callsign="kaimoreno" onClose={() => setEditing(false)}
    initial={{ display_name: "Kai Moreno", avatar_url: null, cover_url: cover, picture: "none", source_avatar_url: null, upload_available: true }}
    onSave={async (draft) => {
      if (draft.cover) setCover(draft.cover.kind === "upload" ? draft.cover.preview : null);
      return null;
    }}
  />;
  const period = useFixturePeriod();
  const profile = fixtureProfile(variant, cover, own);
  if (variant === "loading") return <SignedIn><ProfileSkeleton callsign={profile.callsign} nowMs={NOW} own={own} profile={profile} /></SignedIn>;
  const portfolio = profileWallet(variant);
  const pnl = profilePnl(variant);
  return <SignedIn visiting={!own}><ProfileScreen
    data={{
      own,
      onPreview: own ? noop : undefined,
      period: own ? period : undefined,
      ownerPortfolio: own ? {
        state: { status: "ready", summary: shellPortfolioSummary(portfolio, new Map()) },
        address: "0x" + "a1".repeat(32),
        coins: portfolio.coins,
        positions: variant === "error" ? "unavailable" : new Set<string>(),
        hidden: false,
        retryHoldings: noop,
        quickSell: () => ({ held: true, disabled: true, onSell: noop }),
      } : undefined,
      claimable: own && variant !== "empty" ? "32.00" : null,
      pnl: variant === "unscoped" ? { status: "none" } : variant === "error" ? { status: "error" } : { status: "ready", value: variant === "empty" ? { ...pnl, assets: [], totals: { realized_usd: "0.00", unrealized_usd: "0.00", total_usd: "0.00" } } : pnl },
      publicPortfolio: own ? { status: "none" } : { status: "ready", value: portfolio },
    }}
    nowMs={NOW}
    onEdit={() => setEditing(true)}
    sheet={editor}
    onShare={noop}
    profile={profile}
  /></SignedIn>;
}

function PersonalHomeSurface({ surface, variant }: Readonly<{ surface: string; variant: string }>) {
    const pending = variant === "loading";
    const props = { source: "following" as const, window: "24h" as const, nowMs: NOW, trading: false, page: 1, rows: 10, onPage: noop, onRows: noop };
    return <SocialViewerProvider signedIn={!pending} sessionPending={pending} callsign={pending ? null : "kaimoreno"} getAccessToken={getAccessToken}><WatchlistProvider signedIn={!pending} viewerKey="kaimoreno" getAccessToken={getAccessToken}><div className={homeStyles.home}><PageHeader title="Home" /><TableCard>{surface === "following" ? <FollowingList props={props} onDiscover={noop} /> : <WatchlistList props={props} />}</TableCard></div></WatchlistProvider></SocialViewerProvider>;
 }

function RefreshSurface({ surface, variant }: Readonly<{ surface: string; variant: string }>) {
  if (surface === "notifications") return <NotificationsView items={variant === "populated" ? NOTIFICATIONS : []} mode={variant === "loading" || variant === "error" ? variant : variant === "populated" ? "list" : "empty"} nowMs={NOW} />;
  if (surface === "connections") return <><PageHeader title="Followers" /><section className="card">{variant === "loading" ? <ConnectionRowsLoading tab="followers" /> : <EmptyState title="No followers yet" />}</section></>;
  if (surface === "profile" || surface === "own-profile") return <ProfileSurface surface={surface} variant={variant} />;
  if (surface === "following" || surface === "saved") return <PersonalHomeSurface surface={surface} variant={variant} />;
  return null;
}

type ServerFixture = Readonly<{ detail?: SocialPresaleDetail; competition?: Competition; nowMs?: number }>;

function AuthenticatedSurface({ surface, variant }: Readonly<{ surface: string; variant: string }>) {
  const pending = variant === "loading";
  if (surface !== "invites" && surface !== "follow-status" && surface !== "connections-follow") return null;
  const profile = { callsign: "kaimoreno", display_name: "Kai Moreno", avatar_url: null, x_handle: null, verified: false, private: false, portfolio_public: false, as_of: SALE_COINS.as_of };
  return <SocialViewerProvider signedIn={!pending} sessionPending={pending} callsign={pending ? null : "kaimoreno"} getAccessToken={getAccessToken}>{surface === "invites" ? <InvitesPage /> : surface === "connections-follow" ? <ConnectionsView profile={profile} tab="followers" /> : <><PageHeader title="Followers" /><section className="card"><ProfileFollow callsign="nova" /></section></>}</SocialViewerProvider>;
}

function catalogPage(status: Parameters<typeof presalesPage>[0], variant: string | null | undefined) {
  const page = presalesPage(status);
  return variant === "catalog-empty" ? { ...page, presales: [], status_counts: { live: 0, upcoming: 0, ended: 0 } } : page;
}

function PresaleSurface({ surface, variant, snapshot }: Readonly<{ surface: string; variant: string; snapshot?: ServerFixture }>) {
  if (surface === "terms") {
    const detail = snapshot?.detail ?? termsDetail(variant);
    return <SocialViewerProvider signedIn={false} sessionPending={false}><SaleView detail={variant === "empty" ? { ...detail, activity: [] } : detail} nowMs={FIXTURE_NOW} viewerEntry={null} /></SocialViewerProvider>;
  }
  if (surface === "presales") return <SocialViewerProvider signedIn={false} sessionPending={false}><PresalesList initial={catalogPage("live", variant)} nowMs={NOW} sort="ending" status="live" view="list" /></SocialViewerProvider>;
  if (surface === "coin") {
    // The trading coin's page as SalePage draws it; its right column (≥1220) is the real SaleAside.
    const detail = tradingDetail();
    return <SignedIn><SaleView detail={detail} nowMs={FIXTURE_NOW} tradingClaims={<SaleAside compact detail={detail} kit={null} nowMs={FIXTURE_NOW} />} viewerEntry={null} /></SignedIn>;
  }
  return null;
}

function Surface({ surface, variant, snapshot }: Readonly<{ surface: string; variant: string; snapshot?: ServerFixture }>) {
  const specialized = RefreshSurface({ surface, variant }) ?? AuthenticatedSurface({ surface, variant }) ?? PresaleSurface({ surface, variant, snapshot });
  if (specialized) return specialized;
  if (surface === "holders") return null;
  if (surface === "blast-rows") return null;
  if (surface === "watchlist") {
    // The Notifications page with its right column; below 1220px the shell hides that column, so the card follows the list.
    return <><NotificationsView items={NOTIFICATIONS} mode="list" nowMs={NOW} /><NarrowOnly><WatchlistCard nowMs={NOW} rows={variant === "empty" ? [] : WATCHLIST} /></NarrowOnly></>;
  }
  if (surface === "home") return <Home empty={variant === "empty"} />;
  if (surface === "create") return <SignedIn><CreateView onList={noop} onLogo={noop} onRetry={noop} signIn={<a href="/sign-in">Sign in</a>} state={variant === "blank-review" ? (createStore.reset({ ...raiseState(""), draft: blankDraft(), step: "review" }), createStore.get()) : raiseState(variant)} /></SignedIn>;
  if (surface === "sections") return <ProfileTabs callsign="kaimoreno" holdings={null} nowMs={NOW} own />;
  if (surface === "competitions") return <SignedIn><div className={competitionStyles.screen}><PageHeader title="Competitions" /><CompetitionHero competition={snapshot?.competition ?? COMPETITION} membersTotal={MEMBERS_TOTAL} nowMs={snapshot?.nowMs ?? NOW} /></div></SignedIn>;
  if (surface === "rewards") return <SignedIn><PageHeader title="Rewards" /><LaunchRewards active addresses={[FIXTURE_WALLET]} hidden={false} /></SignedIn>;
  return <p>Unknown surface.</p>;
}

const narrowQuery = "(max-width: 1219px)";
const narrow = () => window.matchMedia(narrowQuery).matches;
const subscribeNarrow = (change: () => void) => { const media = window.matchMedia(narrowQuery); media.addEventListener("change", change); return () => media.removeEventListener("change", change); };
/** What the shell's right column holds, drawn in the page where the shell hides that column (below 1220px). */
function NarrowOnly({ children }: Readonly<{ children: ReactNode }>) {
  const shown = useSyncExternalStore(subscribeNarrow, narrow, () => false);
  return shown ? <div data-parity-narrow="" style={{ display: "grid", gap: "0.75rem", margin: "0.75rem 0" }}>{children}</div> : null;
}

function fixtureShellPortfolio(variant: string, member: boolean, surface: string): PortfolioSummaryState {
  if (!member) return { status: "unavailable" };
  if (variant === "loading") return { status: "loading" };
  if (surface === "own-profile") return { status: "ready", summary: shellPortfolioSummary(profileWallet(variant), new Map()) };
  return SHELL_PORTFOLIO;
}

export function ParityFixture({ initial }: Readonly<{ initial?: { surface: string; variant: string; theme: string; shell: string; transition: string } & ServerFixture }>) {
  const [resolved, setResolved] = useState(false);
  useEffect(() => {
    performance.mark("fixture-hydrated");
    if (!initial?.transition) return;
    const timeout = setTimeout(() => { performance.mark("fixture-data-ready"); setResolved(true); }, 700);
    return () => clearTimeout(timeout);
  }, [initial?.transition]);
  // The server renders light settings; the client reads ?theme=, ?surface= and ?variant= without a hydration mismatch.
  const theme = useSyncExternalStore(noSubscription, param("theme", "light"), () => initial?.theme ?? "light");
  const surface = useSyncExternalStore(noSubscription, param("surface", initial?.surface ?? "own-profile"), () => initial?.surface ?? "");
  const requestedVariant = useSyncExternalStore(noSubscription, param("variant", ""), () => initial?.variant ?? "");
  const variant = initial?.transition ? resolved ? initial.transition : "loading" : requestedVariant;
  const shell = useSyncExternalStore(noSubscription, param("shell", "visitor"), () => initial?.shell ?? "visitor");
  const member = shell === "member" && variant !== "visitor";
  const shellPortfolio = fixtureShellPortfolio(variant, member, surface);
  const aside = surface === "watchlist" ? <WatchlistCard nowMs={NOW} rows={variant === "empty" ? [] : WATCHLIST} /> : surface === "coin" ? <SignedIn><SaleAside detail={tradingDetail()} kit={null} nowMs={FIXTURE_NOW} /></SignedIn> : undefined;
  const overlays = surface === "holders" ? <BlastMode view="holders" /> : surface === "blast-rows" ? <BlastMode view="rows" /> : undefined;
  return (
    <div className={clsx(geist.variable, geistMono.variable, bricolage.variable)} data-blast-ui="" data-theme={theme} data-fixture-surface={surface} data-fixture-variant={variant} data-fixture-resolved={resolved || undefined}>
      <QueryProvider>
        <AppShell signedIn={member} viewer={member ? SHELL_VIEWER : null} portfolio={shellPortfolio} signInHref="/sign-in" aside={aside} overlays={overlays}>
          {surface === "" ? null : <Surface surface={surface} variant={variant} snapshot={initial} />}
        </AppShell>
      </QueryProvider>
    </div>
  );
}
