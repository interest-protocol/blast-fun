import type { CreateFeePolicy, CreateDraft } from "@blast/core/web/contracts/create.ts";
import { pctText } from "@blast/core/lib/format.ts";
import { draftQuote, draftTerms } from "@blast/core/modules/social/create/model.ts";

import { MarketCapPath, type PoolPrice } from "#web/components/blast-ui/blocks/launch/LaunchOverview.tsx";
import { valuation } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

import { useQuoteUsdState } from "../prices/use-quote-usd";
import { quoteDisplaySymbol } from "./quote-coins";

/** How the pool's first price compares with what backers paid: only a lower one is a warning. */
function entryPrice(premium: number): PoolPrice {
  const bps = Math.round(premium * 100);
  if (bps === 0) return { price: "Same as entry" };
  return { price: `${pctText(Math.abs(bps))} ${bps < 0 ? "below" : "above"} entry`, lower: bps < 0 };
}

/** What the coin is worth at the backers' price, and as its pool opens. A figure the draft can't make yet is a dash. */
export function PresaleMarketCaps({ draft, fees }: Readonly<{ draft: CreateDraft; fees: CreateFeePolicy }>) {
  // The places wait for the rate: a figure in the coin that then turns into dollars reads as another figure.
  const { rate, pending } = useQuoteUsdState(draft.quote_type);
  const symbol = quoteDisplaySymbol(draftQuote(draft).symbol);
  const { price, launch, fdv, premium } = draftTerms(draft, fees);
  const cap = (value: number) => {
    if (!(value > 0)) return "—";
    return pending ? <SkeletonText>$000K</SkeletonText> : valuation(value, symbol, rate);
  };
  return <MarketCapPath
    figures={[["Entry MCap", cap(price * draft.supply)], ["Pool opens at", price > 0 ? cap(fdv) : "—"]]}
    poolPrice={price > 0 && launch > 0 ? entryPrice(premium) : null}
  />;
}
