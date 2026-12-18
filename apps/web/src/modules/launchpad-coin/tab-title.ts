import { readableUsd } from "#web/lib/market-format.ts";

/**
 * A coin page's browser tab: `QSUI | Blast` as served, `QSUI $1.2M | Blast` once the page knows the
 * market cap. The coin page sets it whole, outside the social layout's `%s · Blast` template.
 */
export function coinTabTitle(symbol: string, capUsd?: string | null): string {
  return `${symbol}${capUsd ? ` ${readableUsd(capUsd)}` : ""} | Blast`;
}
