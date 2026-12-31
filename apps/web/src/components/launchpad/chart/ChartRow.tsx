"use client";

import { useContext, useId, useState, type ComponentProps, type SubmitEvent } from "react";
import { candleIntervalMs } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { chartZone, dailyCandles } from "#web/components/charts/kline/kline-model.ts";
import type { PriceScale } from "#web/components/charts/kline/price-scale.ts";
import { CoinPageRanges } from "#web/components/blast-ui/blocks/coin/coin-returns.ts";
import { CoinReturnStrip } from "#web/components/blast-ui/blocks/coin/CoinReturnStrip.tsx";
import { PhoneChangesRow, type PhoneRange } from "#web/components/blast-ui/blocks/coin/PhoneChangesRow.tsx";
import { CalendarIcon } from "#web/components/blast-ui/Icons.tsx";
import { FieldInput } from "#web/components/blast-ui/kit/Field.tsx";
import { HoverTip } from "#web/components/blast-ui/kit/HoverTip.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { ChartLastTrade } from "./ChartLastTrade.tsx";
import { askedMoment, fieldTime } from "./chart-date.ts";
import type { ChartInterval } from "./chart-model.ts";
import { useChartClock } from "./use-chart-clock.ts";
import styles from "./ChartRow.module.css";

/** `ready`: there is an axis to change. */
export type ScaleChoice = Readonly<{ value: PriceScale; set: (next: PriceScale) => void; auto: boolean; setAuto: (next: boolean) => void; ready: boolean }>;
/** The date the viewer asked for and the candle the chart went to. */
export type LandedDate = Readonly<{ asked: number; candle: number }>;

/** The row under a coin page's chart: how far back it looks, a date to go to, the time, and the price axis. `scale` is absent where the row has no room for it. `below`: a phone's page, which has its row of changes instead. `shownInterval`: the candles still on screen while others load. */
export function ChartRow({ below = false, scale, onDate, interval, shownInterval = interval, landed = null, ...ranges }: Omit<ComponentProps<typeof CoinReturnStrip>, "interval" | "onRange"> & Readonly<{
  below?: boolean; onRange?: (next: PhoneRange) => void;
  interval: ChartInterval; shownInterval?: ChartInterval; scale?: ScaleChoice; onDate?: (at: number) => void; landed?: LandedDate | null;
}>) {
  if (useContext(CoinPageRanges) === null) return null;
  if (below) return <PhoneChangesRow interval={interval} active={ranges.active} onRange={ranges.onRange} onRepick={ranges.onRepick} />;
  if (!scale) return <CoinReturnStrip interval={interval} {...ranges} />;
  const toggle = (name: PriceScale) => () => scale.set(scale.value === name ? "plain" : name);
  return <div className={styles.row} data-chart-row="">
    <CoinReturnStrip interval={interval} plain {...ranges} />
    <GoToDate onDate={onDate} interval={interval} />
    <span className="sr-only" role="status">{landed && landedText(landed, shownInterval)}</span>
    <div className={styles.last}>{onDate && <ChartLastTrade placement="candle" showAge />}</div>
    <ChartTime interval={shownInterval} />
    <div role="group" aria-label="Price scale" className={styles.scale}>
      <ScaleButton say="Change from the first candle in view" pressed={scale.value === "percent"} disabled={!scale.ready} onClick={toggle("percent")} label="Percent scale">%</ScaleButton>
      <ScaleButton say="Each doubling takes the same height" pressed={scale.value === "log"} disabled={!scale.ready} onClick={toggle("log")} label="Logarithmic scale">Log</ScaleButton>
      <ScaleButton say="Fit the prices in view" pressed={scale.auto} disabled={!scale.ready} onClick={() => scale.setAuto(!scale.auto)} label="Automatic price range">Auto</ScaleButton>
    </div>
  </div>;
}

function ScaleButton({ say, label, pressed, ...props }: Readonly<{ say: string; label: string; pressed: boolean }> & Pick<ComponentProps<typeof KitButton>, "onClick" | "children" | "disabled">) {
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

function landedText({ asked, candle }: LandedDate, interval: ChartInterval): string {
  const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: dailyCandles(interval) ? undefined : "short", timeZone: chartZone(interval) });
  const held = asked >= candle && asked < candle + candleIntervalMs(interval);
  return held ? `The chart shows ${when.format(candle)}.` : `No candle at ${when.format(asked)}. The chart shows ${when.format(candle)}.`;
}

function GoToDate({ onDate, interval }: Readonly<{ onDate?: (at: number) => void; interval: ChartInterval }>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(0);
  const daily = dailyCandles(interval);
  const seconds = interval.endsWith("s");
  const today = fieldTime(opened, daily);
  function change(next: boolean) {
    if (next) setOpened(Date.now());
    setOpen(next);
  }
  function go(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = event.currentTarget.elements.namedItem("at");
    if (!(field instanceof HTMLInputElement)) return;
    const asked = askedMoment(field.value, daily);
    if ("problem" in asked) {
      field.setCustomValidity(asked.problem);
      field.reportValidity();
      return;
    }
    setOpen(false);
    onDate?.(asked.at);
  }
  return <Popover.Root open={open} onOpenChange={change}>
    <Popover.Trigger disabled={!onDate} render={<IconButton tone="muted" size="sm" className={styles.date} title="Go to date" aria-label="Go to date"><CalendarIcon /></IconButton>} />
    <PopoverSurface positioner={{ side: "top", align: "start", sideOffset: 6, collisionPadding: 8 }} popup={{ className: styles.dateBox, "aria-label": "Go to date" }}>
      <form className={styles.dateForm} onSubmit={go}>
        <label htmlFor={id}>{daily ? "Go to a day (UTC)" : "Go to date"}</label>
        {/* The end of today is the limit the calendar shows. The time itself is checked when it is sent. */}
        <FieldInput key={String(daily)} id={id} name="at" type={daily ? "date" : "datetime-local"} step={seconds ? 1 : undefined} size="md" required
          max={daily ? today : `${today.slice(0, 10)}T23:59`} defaultValue={daily || seconds ? today : today.slice(0, 16)} onInput={event => event.currentTarget.setCustomValidity("")} />
        <KitButton type="submit" size="sm">Go</KitButton>
      </form>
    </PopoverSurface>
  </Popover.Root>;
}
