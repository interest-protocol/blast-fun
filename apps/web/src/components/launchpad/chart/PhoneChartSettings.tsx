"use client";

import { useCallback, useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { IndicatorRows, type IndicatorChoice } from "#web/components/blast-ui/blocks/coin/ChartIndicatorsMenu.tsx";
import { CHART_STYLES, type ChartStyleChoice } from "#web/components/blast-ui/blocks/coin/chart-styles.ts";
import { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { PriceCurrencySelect } from "#web/components/blast-ui/blocks/coin/PriceCurrencySelect.tsx";
import { OverlayChoices, type Overlays } from "#web/components/blast-ui/blocks/coin/TradeLevelSettings.tsx";
import { BellIcon, CameraIcon, CoinsIcon, IndicatorsIcon, NextIcon, PeopleIcon, SlidersIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import type { PriceScale } from "#web/components/charts/kline/price-scale.ts";
import type { ChartAlertChoice } from "#web/components/charts/kline/chart-coin.ts";
import { useChartAbove } from "../trade/chart-above.ts";
import type { ChartUnitChoice } from "./chart-market-cap";
import type { ScaleChoice } from "./ChartRow.tsx";
import styles from "./PhoneChartSettings.module.css";

/** The four most used. Another style in use, picked beside the sizes, joins them, so the row always shows what is on. */
const ROW_STYLES: readonly string[] = ["heikin-ashi", "candles", "line", "area"];
const SCALES = [{ value: "plain", label: "Auto", "aria-label": "Automatic scale" }, { value: "log", label: "Log", "aria-label": "Logarithmic scale" }, { value: "percent", label: "%", "aria-label": "Percent scale" }] as const;

type Step = "main" | "indicators" | "trades" | "guide";
const STEP_TITLES: Readonly<Record<Exclude<Step, "main">, string>> = { indicators: "Indicators", trades: "Trades on candles", guide: "What the marks mean" };

type Settings = Readonly<{
  chartStyle: ChartStyleChoice; unit?: ChartUnitChoice; scale: ScaleChoice; indicators: IndicatorChoice; overlays: Overlays;
  /** Undefined while there is no chart to save. */
  share?: () => void;
  /** Which of the coin's pools are drawn, where there is more than one. */
  sources?: ReactNode;
  /** The viewer's price alerts on the coin, where one can be set. */
  alerts?: Pick<ChartAlertChoice, "alerts" | "setOpen"> | null;
}>;

/**
 * Everything a phone's chart can change, in one sheet over the lower half. The chart stands in the room above it and
 * changes with each tap. A step keeps the sheet's height, so the chart holds still under the reader.
 * `full`: the chart fills the screen already, so the sheet covers its foot.
 */
export function PhoneChartSettings({ full, ...settings }: Settings & Readonly<{ full: boolean }>) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("main");
  const [left, setLeft] = useState<Step>("main");
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  const findSheet = useCallback((body: HTMLElement | null) => setSheet(body?.closest<HTMLElement>('[role="dialog"]') ?? null), []);
  const overChart = useChartAbove(sheet, open && !full);
  // The button pressed goes with its step: the keyboard goes on from the next step's first control, and back to where it left.
  function go(next: Step) {
    setLeft(step);
    setStep(next);
  }
  const arrive = useEffectEvent(() => {
    const from = sheet?.querySelector<HTMLElement>(`[data-step="${left}"]`) ?? sheet?.querySelector<HTMLElement>("button");
    from?.focus({ preventScroll: true });
  });
  useEffect(() => arrive(), [step]);
  function change(next: boolean) {
    if (next) setStep("main");
    setOpen(next);
  }
  return <KitSheet open={open} onOpenChange={change}>
    <KitSheetTrigger render={<IconButton tone="muted" title="Chart settings" aria-label="Chart settings"><SlidersIcon /></IconButton>} />
    <KitSheetPopup aria-label="Chart settings" className={overChart ? `${styles.sheet} ${styles.overChart}` : styles.sheet}>
      {step !== "main" && <KitSheetHeader title={STEP_TITLES[step]} onBack={() => go(step === "guide" ? "trades" : "main")} />}
      <div className={styles.body} ref={findSheet} key={step}>
        {step === "main" && <MainStep {...settings} go={go} onAlert={() => {
          setOpen(false);
          settings.alerts?.setOpen(true);
        }} />}
        {step === "indicators" && <IndicatorRows kind="price" choice={settings.indicators} touch />}
        {(step === "trades" || step === "guide") && <OverlayChoices {...settings.overlays} info={step === "guide"} onInfo={() => go("guide")} />}
      </div>
      {step === "main" && <KitSheetClose className={styles.close}>Close</KitSheetClose>}
    </KitSheetPopup>
  </KitSheet>;
}

function MainStep({ chartStyle, unit, scale, indicators, overlays, share, sources, alerts, go, onAlert }: Settings & Readonly<{ go: (step: Step) => void; onAlert: () => void }>) {
  const currency = useCoinPriceCurrency();
  const styleItems = CHART_STYLES.filter(({ id }) => ROW_STYLES.includes(id) || id === chartStyle.value)
    .sort((a, b) => rank(a.id) - rank(b.id)).map(({ id, label }) => ({ value: id, label: id === "hollow" ? "Hollow" : label }));
  // "Auto" is also the way back from a price axis moved by hand, and so is pressing it again.
  const fit = (picked: PriceScale) => { if (picked === "plain") scale.setAuto(true); };
  return <>
    <h3 className={styles.title}>Candles</h3>
    <Seg aria-label="Chart style" size="lg" className={styles.seg} items={styleItems} value={chartStyle.value} onValueChange={chartStyle.set} />
    <h3 className={styles.title}>Scale</h3>
    <div className={styles.scales}>
      {unit && <Seg aria-label="Chart unit" size="lg" className={styles.seg} items={[{ value: "market-cap", label: "Market cap" }, { value: "price", label: "Price" }]} value={unit.value} onValueChange={unit.onChange} />}
      <Seg aria-label="Price scale" size="lg" className={styles.seg} items={SCALES} value={scale.value} onValueChange={(next: PriceScale) => {
        scale.set(next);
        fit(next);
      }} onRepick={fit} />
    </div>
    <div className={styles.rows}>
      {currency?.quoteType && <div className={styles.row}><CoinsIcon /><span>Currency</span><PriceCurrencySelect /></div>}
      <StepRow icon={<IndicatorsIcon />} label="Indicators" now={indicators.on.length ? `${indicators.on.length} on` : "None"} step="indicators" go={go} />
      <StepRow icon={<PeopleIcon />} label="Trades on candles" now={whoseTrades(overlays)} step="trades" go={go} />
      {alerts && <KitButton variant="text" className={styles.row} onClick={onAlert}><BellIcon /><span>Price alert</span><span className={styles.now}>{alerts.alerts.length ? `${alerts.alerts.length} set` : "None"}</span><NextIcon /></KitButton>}
      <KitButton variant="text" className={styles.row} disabled={!share} onClick={share}><CameraIcon size={20} /><span>Save picture</span></KitButton>
      {sources}
    </div>
  </>;
}

const rank = (id: string) => ROW_STYLES.includes(id) ? ROW_STYLES.indexOf(id) : ROW_STYLES.length;

function StepRow({ icon, label, now, step, go }: Readonly<{ icon: ReactNode; label: string; now: string; step: Step; go: (step: Step) => void }>) {
  return <KitButton variant="text" className={styles.row} data-step={step} onClick={() => go(step)}>{icon}<span>{label}</span><span className={styles.now}>{now}</span><NextIcon /></KitButton>;
}

/** Whose trades the candles carry, in a word or two. */
function whoseTrades({ visibility, wallets, own, dev, following, levels }: Overlays): string {
  if (visibility?.on === false) return "Hidden";
  if (wallets.on) return "Everyone";
  const on = [own?.on && "Mine", following?.on && "Following", dev?.on && "Dev", levels?.groups?.smart.on && "Smart Money", levels?.on && "Whales"].filter(name => typeof name === "string");
  return on.length > 1 ? `${on.length} groups` : on[0] ?? "None";
}
