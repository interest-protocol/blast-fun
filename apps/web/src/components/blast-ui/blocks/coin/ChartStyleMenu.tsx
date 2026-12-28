"use client";

import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { ChartAreaIcon, ChartBarsIcon, ChartCandlesIcon, CheckIcon, HollowCandlesIcon, PriceTraceIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitMenu, KitMenuPopup, KitMenuTrigger } from "../../kit/KitPopover.tsx";
import { CHART_STYLES, type ChartStyleChoice, type ChartStyleId } from "./chart-styles.ts";
import menu from "./ChartMenu.module.css";

const STYLE_ICONS: Record<ChartStyleId, ReactNode> = {
  candles: <ChartCandlesIcon />, hollow: <HollowCandlesIcon />, bars: <ChartBarsIcon />, line: <PriceTraceIcon />, area: <ChartAreaIcon />,
};

/** The chart's candle style, beside the candle sizes as on Pump.fun, Fomo and Hyperliquid. The button shows the style in use. */
export function ChartStyleMenu({ choice, className }: Readonly<{ choice: ChartStyleChoice; className?: string }>) {
  const label = CHART_STYLES.find(({ id }) => id === choice.value)!.label;
  return <KitMenu>
    <KitMenuTrigger render={<IconButton tone="muted" size="sm" className={className} title="Chart style" aria-label={`Chart style: ${label}`}>{STYLE_ICONS[choice.value]}</IconButton>} />
    <KitMenuPopup className={menu.menu} aria-label="Chart style">
      <Menu.RadioGroup value={choice.value} onValueChange={choice.set}>
        {CHART_STYLES.map(style => <Menu.RadioItem key={style.id} value={style.id} closeOnClick nativeButton className="mm-i" render={<button type="button" />}>
          {STYLE_ICONS[style.id]}{style.label}{style.id === choice.value && <span className="mm-end"><CheckIcon size={14} /></span>}
        </Menu.RadioItem>)}
      </Menu.RadioGroup>
    </KitMenuPopup>
  </KitMenu>;
}
