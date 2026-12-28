"use client";

import { useId, useState } from "react";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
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
  return <KitPopover>
    <KitPopoverTrigger render={<IconButton tone="muted" size="sm" dot={count > 0} className={className} title="Indicators"
      aria-label={count ? `Indicators, ${count} on` : "Indicators"}><ChartLineIcon /></IconButton>} />
    <KitPopoverPanel beside className={styles.panel} title="Indicators">
      <div className={styles.controls}>
        <h3>On the price</h3>
        <IndicatorRows kind="price" choice={choice} />
        <h3>Under the price</h3>
        <IndicatorRows kind="pane" choice={choice} />
      </div>
      {count > 0 && <div className={styles.footer}><KitButton size="sm" variant="text" onClick={choice.clear}>Hide all</KitButton></div>}
    </KitPopoverPanel>
  </KitPopover>;
}

/** One group's switches and numbers. `touch`: in a phone's sheet, where nothing hovers, so each says what it shows under its name. */
export function IndicatorRows({ kind, choice, touch = false }: Readonly<{ kind: Indicator["kind"]; choice: IndicatorChoice; touch?: boolean }>) {
  const [editing, setEditing] = useState<ChartIndicatorId | null>(null);
  return <>
    {CHART_INDICATORS.filter(item => item.kind === kind)
      .map(item => <IndicatorRow key={item.id} item={item} choice={choice} touch={touch} open={editing === item.id} edit={open => setEditing(open ? item.id : null)} />)}
  </>;
}

function IndicatorRow({ item, choice, touch, open, edit }: Readonly<{ item: Indicator; choice: IndicatorChoice; touch: boolean; open: boolean; edit: (open: boolean) => void }>) {
  const id = useId();
  const missing = choice.missing?.[item.id];
  const params = indicatorParamsOf(item.id, choice.settings);
  const numbers = params.join(" · ");
  return <>
    <div data-ui-row="" className={styles.choice}>
      {touch ? <label htmlFor={id} className={own.said}><strong>{item.label}</strong><span>{item.say}</span></label>
        : <HoverTip inPanel say={item.say}>
          <label htmlFor={id} className={own.name}><strong>{item.label}</strong></label>
        </HoverTip>}
      {missing ? <span className={own.detail}>{missing}</span>
        : params.length > 0 ? <KitButton size={touch ? "lg" : "xs"} variant="text" className={own.numbers} aria-expanded={open} aria-controls={`${id}-numbers`} aria-label={`${item.label} settings: ${numbers}`} onClick={() => edit(!open)}>{numbers}</KitButton>
          : <span className={own.detail}>Daily</span>}
      <Switch size={touch ? "md" : "xs"} id={id} aria-label={`${item.label}. ${missing ?? item.say}`} checked={choice.on.includes(item.id)} onCheckedChange={shown => choice.toggle(item.id, shown)} />
    </div>
    {open && !missing && <IndicatorNumbers id={`${id}-numbers`} item={item} params={params} touch={touch} adjust={next => choice.adjust(item.id, next)} />}
  </>;
}

/** Each number is taken on Enter or on leaving its field; one the chart cannot draw goes back to what it was. */
function IndicatorNumbers({ id, item, params, touch, adjust }: Readonly<{ id: string; item: Indicator; params: readonly number[]; touch: boolean; adjust: (params: readonly number[]) => void }>) {
  const [texts, setTexts] = useState(() => params.map(String));
  const write = (index: number, text: string) => setTexts(old => old.map((was, at) => at === index ? text : was));
  const take = (index: number) => {
    const value = indicatorNumber(item.id, index, texts[index]!);
    write(index, String(value ?? params[index]));
    if (value !== null && value !== params[index]) adjust(params.map((old, at) => at === index ? value : old));
  };
  const reset = (row: HTMLElement) => {
    setTexts(item.params.map(String));
    adjust(item.params);
    // The pressed button turns off, so the keyboard goes back to the first field.
    row.querySelector("input")?.focus();
  };
  return <div id={id} className={own.fields}>
    {item.fields.map((name, index) => <div key={name}><label htmlFor={`${id}-${index}`}>{name}</label>
      <TextField id={`${id}-${index}`} size={touch ? "lg" : "sm"} inputMode="decimal" value={texts[index]} aria-label={`${item.label}: ${name}`} {...decimalFieldProps(text => write(index, text))}
        onBlur={() => take(index)} onKeyDown={event => { if (event.key === "Enter") take(index); }} />
    </div>)}
    <KitButton size={touch ? "lg" : "xs"} variant="text" disabled={params.join() === item.params.join()} onClick={event => reset(event.currentTarget.parentElement!)}>Reset</KitButton>
  </div>;
}
