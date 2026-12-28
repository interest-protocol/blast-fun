import { useCallback, useMemo, useSyncExternalStore } from "react";
import { DRAW_TOOLS, MAX_DRAWINGS, type ChartDrawing, type DrawnPoint } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";

const KEY = "blast.coin-chart.drawings";
/** Coins whose drawings are kept. The one drawn on longest ago goes first. */
export const DRAWN_COINS = 50;
const NONE: readonly ChartDrawing[] = [];

const listeners = new Set<() => void>();
type Change = (drawings: readonly ChartDrawing[]) => readonly ChartDrawing[];
/** Changes this tab could not save, oldest first. They last as long as the page, made again on whatever other tabs save. */
const unsaved: Readonly<{ coin: string; change: Change }>[] = [];
/** What they came to, kept while nothing changes: React asks on every render. */
let made = { saved: "", count: 0, text: "" };

function snapshot(): string {
  let saved = "";
  try {
    saved = window.localStorage.getItem(KEY) ?? "";
  } catch {
    // Storage is off: only this page's own drawings are known.
  }
  if (!unsaved.length) return saved;
  if (made.saved !== saved || made.count !== unsaved.length) {
    const text = unsaved.reduce((all, { coin, change }) => withDrawings(all, coin, change(coinDrawings(all, coin))), saved);
    made = { saved, count: unsaved.length, text };
  }
  return made.text;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab's drawings show here at once, so neither tab writes over the other's.
  const changed = (event: StorageEvent) => { if (event.key === KEY || event.key === null) listener(); };
  window.addEventListener("storage", changed);
  return () => { listeners.delete(listener); window.removeEventListener("storage", changed); };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

function parsePoint(value: unknown): DrawnPoint | null {
  if (!isRecord(value) || !positive(value.at) || !positive(value.price) || typeof value.quote !== "string") return null;
  if (value.unit !== "usd" && value.unit !== "quote") return null;
  return { at: value.at, price: value.price, unit: value.unit, quote: value.quote, ...(positive(value.rate) && { rate: value.rate }) };
}

function parseDrawing(value: unknown): readonly ChartDrawing[] {
  if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.points)) return [];
  const tool = DRAW_TOOLS.find(({ id }) => id === value.tool);
  const points = value.points.map(parsePoint).filter(point => point !== null);
  if (!tool || value.points.length !== tool.points || points.length !== tool.points) return [];
  return [{ id: value.id, tool: tool.id, points }];
}

function stored(saved: string): Record<string, unknown> {
  try {
    const all: unknown = JSON.parse(saved || "{}");
    return isRecord(all) ? all : {};
  } catch {
    return {};
  }
}

/** A coin's saved drawings, without any that cannot be drawn. */
export function coinDrawings(saved: string, coin: string): readonly ChartDrawing[] {
  const own = stored(saved);
  const list = Object.hasOwn(own, coin) ? own[coin] : null;
  return Array.isArray(list) ? list.flatMap(parseDrawing).slice(0, MAX_DRAWINGS) : NONE;
}

/** Drawings of a tool this page does not know, from a tab with a newer version: kept as they are. */
function unknownTools(list: unknown): readonly unknown[] {
  return Array.isArray(list) ? list.filter(item => isRecord(item) && typeof item.tool === "string" && !DRAW_TOOLS.some(({ id }) => id === item.tool)).slice(0, MAX_DRAWINGS) : [];
}

/** Everything saved, with this coin's drawings replaced and moved to the newest place. */
export function withDrawings(saved: string, coin: string, drawings: readonly ChartDrawing[]): string {
  const own = stored(saved);
  const others = Object.entries(own).filter(([key]) => key !== coin);
  const kept = [...drawings.slice(0, MAX_DRAWINGS), ...unknownTools(Object.hasOwn(own, coin) ? own[coin] : null)];
  const all = kept.length ? [...others, [coin, kept] as const] : others;
  return JSON.stringify(Object.fromEntries(all.slice(-DRAWN_COINS)));
}

export type ChangeDrawings = (change: Change) => void;

/** The viewer's drawings on a coin, kept in this browser. None, and nothing to change, without a coin. */
export function useCoinDrawings(coin: string | null): readonly [readonly ChartDrawing[], ChangeDrawings] {
  const saved = useSyncExternalStore(subscribe, snapshot, () => "");
  const drawings = useMemo(() => coin === null ? NONE : coinDrawings(saved, coin), [saved, coin]);
  const change = useCallback<ChangeDrawings>((next) => {
    if (coin === null) return;
    const before = snapshot();
    try {
      window.localStorage.setItem(KEY, withDrawings(before, coin, next(coinDrawings(before, coin))));
      unsaved.length = 0;
    } catch {
      unsaved.push({ coin, change: next });
    }
    made.count = 0;
    for (const listener of listeners) listener();
  }, [coin]);
  return [drawings, change];
}
