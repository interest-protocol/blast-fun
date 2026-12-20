import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import type { PnlReplay } from "../profile/pnl-replay.ts";
import { saleHourEnd, type SalePoint } from "../profile/sale-trace.ts";
import type { CardOwner } from "./card-session.ts";
import { SCORE_LABEL, compactPnl, money } from "./scores";

/** The receipt keeps the exact realized outcome. Only observed pre-sale prices move. */
export function saleReplay({ p, t }: { p: CardOwner; t: SmartMoneyFill }, label: string, points: readonly SalePoint[] | null): PnlReplay {
  const start = saleHourEnd(t.timestampMs) - 3_600_000;
  const line = (points ?? []).map(point => ({
    at: start + (point.minute + 1) * 60_000, value: Number(point.close), pnl: Number(t.profitUsd), pct: null,
  }));
  const result = money(t.profitUsd);
  const board = p.wallet === null && p.pnlUsd != null ? SCORE_LABEL + " " + compactPnl(p.pnlUsd) : undefined;
  const description = [label, board, "$" + t.symbol + " realized PnL " + result].filter(Boolean).join(", ");
  const rank = p.rank > 0 ? "RANK #" + String(p.rank).padStart(2, "0") : "Sold";
  return {
    kind: "sale", callsign: p.callsign ?? label, avatar: p.avatarUrl ?? (p.callsign === t.callsign ? t.avatarUrl : null), status: rank,
    sale: { identity: label, result, description, cost: Number(t.costUsd), proceeds: Number(t.usd) },
    coin: { symbol: t.symbol, icon: t.icon }, line, marks: [], endMs: t.timestampMs,
    total: t.profitUsd!, returnText: t.returnPct == null ? null : (Number(t.returnPct) > 0 ? "+" : "") + Number(t.returnPct).toFixed(2) + "%",
    note: [line.length ? "Price · 1h" : null, board].filter(Boolean).join(" · "),
    facts: [["Cost", money(t.costUsd, false)], ["Sold", money(t.usd, false)], ["Realized", result]],
  };
}
