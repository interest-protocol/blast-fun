import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { httpsProjectUrl, poolCoinMetadata } from "@blast/core/modules/launchpad-coin/pool-coin-metadata.ts";
import {
  APP_HOME_COLUMN_ROWS,
  APP_HOME_DEFAULT_WINDOW,
  APP_HOME_COLUMNS,
  APP_HOME_PROGRESS_CUT_BPS,
  type AppHome,
  type AppHomeColumn,
  type AppHomeCoin,
  type AppHomeLinks,
} from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_QUERY, isHomeWindow, type HomeCoin, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { normalizeSaleLink, normalizeTelegram, normalizeXHandle } from "@blast/core/modules/social/sales/validate.ts";
import { readStep } from "@blast/server/modules/social/read-steps.ts";
import {
  assembleCoins,
  curveOf,
  isKnownDeployer,
  selectHomeDiscoverPage,
  type Candidate,
  type HomeDiscoverBase,
  type HomeReadContext,
} from "./coins.ts";
import { pageOf } from "./rank.ts";

/**
 * `window`: absent is `APP_HOME_DEFAULT_WINDOW`; once, one of `HOME_WINDOWS`.
 * Any other parameter is refused too, so each window has one cached URL.
 */
export function parseAppHomeWindow(params: URLSearchParams): HomeWindow {
  const names = [...params.keys()];
  const unknown = names.find((name) => name !== "window");
  if (unknown !== undefined) throw new SocialRouteError("invalid_parameter", { extra: { parameter: unknown } });
  const windows = params.getAll("window");
  if (windows.length === 0) return APP_HOME_DEFAULT_WINDOW;
  if (windows.length > 1 || !isHomeWindow(windows[0])) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "window" } });
  return windows[0];
}

/** The Discover base each column reads: New's newest launches, Graduating's bounded curves, and the whole list. */
export type AppHomeBases = Readonly<{ new: HomeDiscoverBase; almost: HomeDiscoverBase; all: HomeDiscoverBase }>;
type ColumnBase = Pick<HomeDiscoverBase, "candidates" | "bounds">;

/**
 * The three columns' coins from their bases (rules in `contracts/app-home.ts`):
 * New and Graduating split the live curves at `APP_HOME_PROGRESS_CUT_BPS`, so
 * no curve is in both; Graduated is Discover's Graduated stage by Trending.
 * A curve whose target is unknown has no progress and is in neither.
 */
export function appHomeColumns(
  bases: Readonly<{ new: ColumnBase; almost: ColumnBase; all: ColumnBase }>,
  window: HomeWindow,
): Readonly<Record<AppHomeColumn, readonly Candidate[]>> {
  const fresh = bases.new.candidates.filter((candidate) =>
    candidate.facts.curve_lifecycle === "live" && candidate.progressBps != null && candidate.progressBps < APP_HOME_PROGRESS_CUT_BPS);
  const graduating = bases.almost.candidates
    .filter((candidate) => candidate.progressBps != null && candidate.progressBps >= APP_HOME_PROGRESS_CUT_BPS)
    // Highest progress first: Discover's Graduating tab lifts recently traded curves, this column does not.
    .map((candidate) => ({ ...candidate, recentlyTraded: false }));
  const graduated = selectHomeDiscoverPage(bases.all, {
    ...HOME_DEFAULT_QUERY, window, stage: "graduated", sort: "relevant", limit: APP_HOME_COLUMN_ROWS, page: 1,
  }, null).page;
  return {
    new: pageOf(fresh, "newest", null, APP_HOME_COLUMN_ROWS).page,
    graduating: pageOf(graduating, "progress", null, APP_HOME_COLUMN_ROWS).page,
    graduated,
  };
}

const NO_LINKS: AppHomeLinks = Object.freeze({ x: null, telegram: null, website: null });

type LinksRow = {
  coin_type: string;
  site: string | null;
  x_handle: string | null;
  telegram: string | null;
  description: string | null;
};

/**
 * The page coins' links in one round on the replica: the creator's own
 * (a curve's published launch draft, a sale's metadata), else the ones in
 * the coin's on-chain description. The same sources and normalizers as the
 * coin metadata read (`partner-api/v1/coin-metadata.ts`). New SQL because no
 * Discover stage carries links; it reads at most three columns' coins.
 */
export async function readAppHomeLinks(db: ReadableDatabase, coins: readonly Readonly<{ coin_type: string; launch_id: string | null; presale_id: string | null }>[]): Promise<ReadonlyMap<string, AppHomeLinks>> {
  if (coins.length === 0) return new Map();
  const { rows } = await db.read<LinksRow>(`
    SELECT requested.coin_type,
           COALESCE(draft.body ->> 'site', sale.site) AS site,
           COALESCE(draft.body ->> 'x_handle', sale.x_handle) AS x_handle,
           COALESCE(draft.body ->> 'telegram', sale.telegram) AS telegram,
           meta.description
    FROM unnest($1::text[], $2::text[], $3::text[]) AS requested(coin_type, launch_id, presale_id)
    LEFT JOIN social_launch_drafts draft ON draft.published_launch_id = requested.launch_id
    LEFT JOIN social_sale_metadata sale ON sale.presale_id = requested.presale_id
    LEFT JOIN chain_read_v1.coin_metadata meta ON meta.coin_type = requested.coin_type`,
  [coins.map((coin) => coin.coin_type), coins.map((coin) => coin.launch_id), coins.map((coin) => coin.presale_id)]);
  return new Map(rows.map((row) => [row.coin_type, linksOf(row)]));
}

export function linksOf(row: Omit<LinksRow, "coin_type">): AppHomeLinks {
  const chain = poolCoinMetadata(row.description ?? undefined).links;
  const onChain = (label: string) => httpsProjectUrl(chain.find((link) => link.label === label)?.url);
  const website = normalizeSaleLink(row.site ?? "");
  const x = normalizeXHandle(row.x_handle ?? "");
  const telegram = normalizeTelegram(row.telegram ?? "");
  return {
    x: x.ok && x.value ? `https://x.com/${x.value}` : onChain("X"),
    telegram: telegram.ok && telegram.value ? `https://t.me/${telegram.value}` : onChain("Telegram"),
    website: httpsProjectUrl(website.ok ? website.value : null) ?? onChain("Website"),
  };
}

const usd = (value: number | null) => (value === null || !Number.isFinite(value) ? null : Math.max(0, value).toFixed(2));

export function appHomeCoinOf(coin: HomeCoin, candidate: Candidate, links: AppHomeLinks | undefined): AppHomeCoin {
  return {
    ...coin,
    market_cap_usd: coin.mobile_market?.market_cap_usd ?? usd(candidate.marketCapUsd),
    volume_usd: usd(candidate.inputs.volume) ?? "0.00",
    last_trade_ms: candidate.lastTradeMs ?? null,
    progress_bps: curveOf(candidate.facts)?.progress_bps ?? null,
    known_deployer: isKnownDeployer(candidate.facts),
    links: links ?? NO_LINKS,
  };
}

/**
 * The app Home for one window from its three Discover bases: each column's
 * coins assembled from its own base (as a Discover page is), and their links
 * in one more round.
 */
export async function readAppHome(db: ReadableDatabase, window: HomeWindow, context: HomeReadContext, bases: AppHomeBases): Promise<AppHome> {
  const columns = appHomeColumns(bases, window);
  const baseOf: Readonly<Record<AppHomeColumn, HomeDiscoverBase>> = { new: bases.new, graduating: bases.almost, graduated: bases.all };
  const picked = APP_HOME_COLUMNS.flatMap((column) => columns[column]);
  const [assembled, links] = await Promise.all([
    Promise.all(APP_HOME_COLUMNS.map((column) => {
      const { sides, span, bounds, kinds, dexVolumes, trackedMarkets } = baseOf[column];
      return readStep("app_home", `assemble_${column}`, () => assembleCoins(db, {
        read: "home_discover", candidates: columns[column], sides, span, bounds, kinds, actors: { kind: "everyone" }, scope: "pool", context, dexVolumes, trackedMarkets,
      }), { window });
    })),
    readStep("app_home", "links", () => readAppHomeLinks(db, picked.map(({ facts }) => facts)), { window }),
  ]);
  const rows = Object.fromEntries(APP_HOME_COLUMNS.map((column, index) => {
    const byKey = new Map(assembled[index].map((coin) => [coin.presale_id ?? coin.coin_type, coin]));
    return [column, columns[column].flatMap((candidate) => {
      const coin = byKey.get(candidate.facts.presale_id ?? candidate.facts.coin_type);
      return coin ? [appHomeCoinOf(coin, candidate, links.get(coin.coin_type))] : [];
    })];
  })) as Record<AppHomeColumn, AppHomeCoin[]>;
  return { window, clock_ms: bases.all.bounds.clockMs, as_of: bases.all.asOf, columns: rows };
}
