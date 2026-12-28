"use client";

import { useId, useState } from "react";
import { ChartLineIcon } from "../../Icons.tsx";
import { TextField } from "../../kit/FormFields.tsx";
import { HoverTip } from "../../kit/HoverTip.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitPopover, KitPopoverPanel, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { Switch } from "../../kit/Switch.tsx";
import { CHART_INDICATORS, indicatorNumber, indicatorParamsOf, type ChartIndicatorId, type IndicatorSettings } from "./chart-indicators.ts";
// The Overlays menu's rows and headings, so the two menus beside each other read the same.
import styles from "./TradeLevelSettings.module.css";
import own from "./ChartIndicatorsMenu.module.css";

/** `missing`: why the chart on screen cannot draw one, in place of its settings. */
export type IndicatorChoice = Readonly<{
  missing?: Partial<Record<ChartIndicatorId, string>>; on: readonly ChartIndicatorId[]; settings: IndicatorSettings;
  toggle: (id: ChartIndicatorId, shown: boolean) => void; adjust: (id: ChartIndicatorId, params: readonly number[]) => void; clear: () => void;
}>;
type Indicator = (typeof CHART_INDICATORS)[number];

/**
 * The chart's Indicators menu, beside Overlays on the desktop toolbar: one switch per indicator, grouped by where it
 * draws. The trigger is an icon, as on the leading trading charts, so the thin row keeps every interval; its dot says
 * some are on and its name says how many. An indicator's numbers open to be changed.
 */
export function ChartIndicatorsMenu({ choice, className }: Readonly<{ choice: IndicatorChoice; className?: string }>) {
  const count = choice.on.length;
  const [editing, setEditing] = useState<ChartIndicatorId | null>(null);
  const rows = (kind: Indicator["kind"]) => CHART_INDICATORS.filter(item => item.kind === kind)
    .map(item => <IndicatorRow key={item.id} item={item} choice={choice} open={editing === item.id} edit={open => setEditing(open ? item.id : null)} />);
  return <KitPopover onOpenChange={open => { if (!open) setEditing(null); }}>
    <KitPopoverTrigger render={<IconButton tone="muted" size="sm" dot={count > 0} className={className} title="Indicators"
      aria-label={count ? `Indicators, ${count} on` : "Indicators"}><ChartLineIcon /></IconButton>} />
    <KitPopoverPanel beside className={styles.panel} title="Indicators">
      <div className={styles.controls}>
        <h3>On the price</h3>
        {rows("price")}
        <h3>Under the price</h3>
        {rows("pane")}
      </div>
      {count > 0 && <div className={styles.footer}><KitButton size="sm" variant="text" onClick={choice.clear}>Hide all</KitButton></div>}
    </KitPopoverPanel>
  </KitPopover>;
}

function IndicatorRow({ item, choice, open, edit }: Readonly<{ item: Indicator; choice: IndicatorChoice; open: boolean; edit: (open: boolean) => void }>) {
  const id = useId();
  const missing = choice.missing?.[item.id];
  const params = indicatorParamsOf(item.id, choice.settings);
  const numbers = params.join(" · ");
  return <>
    <div data-ui-row="" className={styles.choice}>
      <HoverTip inPanel say={item.say}>
        <label htmlFor={id} className={own.name}><strong>{item.label}</strong></label>
      </HoverTip>
      {missing ? <span className={own.detail}>{missing}</span>
        : params.length > 0 ? <KitButton size="xs" variant="text" className={own.numbers} aria-expanded={open} aria-controls={`${id}-numbers`} aria-label={`${item.label} settings: ${numbers}`} onClick={() => edit(!open)}>{numbers}</KitButton>
          : <span className={own.detail}>Daily</span>}
      <Switch size="xs" id={id} aria-label={`${item.label}. ${missing ?? item.say}`} checked={choice.on.includes(item.id)} onCheckedChange={shown => choice.toggle(item.id, shown)} />
    </div>
    {open && !missing && <IndicatorNumbers id={`${id}-numbers`} item={item} params={params} adjust={next => choice.adjust(item.id, next)} />}
  </>;
}

/** Each number is taken on Enter or on leaving its field; one the chart cannot draw goes back to what it was. */
function IndicatorNumbers({ id, item, params, adjust }: Readonly<{ id: string; item: Indicator; params: readonly number[]; adjust: (params: readonly number[]) => void }>) {
  const take = (index: number, field: HTMLInputElement) => {
    const value = indicatorNumber(item.id, index, field.value);
    if (value === null) field.value = String(params[index]);
    else if (value !== params[index]) adjust(params.map((old, at) => at === index ? value : old));
  };
  // The fields hold what is typed, so a reset writes them and keeps the keyboard in the row it leaves.
  const reset = (row: HTMLElement) => {
    const fields = row.querySelectorAll("input");
    fields.forEach((field, index) => { field.value = String(item.params[index]); });
    fields[0]?.focus();
    adjust(item.params);
  };
  return <div id={id} className={own.fields}>
    {item.fields.map((name, index) => <label key={name}><span>{name}</span>
      <TextField size="sm" inputMode="decimal" defaultValue={params[index]} aria-label={`${item.label}: ${name}`}
        onBlur={event => take(index, event.currentTarget)} onKeyDown={event => { if (event.key === "Enter") take(index, event.currentTarget); }} />
    </label>)}
    {params.join() !== item.params.join() && <KitButton size="xs" variant="text" onClick={event => reset(event.currentTarget.parentElement!)}>Reset</KitButton>}
  </div>;
}
