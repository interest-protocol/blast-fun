import { pnlPaint } from "#web/components/blast-ui/artwork-colors.ts";
import type { PnlAsset } from "@blast/core/web/contracts/pnl.ts";

type Point = readonly [number, number];
type Series = Readonly<{ values: readonly number[]; buy?: boolean; sell?: boolean; portfolio?: boolean }>;

export function executionSeries(asset: PnlAsset, period?: string, mark?: number): Series | null {
  const closed = period === "Last closed trade";
  const trade = closed ? asset.last_closed_trade : asset.open_trade;
  if (!trade?.prices || period === "Since launch") return null;
  const values = [...trade.prices];
  // Cents divided by a tiny balance can invent an enormous move. Only plot a matched, precise mark.
  if (!closed && mark !== undefined && Number.isFinite(mark) && mark >= 0) values.push(mark);
  return { values, buy: trade.bought, sell: closed };
}

const round = (n: number) => Math.round(n * 100) / 100;

// The supplied pnl_card.js curve. Its seeded samples are replaced by actual observations.
export function smooth(points: Point[]) {
  let d = "M" + points[0]!.join(" ");
  if (points.length === 2) return d + "L" + points[1]!.join(" ");
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[Math.max(0, i - 1)]!;
    const b = points[i]!;
    const c = points[i + 1]!;
    const end = points[Math.min(points.length - 1, i + 2)]!;
    const control = [round(b[0] + (c[0] - a[0]) / 6), round(b[1] + (c[1] - a[1]) / 6),
      round(c[0] - (end[0] - b[0]) / 6), round(c[1] - (end[1] - b[1]) / 6)];
    d += "C" + [...control, ...c].join(" ");
  }
  return d;
}

function marker([x, y]: Point, label: "BUY" | "SELL", color: string) {
  const sale = label === "SELL";
  const ty = y < 425 ? y + 42 : y - 23;
  return `<circle cx="${x}" cy="${y}" r="9" fill="${sale ? color : pnlPaint.canvas}" stroke="${sale ? pnlPaint.canvas : pnlPaint.ink}" stroke-width="3.5"/>
    <text x="${x}" y="${ty}" font-size="24" font-weight="700" letter-spacing="0.1em" text-anchor="middle" fill="${sale ? color : pnlPaint.label}">${label}</text>`;
}

export function chart(series: Series | null, color: string, right: number) {
  if (!series || series.values.length < 2 || !series.values.every(Number.isFinite)) return "";
  const { values, portfolio } = series;
  const high = Math.max(...values);
  const low = Math.min(...values);
  const flat = high - low <= Math.max(Math.abs(high), Math.abs(low)) * 1e-12;
  const start = portfolio ? 568 : Math.max(698, right + 56);
  const end = portfolio ? 1214 : 1076;
  const points = values.map((value, i): Point => [
    round(start + (end - start) * i / (values.length - 1)),
    flat ? 418 : round(233 + 370 * (high - value) / (high - low)),
  ]);
  const first = points[0]!;
  const last = points.at(-1)!;
  const d = smooth(points);
  return `<g mask="url(#cmk)">
    <line x1="560" x2="1222" y1="${first[1]}" y2="${first[1]}" stroke="${pnlPaint.ink}" stroke-opacity=".32" stroke-width="2" stroke-dasharray="7 8"/>
    <path d="${d}L${last[0]} 680L${first[0]} 680Z" fill="url(#car)"/>
    <path d="${d}" fill="none" stroke="${pnlPaint.pink}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
  </g>${series.buy ? marker(first, "BUY", color) : ""}${series.sell ? marker(last, "SELL", color) : ""}`;
}
