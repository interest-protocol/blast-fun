import type { Chart, OverlayCreate, Overlay } from "klinecharts";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { drawnPrice, drawTool, plotValue, type ChartDrawing, type DrawnPoint, type DrawTool, type PlotScale } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DrawnOnChart, type ChartDrawingChoice } from "./chart-coin.ts";
import { DRAWING_STUDIES, type DrawingPaint } from "./drawing-studies.ts";
import type { DrawingPointer } from "./chart-mouse.ts";
import styles from "./KLineCoinChart.module.css";

const GROUP = "blast-drawings";
const PANE = "candle_pane";
/** Px at the plot's top or foot that the bar and a measure's result need. */
const BAR_ROOM = 128;

type ChartDrawingsOptions = Readonly<{
  chart: RefObject<Chart | null>;
  /** Told when a press takes hold of a drawing, so the plot leaves that press to it. */
  pointer: DrawingPointer;
  scale: PlotScale;
  /** USD per quote coin where `value` stands on the candle at `at`, when known. */
  rateAt: (at: number, value: number) => number | undefined;
  paint: () => DrawingPaint | null;
  theme: string;
  /** A touch plot shows the drawings and leaves every touch to the chart. */
  locked: boolean;
}>;

/** `from`: the points as the press found them, each with the time of the candle it stood `on`. */
type Press = { id: string; moved: boolean; from: readonly (Overlay["points"][number] & Readonly<{ on?: number }>)[] };

const NOTHING_DRAWN: ChartDrawingChoice = { drawings: [], change: () => {}, tool: null, pick: () => {} };

/**
 * The viewer's own lines on the plot. Returns the one line that says how to place or remove one. A hook of the chart,
 * not a part of its own: a child's layout effects run before the canvas exists.
 */
export function useChartDrawings({ chart, pointer, scale, rateAt, paint, theme, locked }: ChartDrawingsOptions) {
  const choice = useContext(DrawnOnChart) ?? NOTHING_DRAWN;
  const { drawings, change, pick } = choice;
  const tool = locked ? null : choice.tool;
  const [putBack, setPutBack] = useState(0);
  /** `low`: the drawing is up where its bar stands, so the bar goes to the plot's foot. */
  const [picked, setPicked] = useState<Readonly<{ id: string; low: boolean }> | null>(null);
  const selected = locked ? undefined : drawings.find(({ id }) => id === picked?.id);
  /** The drawing under a press: the chart's own copy leads until it is let go. */
  const held = useRef<Press | null>(null);

  /** When a point is: one saved on shorter candles moves by whole candles from its own time, so a day's candles do not round it off. */
  const savedTime = (id: string, index: number, timestamp: number, from: Press["from"]) => {
    const old = drawings.find(drawing => drawing.id === id)?.points[index], on = from[index]?.on;
    // The end of a line that nobody moved still has its own time, not its candle's.
    if (!old || on === undefined || timestamp === from[index]?.timestamp) return timestamp;
    return old.at + timestamp - on;
  };
  /** The same for a drawing on the plot, also while it is dragged. */
  const timeOf = useEffectEvent((id: string, index: number, timestamp: number) => held.current?.id === id ? savedTime(id, index, timestamp, held.current.from) : timestamp);
  /** An overlay's points as a drawing keeps them, or null off the candles' prices. A point that `from` has in the same place stays as it was saved. */
  const kept = (overlay: Overlay, id: DrawTool, from: Press["from"] = []): ChartDrawing | null => {
    const before = drawings.find(drawing => drawing.id === overlay.id);
    const points = overlay.points.flatMap(({ timestamp, value }, index): DrawnPoint[] => {
      const old = before?.points[index];
      if (old && from[index]?.timestamp === timestamp && from[index]?.value === value) return [old];
      const price = value === undefined ? null : drawnPrice(value, scale);
      if (timestamp === undefined || value === undefined || price === null || !(price > 0) || !Number.isFinite(price)) return [];
      return [{ at: savedTime(overlay.id, index, timestamp, from), price, unit: scale.dollar ? "usd" : "quote", quote: scale.quote, rate: rateAt(timestamp, value) }];
    });
    if (points.length !== drawTool(id).points) return null;
    return { id: overlay.id, tool: id, points };
  };
  /** The candle a time is drawn on: with longer candles than it was placed on, the one that holds it. */
  const candleOf = (timestamp?: number) => {
    const current = chart.current;
    if (!current || timestamp === undefined) return undefined;
    const at = current.convertToPixel({ timestamp }, { paneId: PANE });
    return [current.convertFromPixel([{ x: [at].flat()[0]?.x }], { paneId: PANE })].flat()[0]?.timestamp;
  };
  const isPicked = useEffectEvent((id: string) => id === picked?.id);
  const take = useEffectEvent(({ id, points }: Overlay) => {
    const current = chart.current;
    const drops = current ? points.map(({ timestamp, value }) => [current.convertToPixel({ timestamp, value }, { paneId: PANE, absolute: true })].flat()[0]?.y ?? BAR_ROOM) : [];
    // A measure's result is at its end. One drawn from the top down keeps the bar over its start instead.
    const low = Math.min(...drops) < BAR_ROOM && drops.at(-1)! < (current?.getDom()?.clientHeight ?? 0) - BAR_ROOM;
    setPicked({ id, low });
  });
  const placed = useEffectEvent((overlay: Overlay, id: DrawTool) => {
    pointer.placed();
    const drawing = overlay.paneId === PANE ? kept(overlay, id) : null;
    // A click under the price, on another pane, is no price.
    if (drawing) change(all => [...all, drawing]);
    else chart.current?.removeOverlay({ id: overlay.id });
    pick(null);
  });
  const moved = useEffectEvent((overlay: Overlay, id: DrawTool) => {
    const press = held.current;
    held.current = null;
    if (press && !press.moved) return;
    // Another unit or a touch layout came in halfway: the drop is on another scale than the drawing.
    const drawing = press && kept(overlay, id, press.from);
    if (drawing) {
      change(all => all.map(item => item.id === drawing.id ? drawing : item));
      if (isPicked(overlay.id)) take(overlay);
    }
    // Nor has a price under zero a place: it goes back to where it was.
    else setPutBack(times => times + 1);
  });
  const remove = (id: string) => {
    setPicked(null);
    change(all => all.filter(item => item.id !== id));
  };
  const cancel = useEffectEvent(() => pick(null));
  const handles = (id: string, shown: boolean) => { chart.current?.overrideOverlay({ id, needDefaultPointFigure: shown && !locked }); };

  const overlayOf = useEffectEvent((id: DrawTool, colors: DrawingPaint): OverlayCreate => {
    return {
      name: DRAWING_STUDIES[id], groupId: GROUP, paneId: PANE, extendData: { ...colors, timeOf }, lock: locked,
      // The live price's tag stands over a line's own (`BLAST_PRICE_NOW`).
      // It stays there: the library brings a drawing under the pointer to the front.
      ...(id === "line" && { zLevel: -2, fixedZLevel: true }),
      // The library's own handles would take a phone's tap. The next hover or click on a computer shows them again.
      ...(locked && { needDefaultPointFigure: false }),
      // A measure reads from anywhere; a line takes hold of the candle it is placed on.
      mode: id === "measure" ? "normal" : "weak_magnet",
      styles: { point: { color: colors.card, borderColor: colors.ink, borderSize: 1.5, radius: 4.5, activeColor: colors.ink, activeBorderColor: colors.ink, activeBorderSize: 1.5, activeRadius: 5.5 } },
      onDrawEnd: ({ overlay }) => placed(overlay, id),
      onPressedMoveStart: ({ overlay }) => {
        pointer.hold();
        held.current = { id: overlay.id, moved: false, from: overlay.points.map(point => ({ ...point, on: candleOf(point.timestamp) })) };
      },
      onPressedMoving: () => { if (held.current) held.current.moved = true; },
      onPressedMoveEnd: ({ overlay }) => moved(overlay, id),
      // The library names a pick once. After Escape, a second click on the same drawing picks it again.
      onClick: ({ overlay }) => {
        if (overlay.lock) return;
        handles(overlay.id, true);
        take(overlay);
      },
      // The library still counts a drawing as picked after Escape, and would keep its handles.
      onMouseEnter: ({ overlay }) => handles(overlay.id, true),
      onMouseLeave: ({ overlay }) => handles(overlay.id, isPicked(overlay.id)),
      onSelected: ({ overlay }) => { if (!overlay.lock) take(overlay); },
      onDeselected: ({ overlay }) => setPicked(current => current?.id === overlay.id ? null : current),
      // The library's own answer deletes the drawing, with no way back.
      onRightClick: (event) => {
        event.preventDefault?.();
        if (event.overlay.currentStep !== -1) cancel();
      },
    };
  });

  /** Brings the plot's drawings in line with the coin's, each at its place in this view. */
  const draw = useEffectEvent(() => {
    const current = chart.current;
    // Every live rate comes through here, and the colours are read from the page.
    if (!current || !(drawings.length || current.getOverlays({ groupId: GROUP }).length)) return;
    const colors = paint();
    if (!colors) return;
    const gone = new Set(current.getOverlays({ groupId: GROUP }).filter(({ currentStep }) => currentStep === -1).map(({ id }) => id));
    const standing = new Set(gone);
    for (const drawing of drawings) {
      if (held.current?.id === drawing.id) { gone.delete(drawing.id); continue; }
      const points = drawing.points.map(point => ({ timestamp: point.at, value: plotValue(point, scale) }));
      if (!points.every((point): point is { timestamp: number; value: number } => point.value !== null)) continue;
      gone.delete(drawing.id);
      const overlay = { ...overlayOf(drawing.tool, colors), id: drawing.id, points };
      if (standing.has(drawing.id)) current.overrideOverlay(overlay);
      else current.createOverlay(overlay);
    }
    for (const id of gone) current.removeOverlay({ id });
  });
  const { dollar, quote, rate, coins } = scale;
  // Before the drawings are brought in line, so the one held is too.
  useLayoutEffect(() => { held.current = null; }, [dollar, quote, coins, locked]);
  useLayoutEffect(() => { draw(); }, [drawings, dollar, quote, rate, coins, theme, locked, putBack]);

  const start = useEffectEvent((id: DrawTool) => {
    const colors = paint();
    return colors && chart.current?.createOverlay(overlayOf(id, colors));
  });
  useLayoutEffect(() => {
    const current = chart.current, element = current?.getDom();
    if (!tool || !current) return;
    const id = start(tool);
    if (element) element.dataset.drawing = "";
    return () => {
      delete element?.dataset.drawing;
      // Still being placed: a finished one is the coin's.
      for (const overlay of typeof id === "string" ? current.getOverlays({ id }) : []) if (overlay.currentStep !== -1) current.removeOverlay({ id: overlay.id });
    };
  // The first point is on this scale. Another unit starts the drawing over rather than read it as its own.
  }, [chart, tool, dollar, quote, coins]);

  const active = tool !== null || selected !== undefined;
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=menu]")) return;
    const frame = chart.current?.getDom()?.closest("[data-kline-chart]");
    if (event.key === "Escape") {
      // A trader's card is over the plot: it closes first.
      if (frame?.querySelector("[aria-haspopup=dialog][data-popup-open]")) return;
      // One press: the tool in hand goes with the drawing picked before it.
      if (picked) handles(picked.id, false);
      setPicked(null);
      pick(null);
    } else if (!tool && selected && (event.key === "Delete" || event.key === "Backspace") && (event.target === document.body || (event.target instanceof Node && frame?.contains(event.target)))) remove(selected.id);
    else return;
    // Full screen closes on Escape too: the first press only puts the pencil down.
    event.preventDefault();
    event.stopPropagation();
  });
  useEffect(() => {
    if (!active) return;
    const listen = (event: KeyboardEvent) => key(event);
    document.addEventListener("keydown", listen, true);
    return () => document.removeEventListener("keydown", listen, true);
  }, [active]);

  if (tool) return <div className={styles.drawing}><span role="status">{drawTool(tool).hint}</span><KitButton size="xs" aria-keyshortcuts="Escape" onClick={() => pick(null)}>Cancel</KitButton></div>;
  if (!selected || locked) return null;
  return <div className={styles.drawing} data-low={picked?.low || undefined}><span>{drawTool(selected.tool).label}</span><KitButton size="xs" danger aria-keyshortcuts="Delete" onClick={() => remove(selected.id)}>Remove</KitButton></div>;
}
