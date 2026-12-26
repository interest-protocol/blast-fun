import { useContext, type ReactNode } from "react";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { HeaderFacts } from "#web/components/blast-ui/blocks/coin/HeaderFacts.tsx";
import { WaitingFigure } from "#web/components/blast-ui/blocks/coin/WaitingFigure.tsx";
import { HoldersShortcut } from "#web/components/blast-ui/blocks/coin/HoldersShortcut.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useRaiseAllTimeHigh, useSharedLifetimeUsd } from "#web/components/launchpad/chart/use-all-time-high.ts";
import type { MarketFact } from "./CoinPageParts.tsx";
import { CoinCapFigure } from "./CoinHeaderParts.tsx";
import { HEADER_FACT_LABELS } from "./coin-market-facts.ts";
import styles from "./coin-header-facts.module.css";

type RecordedHigh = NonNullable<HomeCoin["recorded_high"]>;

/** The chart's own high line as a market cap: undefined until the chart's lifetime read answers, null without a chart or a dollar high. */
function useChartHigh(coinType: string | null): string | null | undefined {
  const usd = useSharedLifetimeUsd(coinType, "usd");
  const supply = useContext(ChartMarketCapSupply);
  if (coinType === null) return null;
  if (usd === undefined || supply === undefined) return undefined;
  return usd && supply ? (usd * Number(supply.atoms)).toFixed(2) : null;
}

/** Dollars per atom of the page's quote coin now. Null while its rate is unknown or delayed. */
function useQuoteAtomUsd(): number | null {
  const currency = useCoinPriceCurrency();
  const quote = currency?.quoteType ? createQuoteOf(currency.quoteType) : null;
  return quote && currency?.rate && !currency.late ? Number(currency.rate) / 10 ** quote.decimals : null;
}

/** The cap the indexer fixed at trade time, for a chart without dollars. It has none for a coin with a long trade history. */
function RecordedHighFigure({ high }: Readonly<{ high: RecordedHigh }>) {
  const at = new Date(high.at_ms).toISOString().slice(0, 19).replace("T", " ");
  const note = `Highest recorded market cap after a trade. ${at} UTC.${high.all_stamped ? "" : " Some trades have no USD price."}`;
  return <KitPopover>
    <KitPopoverTrigger className={styles.high} openOnHover aria-description={note}>
      <CoinCapFigure cap={high.usd} tradeId={null} />
      {!high.all_stamped && <span aria-hidden="true">*</span>}
    </KitPopoverTrigger>
    <KitPopoverNote side="bottom">{note}</KitPopoverNote>
  </KitPopover>;
}

/**
 * The day's volume and the holders stand on every coin but a major, which has no such row: with no figure they hold their place with a dash, or with `pending`
 * while the read that could answer is out. The high comes last and leaves no hole, so a coin that can have none has no label.
 */
export function CoinHeaderFactRow({ facts, coinType, high, price, tradeId, pending }: Readonly<{
  facts: readonly MarketFact[]; coinType: string | null; high?: RecordedHigh; price: string | null | undefined; tradeId: string | null;
  pending?: ReactNode;
}>) {
  useRaiseAllTimeHigh(coinType, price, useQuoteAtomUsd());
  // The figure is the chart's, so the two always agree.
  const charted = useChartHigh(coinType);
  let highest: ReactNode = <WaitingFigure sample="00.0K" />;
  if (charted) highest = <CoinCapFigure cap={charted} tradeId={null} />;
  else if (charted === null) highest = high ? <RecordedHighFigure high={high} /> : null;
  const shown = Array.from(HEADER_FACT_LABELS, (label) => {
    const fact = facts.find((candidate) => candidate.label === label);
    const value = fact?.value ?? pending;
    return { ...fact, label, value: label === "Holders" && typeof value === "string" ? <HoldersShortcut count={value} /> : value };
  });
  return <HeaderFacts tradeId={tradeId} facts={[...shown, { label: "USD high", value: highest }]} />;
}
