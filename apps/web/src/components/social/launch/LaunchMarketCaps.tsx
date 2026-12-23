import { launchFigures, launchSplit, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { LaunchOverview } from "#web/components/blast-ui/blocks/launch/LaunchOverview.tsx";
import { valuation } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { useQuoteUsd } from "../prices/use-quote-usd";
import { poolPrice, quoteLabel } from "./launch-format";
import type { LaunchState } from "./launch-store";

/**
 * What the coin is worth at its first trade, at graduation and as its pool opens, on the page and in the review.
 * "Pool price" under them says how the price itself moves there.
 */
export function LaunchMarketCaps({ state: { draft }, rules }: Readonly<{ state: Pick<LaunchState, "draft">; rules: LaunchRules }>) {
  const usd = useQuoteUsd(draft.quote_type);
  const figures = launchFigures(draft, rules);
  const cap = (value: number | undefined) => (value === undefined ? "—" : valuation(value, quoteLabel(draft.quote_type), usd));
  return <LaunchOverview opening={cap(figures?.opening)} graduation={cap(figures?.terminal)} pool={cap(figures?.pool)} poolPrice={poolPrice(figures, launchSplit(draft, rules).unsold_bps, draft.burnable)} />;
}
