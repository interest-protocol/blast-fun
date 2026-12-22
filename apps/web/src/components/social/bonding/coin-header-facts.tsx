import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { HeaderFacts } from "#web/components/blast-ui/blocks/coin/HeaderFacts.tsx";
import { HoldersShortcut } from "#web/components/blast-ui/blocks/coin/HoldersShortcut.tsx";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { useRaiseAllTimeHigh } from "#web/components/launchpad/chart/use-all-time-high.ts";
import { CoinCapFigure, type MarketFact } from "./CoinPageParts.tsx";
import { HEADER_FACT_LABELS } from "./coin-market-facts.ts";
import styles from "./coin-header-facts.module.css";

type RecordedHigh = NonNullable<HomeCoin["recorded_high"]>;

/** The indexer fixes the cap at trade time. The chart separately tracks the high in quote units. */
function HighFigure({ high }: Readonly<{ high: RecordedHigh }>) {
  const at = new Date(high.at_ms).toISOString().slice(0, 19).replace("T", " ");
  const note = `Highest recorded market cap after an indexed trade. ${at} UTC.${high.all_stamped ? "" : " Some trades have no USD price."}`;
  return <KitPopover>
    <KitPopoverTrigger className={styles.high} openOnHover aria-description={note}>
      <CoinCapFigure cap={high.usd} tradeId={null} />
      {!high.all_stamped && <span aria-hidden="true">*</span>}
    </KitPopoverTrigger>
    <KitPopoverNote side="bottom">{note}</KitPopoverNote>
  </KitPopover>;
}

export function CoinHeaderFactRow({ facts, coinType, quoteDecimals, high, price, tradeId }: Readonly<{
  facts: readonly MarketFact[]; coinType: string | null; quoteDecimals: number | null; high?: RecordedHigh; price: string | null | undefined; tradeId: string | null;
}>) {
  const rate = useCoinPriceCurrency()?.rate;
  useRaiseAllTimeHigh(coinType, price, tradeId, rate && quoteDecimals !== null ? Number(rate) / 10 ** quoteDecimals : null);
  const shown = facts.filter((fact) => HEADER_FACT_LABELS.has(fact.label))
    .map((fact) => fact.label === "Holders" && typeof fact.value === "string" ? { ...fact, value: <HoldersShortcut count={fact.value} /> } : fact);
  return <HeaderFacts tradeId={tradeId} facts={[...shown, { label: "USD high", value: high && <HighFigure high={high} /> }]} />;
}
