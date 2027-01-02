"use client";

import clsx from "clsx";
import { useRef, useState, type RefObject } from "react";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { CHART_INTERVALS, chooseCandle, LIVE_CHART_INTERVALS, type ChartControls, type ChartInterval } from "./chart-model.ts";
import { CHART_PERIODS } from "#web/components/blast-ui/blocks/coin/chart-periods.ts";
import chartStyles from "./Chart.module.css";
import styles from "./CandleSizes.module.css";

export type CandleSizeProps = Readonly<{
  controls: ChartControls; livePreset: boolean; onControls?: (next: ChartControls, exact?: boolean) => void;
}>;

/** Ranges with no place in a phone's row of changes. */
const LONG_PERIODS = CHART_PERIODS.filter(({ range }) => range === "90d" || range === "365d");

/** The sizes one tap away on the chart's row (Jose, 30 December). A `wide` one is there only where the row has the room. */
const ROW_SIZES: Readonly<Partial<Record<ChartInterval, "always" | "wide">>> = {
  "1s": "always", "15s": "wide", "1m": "always", "5m": "always", "15m": "wide", "1h": "always", "4h": "wide", "1d": "always",
};

/** Days and weeks in capitals, as the ranges are: a small m is minutes and a capital one is a month. */
const sizeLabel = (size: ChartInterval) => /[dw]$/.test(size) ? size.toUpperCase() : size;

/** The size in use pressed again keeps its period and goes back to the newest candles. */
const pickedSize = (size: ChartInterval, controls: ChartControls) => size === controls.interval ? controls : chooseCandle(size);

const offered = (livePreset: boolean): readonly ChartInterval[] => livePreset ? LIVE_CHART_INTERVALS : CHART_INTERVALS;

/** Every size in order, in the phone's sheet and behind the row's arrow. */
export function AllCandleSizes({ controls, onControls, livePreset, phone, current }: CandleSizeProps & Readonly<{
  phone?: boolean; current?: RefObject<HTMLButtonElement | null>;
}>) {
  return <div className={chartStyles.choices} data-interval-choices="">
    {offered(livePreset).map(size => <KitButton key={size} ref={size === controls.interval ? current : undefined} size={phone ? "lg" : "sm"} className={toolbar.filter} data-size-choice={size}
      aria-pressed={controls.interval === size}
      onClick={() => onControls?.(pickedSize(size, controls), true)}>{sizeLabel(size)}</KitButton>)}
  </div>;
}

/**
 * The candle sizes of a coin's chart: the common ones side by side, all twelve behind the arrow. The arrow names the size
 * in use when it is not on the row, in a slot kept for it, so no pick moves the tools beside it. Pressing the size in use
 * goes back to the newest candles. `phone`: the same choice in even steps under the thumb, with the longest ranges behind
 * the arrow too.
 */
export function CandleSizeRow({ controls, onControls, livePreset, phone = false }: CandleSizeProps & Readonly<{ phone?: boolean }>) {
  const current = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { interval } = controls;
  function choose(next: ChartControls, exact?: boolean) {
    setOpen(false);
    onControls?.(next, exact);
  }
  return <div className={clsx(styles.row, phone && styles.phone)}>
    <div className={styles.sizes} role="group" aria-label="Candle size" data-interval-choices="">
      {offered(livePreset).map(size => ROW_SIZES[size] && <KitButton key={size} variant="text" size="sm" className={styles.size}
        data-size-choice={size} data-room={ROW_SIZES[size]} aria-pressed={interval === size} disabled={!onControls}
        onClick={() => onControls?.(pickedSize(size, controls), true)}>{sizeLabel(size)}</KitButton>)}
    </div>
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger disabled={!onControls} render={<DisclosureButton data-interval-menu="" data-on-row={ROW_SIZES[interval]} className={styles.more}
        variant="ghost" size="chip" title="All candle sizes" aria-label={`Candle interval: ${sizeLabel(interval)}`}>{sizeLabel(interval)}</DisclosureButton>} />
      <PopoverSurface positioner={{ align: "start", sideOffset: 4, collisionPadding: 8, className: chartStyles.filterLayer }}
        popup={{ className: chartStyles.intervalMenu, "aria-label": "Candle interval", initialFocus: current }}>
        <AllCandleSizes current={current} controls={controls} livePreset={livePreset} phone={phone} onControls={choose} />
        {phone && <div className={clsx(chartStyles.choices, styles.long)} role="group" aria-label="Longer ranges">
          {LONG_PERIODS.map(({ range, interval: size, duration, candles }) => <KitButton key={range} size="lg" className={toolbar.filter} aria-pressed={controls.range === range}
            aria-label={`Show ${duration} · ${candles} candles`} onClick={() => choose({ range, interval: size }, true)}>{duration}</KitButton>)}
        </div>}
      </PopoverSurface>
    </Popover.Root>
  </div>;
}
