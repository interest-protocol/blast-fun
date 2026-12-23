import { APP_HOME_DEFAULT_WINDOW, APP_HOME_LAUNCHES_WINDOW } from "@blast/core/modules/social/contracts/app-home.ts";
import { appHomeFilterParams, parseAppHomeFilters, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { HOME_DEX_SIDES_PARAM, HOME_DEX_SWAPS_PARAM, HOME_LIVE_METRICS_PARAM, isHomeWindow, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

/**
 * `window`: absent is `APP_HOME_DEFAULT_WINDOW`; once, one of `HOME_WINDOWS`.
 * Readers can opt into DEX counts, their buy/sell split, and holder history. Refuse unknown or duplicate options.
 */
export function parseAppHomeRequest(params: URLSearchParams): { window: HomeWindow; filters: AppHomeFilters } {
  let filters: AppHomeFilters;
  try {
    filters = parseAppHomeFilters(params);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: error.message } });
  }
  const filterParams = appHomeFilterParams(filters);
  const flags = [HOME_DEX_SWAPS_PARAM, HOME_DEX_SIDES_PARAM, HOME_LIVE_METRICS_PARAM];
  const unknown = [...params.keys()].find((name) => !filterParams.has(name) && name !== "window" && !flags.some((flag) => flag === name));
  if (unknown !== undefined) throw new SocialRouteError("invalid_parameter", { extra: { parameter: unknown } });
  for (const parameter of flags) {
    const values = params.getAll(parameter);
    if (values.length > 1 || (values.length === 1 && values[0] !== "1")) {
      throw new SocialRouteError("invalid_parameter", { extra: { parameter } });
    }
  }
  if (params.has(HOME_DEX_SIDES_PARAM) && !params.has(HOME_DEX_SWAPS_PARAM)) {
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: HOME_DEX_SIDES_PARAM } });
  }
  const windows = params.getAll("window");
  const window = windows[0] ?? APP_HOME_DEFAULT_WINDOW;
  if (windows.length > 1 || !isHomeWindow(window) || (filterParams.size > 0 && window !== APP_HOME_LAUNCHES_WINDOW)) {
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: "window" } });
  }
  return { window, filters };
}
