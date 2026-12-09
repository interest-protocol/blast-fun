import { APP_HOME_COLUMNS, APP_HOME_LAUNCHES_WINDOW, APP_HOME_PATH, appHomePath, appHomeReadPaths, appHomeSchema } from "@blast/core/modules/social/contracts/app-home.ts";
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

/** During a rolling deploy, Dev can use the published board from a legacy Home API. */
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
  if (!read?.filters.new) return response;
  const error = (await response.clone().json().catch(() => undefined))?.error;
  const filterParams = appHomeFilterParams(read.filters);
  if (error?.code !== "invalid_parameter" || typeof error.parameter !== "string"
    || !(filterParams.has(error.parameter) || METRIC_PARAMS.some((name) => name === error.parameter && url.searchParams.has(name)))) {
    return response;
  }

  const headers = new Headers(request.headers);
  headers.delete("if-none-match");
  headers.delete("if-modified-since");
  const legacy = await relay(new Request(new URL(appHomePath(read.window, { dexSwaps: false }), url), {
    headers,
    signal: request.signal,
  }));
  if (!legacy.ok) return legacy;

  const board = appHomeSchema.safeParse(await legacy.json().catch(() => undefined));
  if (!board.success || board.data.window !== read.window) return response;

  const { columns, clock_ms: clock } = board.data;
  for (const column of APP_HOME_COLUMNS) {
    const filter = read.filters[column];
    if (!filter) continue;
    columns[column] = columns[column].filter((coin) => matchesAppHomeLaneFilter(filter, {
      marketCapUsd: coin.market_cap_usd === null ? null : Number(coin.market_cap_usd),
      holders: coin.holders,
      volumeUsd: Number(coin.volume_usd),
      verified: coin.known_deployer,
      launchedMs: coin.launched_ms ?? null,
      progressBps: coin.progress_bps,
      lastTradeMs: coin.last_trade_ms,
    }, clock));
  }

  const outgoing = new Headers(legacy.headers);
  for (const name of ["content-encoding", "content-length", "etag", "last-modified", "set-cookie"]) outgoing.delete(name);
  return Response.json(board.data, { headers: outgoing });
}
