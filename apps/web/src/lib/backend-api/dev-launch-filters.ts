import { APP_HOME_BONDING_MIN_BPS, APP_HOME_COLUMN_ROWS, APP_HOME_COLUMNS, APP_HOME_LAUNCHES_WINDOW, APP_HOME_PATH, appHomeReadPaths, appHomeSchema, type AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { appHomeFilterParams, matchesAppHomeLaneFilter } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { HOME_DEX_SIDES_PARAM, HOME_DEX_SWAPS_PARAM, HOME_LIVE_METRICS_PARAM } from "@blast/core/modules/social/contracts/home.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { parseAppHomeRequest } from "@blast/server/modules/social/home/app-home-request.ts";
import type { RelayConfig } from "@blast/server/private/relay-config.ts";

type Relay = (request: Request) => Promise<Response>;

const METRIC_PARAMS = [HOME_DEX_SWAPS_PARAM, HOME_DEX_SIDES_PARAM, HOME_LIVE_METRICS_PARAM];

function validatedFilters(params: URLSearchParams) {
  try {
    return parseAppHomeRequest(params);
  } catch (error) {
    if (!(error instanceof SocialRouteError) || error.code !== "invalid_parameter") throw error;
    return null;
  }
}

const BOARD_PATHS = appHomeReadPaths(APP_HOME_LAUNCHES_WINDOW);

/**
 * Canonical Dev without the publisher relay: the shared API reads only the legacy board URL. With the
 * publisher, the relay reads its board first and owns the one legacy fallback, for browsers and renders.
 */
export function readsLegacyDevBoard(config: Readonly<{ legacyDevHomeBoard: boolean; relay: Pick<RelayConfig, "devHomeBoard"> }>): boolean {
  return config.legacyDevHomeBoard && !config.relay.devHomeBoard;
}

/** A legacy board can split New and Bonding elsewhere, so a row's lane comes from its own progress, as on screen. */
function isBonding(row: Pick<AppHomeCoin, "curve" | "progress_bps">): boolean {
  return row.curve?.lifecycle === "migration_ready" || (row.progress_bps ?? 0) >= APP_HOME_BONDING_MIN_BPS;
}

/**
 * During a rolling deploy, the shared Home API may not know the lane filters. Dev then filters the board
 * it already shows: the publisher's when there is one, else the legacy board.
 */
export async function readDevLaunchFilters(
  request: Request,
  relay: Relay,
  enabled: () => boolean,
  legacyBoard = false,
): Promise<Response> {
  if (legacyBoard && request.method === "GET") {
    const url = new URL(request.url);
    // Only the default unfiltered board already falls back to this same response.
    if (url.pathname + url.search === BOARD_PATHS.preferred) {
      return relay(new Request(new URL(BOARD_PATHS.legacy, url), request));
    }
  }
  const response = await relay(request);
  if (response.status !== 400 || request.method !== "GET") return response;

  const url = new URL(request.url);
  if (url.pathname !== APP_HOME_PATH || !enabled()) return response;

  const read = validatedFilters(url.searchParams);
  if (!read || Object.keys(read.filters).length === 0) return response;
  const error = (await response.clone().json().catch(() => undefined))?.error;
  const filterParams = appHomeFilterParams(read.filters);
  if (error?.code !== "invalid_parameter" || typeof error.parameter !== "string"
    || !(filterParams.has(error.parameter) || METRIC_PARAMS.some((name) => name === error.parameter && url.searchParams.has(name)))) {
    return response;
  }

  const headers = new Headers(request.headers);
  headers.delete("if-none-match");
  headers.delete("if-modified-since");
  const readBoard = (path: string) => relay(new Request(new URL(path, url), { headers, signal: request.signal }));
  let source = await readBoard(legacyBoard ? BOARD_PATHS.legacy : BOARD_PATHS.preferred);
  if (!legacyBoard && source.status === 400) source = await readBoard(BOARD_PATHS.legacy);
  if (!source.ok) return source;

  const board = appHomeSchema.safeParse(await source.json().catch(() => undefined));
  if (!board.success || board.data.window !== read.window) return response;

  const { columns, clock_ms: clock } = board.data;
  // Fullest first: a row that moves lanes keeps its place when a lane is cut to its size.
  const filling = [...columns.graduating, ...columns.new];
  columns.new = filling.filter((row) => !isBonding(row));
  columns.graduating = filling.filter(isBonding);
  for (const column of APP_HOME_COLUMNS) {
    const filter = read.filters[column];
    columns[column] = columns[column].filter((coin) => matchesAppHomeLaneFilter(filter, {
      marketCapUsd: coin.market_cap_usd === null ? null : Number(coin.market_cap_usd),
      holders: coin.holders,
      volumeUsd: Number(coin.volume_usd),
      verified: coin.known_deployer,
      launchedMs: coin.launched_ms ?? null,
      progressBps: coin.progress_bps,
      lastTradeMs: coin.last_trade_ms,
    }, clock)).slice(0, APP_HOME_COLUMN_ROWS);
  }

  const outgoing = new Headers(source.headers);
  for (const name of ["content-encoding", "content-length", "etag", "last-modified", "set-cookie"]) outgoing.delete(name);
  return Response.json(board.data, { headers: outgoing });
}
