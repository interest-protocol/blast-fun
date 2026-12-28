"use client";

import { useId } from "react";
import { ChartLineIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitPopover, KitPopoverPanel, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { Switch } from "../../kit/Switch.tsx";
import { CHART_INDICATORS, type ChartIndicatorId } from "./chart-indicators.ts";
// The Overlays menu's rows and headings, so the two menus beside each other read the same.
import styles from "./TradeLevelSettings.module.css";
import own from "./ChartIndicatorsMenu.module.css";

/** `missing`: why the chart on screen cannot draw one, in place of its settings. */
export type IndicatorChoice = Readonly<{ missing?: Partial<Record<ChartIndicatorId, string>>; on: readonly ChartIndicatorId[]; toggle: (id: ChartIndicatorId, shown: boolean) => void; clear: () => void }>;

/**
 * The chart's Indicators menu, beside Overlays on the desktop toolbar: one switch per indicator, grouped by where it
 * draws. The trigger is an icon, as on the leading trading charts, so the thin row keeps every interval; its dot says
 * some are on and its name says how many.
 */
export function ChartIndicatorsMenu({ choice, className }: Readonly<{ choice: IndicatorChoice; className?: string }>) {
  const count = choice.on.length;
  return <KitPopover>
    <KitPopoverTrigger render={<IconButton tone="muted" size="sm" dot={count > 0} className={className} title="Indicators"
      aria-label={count ? `Indicators, ${count} on` : "Indicators"}><ChartLineIcon /></IconButton>} />
    <KitPopoverPanel beside className={styles.panel} title="Indicators">
      <div className={styles.controls}>
        <h3>On the price</h3>
        {CHART_INDICATORS.filter(({ kind }) => kind === "price").map(item => <IndicatorRow key={item.id} item={item} choice={choice} />)}
        <h3>Under the price</h3>
        {CHART_INDICATORS.filter(({ kind }) => kind === "pane").map(item => <IndicatorRow key={item.id} item={item} choice={choice} />)}
      </div>
      {count > 0 && <div className={styles.footer}><KitButton size="sm" variant="text" onClick={choice.clear}>Hide all</KitButton></div>}
    </KitPopoverPanel>
  </KitPopover>;
}

function IndicatorRow({ item, choice }: Readonly<{ item: (typeof CHART_INDICATORS)[number]; choice: IndicatorChoice }>) {
  const id = useId();
  const detail = choice.missing?.[item.id] ?? item.detail;
  return <div data-ui-row="" className={styles.choice}>
    <label htmlFor={id}><strong>{item.label}</strong><span className={own.detail}>{detail}</span></label>
    <Switch size="xs" id={id} aria-label={`${item.label} ${detail}`} checked={choice.on.includes(item.id)} onCheckedChange={shown => choice.toggle(item.id, shown)} />
  </div>;
}
