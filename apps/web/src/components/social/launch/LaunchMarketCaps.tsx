import { launchFigures, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";

import { LaunchOverview } from "#web/components/blast-ui/blocks/launch/LaunchOverview.tsx";
import { valuation } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { useQuoteUsd } from "../prices/use-quote-usd";
import { poolOpensAtGraduation, poolPriceDifference, quoteLabel } from "./launch-format";
import type { LaunchState } from "./launch-store";

/**
 * What the coin is worth at its first trade, at graduation and as its pool opens, on the page and in the review.
 * "Pool price" under them says how the price itself moves there.
 */
export function LaunchMarketCaps({ state: { draft }, rules }: Readonly<{ state: Pick<LaunchState, "draft">; rules: LaunchRules }>) {
  const usd = useQuoteUsd(draft.quote_type);
  const figures = launchFigures(draft, rules);
  const cap = (value: number | undefined) => (value === undefined ? "—" : valuation(value, quoteLabel(draft.quote_type), usd));
  return <LaunchOverview opening={cap(figures?.opening)} graduation={cap(figures?.terminal)} pool={cap(figures?.pool)} poolPrice={poolPrice(figures)} />;
}

/** How the price moves when trading leaves the curve for the pool. Lower means the last curve buyers paid more. */
function poolPrice(figures: ReturnType<typeof launchFigures>) {
  if (!figures) return { value: NO_VALUE };
  const { poolAtCurveSupply: pool, terminal } = figures;
  const lower = pool < terminal && !poolOpensAtGraduation(pool, terminal);
  return { value: poolPriceDifference(pool, terminal), ...(lower && { tone: "warn" as const }) };
}
