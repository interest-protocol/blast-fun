"use client";

import type { ReactNode } from "react";
import { MeasureIcon, PencilIcon, PriceLineIcon, TrashIcon, TrendLineIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitMenu, KitMenuItem, KitMenuPopup, KitMenuSeparator, KitMenuTrigger } from "../../kit/KitPopover.tsx";
import { DRAW_TOOLS, MAX_DRAWINGS, type DrawTool } from "./chart-drawings.ts";
import menu from "./ChartMenu.module.css";

const TOOL_ICONS: Record<DrawTool, ReactNode> = { line: <PriceLineIcon />, trend: <TrendLineIcon />, measure: <MeasureIcon /> };

/** The chart's Draw menu, beside Indicators on the desktop toolbar: pick a tool, then click on the chart. Its dot says the coin has drawings. */
export function ChartDrawMenu({ count, pick, clear, disabled, className }: Readonly<{ count: number; pick: (tool: DrawTool) => void; clear: () => void; disabled?: boolean; className?: string }>) {
  const full = count >= MAX_DRAWINGS;
  return <KitMenu>
    <KitMenuTrigger render={<IconButton tone="muted" size="sm" dot={count > 0} disabled={disabled} className={className} title="Draw"
      aria-label={count ? `Draw, ${count} on this coin` : "Draw"}><PencilIcon /></IconButton>} />
    <KitMenuPopup className={menu.menu}>
      {DRAW_TOOLS.map(({ id, label }) => <KitMenuItem key={id} icon={TOOL_ICONS[id]} disabled={full} onClick={() => pick(id)}>{label}</KitMenuItem>)}
      {count > 0 && <>
        <KitMenuSeparator />
        <KitMenuItem icon={<TrashIcon />} onClick={clear}>{full ? `Remove all ${count} to draw more` : "Remove all"}</KitMenuItem>
      </>}
    </KitMenuPopup>
  </KitMenu>;
}
