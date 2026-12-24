import { launchFigures, launchSplit, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { LaunchOverview } from "#web/components/blast-ui/blocks/launch/LaunchOverview.tsx";
import { valuation } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useQuoteUsdState } from "../prices/use-quote-usd";
import { poolPrice, quoteLabel } from "./launch-format";
import { amountsPending, type LaunchState } from "./launch-store";

/**
 * What the coin is worth at its first trade, at graduation and as its pool opens, on the page and in the review.
 * "Pool price" under them says how the price itself moves there.
 */
export function LaunchMarketCaps({ state, rules }: Readonly<{ state: Pick<LaunchState, "amountsFor" | "draft" | "rules">; rules: LaunchRules }>) {
  const { draft } = state;
  // While the suggested amounts or the rate are read the places wait: a figure in the coin that then turns into dollars reads as another figure.
  const { rate, pending } = useQuoteUsdState(draft.quote_type);
  const figures = launchFigures(draft, rules);
  const cap = (value: number | undefined) => {
    if (pending || amountsPending(state)) return <SkeletonText>$00.0K</SkeletonText>;
    return value === undefined ? "—" : valuation(value, quoteLabel(draft.quote_type), rate);
  };
  return <LaunchOverview opening={cap(figures?.opening)} graduation={cap(figures?.terminal)} pool={cap(figures?.pool)} poolPrice={poolPrice(figures, launchSplit(draft, rules).unsold_bps, draft.burnable)} />;
}
