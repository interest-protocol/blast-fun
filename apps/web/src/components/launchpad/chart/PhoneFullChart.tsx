"use client";

import type { ReactNode } from "react";
import { FullChartHeadline } from "#web/components/blast-ui/blocks/coin/CoinScrollHeader.tsx";
import { DRAW_TOOLS, MAX_DRAWINGS, type DrawTool } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";
import { MeasureIcon, PencilIcon, PriceLineIcon, RedoIcon, TrashIcon, TrendLineIcon, UndoIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import type { ChartDrawingChoice } from "#web/components/charts/kline/chart-coin.ts";
import styles from "./PhoneFullChart.module.css";

/** A phone's full screen, over the plot: the coin and its market cap, then the chart's own row. Side by side once the phone is turned. */
export function PhoneFullChartHead({ symbol, children }: Readonly<{ symbol: string; children: ReactNode }>) {
  return <div className={styles.head} data-full-chart-head="">
    <FullChartHeadline symbol={symbol} />
    {children}
  </div>;
}

/** Takes the drawing tools out, and puts them away again. */
export function PencilButton({ drawing }: Readonly<{ drawing: ChartDrawingChoice | null }>) {
  const open = drawing?.open ?? false;
  return <IconButton tone="muted" aria-label={open ? "Put the drawing tools away" : "Draw"} aria-pressed={open} disabled={!drawing} onClick={() => drawing?.setOpen?.(!open)}><PencilIcon /></IconButton>;
}

const TOOL_ICONS: Record<DrawTool, ReactNode> = { line: <PriceLineIcon />, trend: <TrendLineIcon />, measure: <MeasureIcon /> };

/** What a finger draws with. A tool in hand takes the next taps on the plot; a drawing tapped can be dragged or removed. */
export function PhoneDrawBar({ drawing }: Readonly<{ drawing: ChartDrawingChoice }>) {
  const { drawings, tool, pick, picked, change, undo, redo } = drawing;
  const full = drawings.length >= MAX_DRAWINGS;
  return <div className={styles.draw} role="toolbar" aria-label="Drawing tools" data-phone-draw="">
    {DRAW_TOOLS.map(({ id, label }) => <IconButton key={id} tone="muted" title={label} aria-label={label} aria-pressed={tool === id} disabled={full} onClick={() => pick(tool === id ? null : id)}>{TOOL_ICONS[id]}</IconButton>)}
    <span className={styles.rule} aria-hidden="true" />
    <IconButton tone="muted" title="Undo" aria-label="Undo" disabled={!undo} onClick={undo ?? undefined}><UndoIcon /></IconButton>
    <IconButton tone="muted" title="Redo" aria-label="Redo" disabled={!redo} onClick={redo ?? undefined}><RedoIcon /></IconButton>
    <IconButton tone="muted" title="Remove" aria-label="Remove this drawing" disabled={!picked} onClick={() => change(all => all.filter(({ id }) => id !== picked))}><TrashIcon /></IconButton>
  </div>;
}
