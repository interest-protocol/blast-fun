"use client";

import type { ReactNode } from "react";
import { ChartAreaIcon, ChartBarsIcon, ChartCandlesIcon, HollowCandlesIcon, PriceTraceIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitMenu, KitMenuPopup, KitMenuRadioGroup, KitMenuRadioItem, KitMenuTrigger } from "../../kit/KitPopover.tsx";
import { CHART_STYLES, type ChartStyleChoice, type ChartStyleId } from "./chart-styles.ts";
import menu from "./ChartMenu.module.css";

const STYLE_ICONS: Record<ChartStyleId, ReactNode> = {
  candles: <ChartCandlesIcon />, "heikin-ashi": <ChartCandlesIcon />, hollow: <HollowCandlesIcon />, bars: <ChartBarsIcon />, line: <PriceTraceIcon />, area: <ChartAreaIcon />,
};

/** The chart's candle style, beside the candle sizes as on Pump.fun, Fomo and Hyperliquid. The button shows the style in use. */
export function ChartStyleMenu({ choice, className }: Readonly<{ choice: ChartStyleChoice; className?: string }>) {
  const label = CHART_STYLES.find(({ id }) => id === choice.value)?.label;
  return <KitMenu>
    <KitMenuTrigger render={<IconButton tone="muted" size="sm" className={className} title="Chart style" aria-label={`Chart style: ${label}`}>{STYLE_ICONS[choice.value]}</IconButton>} />
    <KitMenuPopup className={menu.menu} aria-label="Chart style">
      <KitMenuRadioGroup value={choice.value} onValueChange={choice.set}>
        {CHART_STYLES.map(style => <KitMenuRadioItem key={style.id} value={style.id} icon={STYLE_ICONS[style.id]}>{style.label}</KitMenuRadioItem>)}
      </KitMenuRadioGroup>
    </KitMenuPopup>
  </KitMenu>;
}
