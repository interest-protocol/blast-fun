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
import { compactFigure } from "#web/lib/market-format.ts";
import type { MarketFact } from "./CoinPageParts.tsx";
import { CoinCapFigure } from "./CoinHeaderParts.tsx";
import { HEADER_FACT_LABELS, highFact } from "./coin-market-facts.ts";
import styles from "./coin-header-facts.module.css";

type RecordedHigh = NonNullable<HomeCoin["recorded_high"]>;

/** The chart's own high line as a market cap: undefined until the chart's lifetime read answers, null without a chart or a dollar high. */
function useChartHigh(coinType: string | null): string | null | undefined {
  const usd = useSharedLifetimeUsd(coinType, "usd");
  const supply = useContext(ChartMarketCapSupply);
  if (coinType === null || supply === null || (supply && !(Number(supply.atoms) > 0))) return null;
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

/** Listed pool history can start after launch. Explain exactly what the chart high measures. */
function ChartHighFigure({ cap, listed }: Readonly<{ cap: string; listed: boolean }>) {
  const figure = <CoinCapFigure cap={cap} tradeId={null} />;
  if (!listed) return figure;
  const note = "Estimated high since Blast started tracking this pool. We multiply the highest USD price by current circulating supply. Prices can use average candle rates or $1 per stablecoin when a rate is missing.";
  return <KitPopover>
    <KitPopoverTrigger className={styles.high} openOnHover aria-description={note}>≈{figure}</KitPopoverTrigger>
    <KitPopoverNote side="bottom">{note}</KitPopoverNote>
  </KitPopover>;
}

/** The coins in circulation, short: the count the market cap multiplies. Undefined until its read answers, null when nobody knows it. */
function useSupplyFigure(): string | null | undefined {
  const supply = useContext(ChartMarketCapSupply);
  return supply ? compactFigure(supply.atoms.toString(), supply.decimals) : supply;
}

/**
 * Every figure keeps its column when a read has no answer: one on its way is a skeleton, one that did not come is a dash.
 * `countsHolders={false}`: nobody counts this coin's holders, so it has no place for them at all.
 */
export function CoinHeaderFactRow({ facts, coinType, high, price, tradeId, pending, listed = false, countsHolders = true }: Readonly<{
  facts: readonly MarketFact[]; coinType: string | null; high?: RecordedHigh; price: string | null | undefined; tradeId: string | null;
  pending?: ReactNode; listed?: boolean; countsHolders?: boolean;
}>) {
  useRaiseAllTimeHigh(coinType, price, useQuoteAtomUsd());
  const charted = useChartHigh(coinType);
  let highest: ReactNode = <WaitingFigure sample="00.0K" />;
  if (charted) highest = <ChartHighFigure cap={charted} listed={listed} />;
  else if (charted === null) highest = high ? <RecordedHighFigure high={high} /> : undefined;
  const supply = useSupplyFigure();
  const shown = [...HEADER_FACT_LABELS].filter((label) => countsHolders || label !== "Holders").map((label) => {
    const fact = facts.find((candidate) => candidate.label === label);
    // A coin on its curve has no pool (null), so there is no wait to draw.
    const value = fact?.value === null ? undefined : fact?.value ?? pending;
    return { ...fact, label, value: label === "Holders" && typeof value === "string" ? <HoldersShortcut count={value} /> : value };
  });
  return <HeaderFacts tradeId={tradeId} facts={[...shown, highFact(listed, highest),
    { label: "Supply", value: supply === undefined ? <WaitingFigure sample="000.0M" /> : supply ?? undefined }]} />;
}
