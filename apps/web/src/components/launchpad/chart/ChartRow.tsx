"use client";

import { useContext, useId, useState, type ComponentProps, type SubmitEvent } from "react";
import { chartZone } from "#web/components/charts/kline/kline-model.ts";
import type { PriceScale } from "#web/components/charts/kline/price-scale.ts";
import { CoinPageRanges } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { CoinReturnStrip } from "#web/components/blast-ui/blocks/coin/CoinReturnStrip.tsx";
import { CalendarIcon } from "#web/components/blast-ui/Icons.tsx";
import { FieldInput } from "#web/components/blast-ui/kit/Field.tsx";
import { HoverTip } from "#web/components/blast-ui/kit/HoverTip.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { ChartLastTrade } from "./ChartLastTrade.tsx";
import type { ChartInterval } from "./chart-model.ts";
import { useChartClock } from "./use-chart-clock.ts";
import styles from "./ChartRow.module.css";

export type ScaleChoice = Readonly<{ value: PriceScale; set: (next: PriceScale) => void; auto: boolean; setAuto: (next: boolean) => void }>;

/** The row under a coin page's chart: how far back it looks, a date to go to, the time, and the price axis. `scale` is absent on phones, which have only the ranges. */
export function ChartRow({ scale, onDate, interval, ...ranges }: Omit<ComponentProps<typeof CoinReturnStrip>, "interval"> & Readonly<{
  interval: ChartInterval; scale?: ScaleChoice; onDate?: (at: number) => void;
}>) {
  if (useContext(CoinPageRanges) === null) return null;
  if (!scale) return <CoinReturnStrip interval={interval} {...ranges} />;
  const toggle = (name: PriceScale) => () => scale.set(scale.value === name ? "plain" : name);
  return <div className={styles.row} data-chart-row="">
    <CoinReturnStrip interval={interval} plain {...ranges} />
    <GoToDate onDate={onDate} />
    <div className={styles.last}>{onDate && <ChartLastTrade placement="candle" showAge />}</div>
    <ChartTime interval={interval} />
    <div role="group" aria-label="Price scale" className={styles.scale}>
      <ScaleButton say="Change from the first candle in view" pressed={scale.value === "percent"} onClick={toggle("percent")} label="Percent scale">%</ScaleButton>
      <ScaleButton say="Each doubling takes the same height" pressed={scale.value === "log"} onClick={toggle("log")} label="Logarithmic scale">Log</ScaleButton>
      <ScaleButton say="Fit the prices in view" pressed={scale.auto} onClick={() => scale.setAuto(!scale.auto)} label="Automatic price range">Auto</ScaleButton>
    </div>
  </div>;
}

function ScaleButton({ say, label, pressed, ...props }: Readonly<{ say: string; label: string; pressed: boolean }> & Pick<ComponentProps<typeof KitButton>, "onClick" | "children">) {
  return <HoverTip say={label} hint={say}><KitButton variant="text" size="sm" className={styles.toggle} aria-label={label} aria-pressed={pressed} {...props} /></HoverTip>;
}

const zoned = new Map<string, Intl.DateTimeFormat>();
function timeIn(zone: string): Intl.DateTimeFormat {
  const held = zoned.get(zone) ?? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: zone, timeZoneName: "short" });
  zoned.set(zone, held);
  return held;
}

/** The time in the zone the chart's own dates are written in. */
function ChartTime({ interval }: Readonly<{ interval: ChartInterval }>) {
  const now = useChartClock(1_000, true);
  return <time className={styles.time} title="The time zone of the chart">{now === null ? null : timeIn(chartZone(interval)).format(now)}</time>;
}

const pad = (value: number) => String(value).padStart(2, "0");
/** A moment as a `datetime-local` field writes it, in the viewer's zone. */
function fieldTime(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function GoToDate({ onDate }: Readonly<{ onDate?: (at: number) => void }>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [latest, setLatest] = useState("");
  function change(next: boolean) {
    if (next) setLatest(fieldTime(Date.now()));
    setOpen(next);
  }
  function go(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = event.currentTarget.elements.namedItem("at");
    const at = field instanceof HTMLInputElement ? new Date(field.value).getTime() : Number.NaN;
    if (!Number.isFinite(at)) return;
    setOpen(false);
    onDate?.(at);
  }
  return <Popover.Root open={open} onOpenChange={change}>
    <Popover.Trigger disabled={!onDate} render={<IconButton tone="muted" size="sm" className={styles.date} title="Go to date" aria-label="Go to date"><CalendarIcon /></IconButton>} />
    <PopoverSurface positioner={{ side: "top", align: "start", sideOffset: 6, collisionPadding: 8 }} popup={{ className: styles.dateBox, "aria-label": "Go to date" }}>
      <form className={styles.dateForm} onSubmit={go}>
        <label htmlFor={id}>Go to date</label>
        <FieldInput id={id} name="at" type="datetime-local" size="md" required max={latest} defaultValue={latest} />
        <KitButton type="submit" size="sm">Go</KitButton>
      </form>
    </PopoverSurface>
  </Popover.Root>;
}
