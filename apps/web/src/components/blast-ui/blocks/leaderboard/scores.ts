import { readablePrice, readableUsd } from "#web/lib/market-format.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import type {
  SmartMoneyScore,
  SmartMoneyFill,
} from "@blast/core/modules/social/contracts/smart-money.ts";
import Decimal from "decimal.js";

export type Player = SmartMoneyScore & {
  wallet: string;
  realizedUsd: string;
  rank: number;
};
export function ranked(scores: SmartMoneyScore[]): Player[] {
  return scores
    .flatMap((s) =>
      s.wallet && s.smart && s.realizedUsd && Number(s.realizedUsd) > 0
        ? [{ ...s, wallet: s.wallet, realizedUsd: s.realizedUsd }]
        : [],
    )
    .map((s, i) => ({ ...s, rank: i + 1 }));
}
export const nameOf = (p: Player) =>
  p.callsign ? "@" + p.callsign : shortAddress(p.wallet);
export function money(value: string | null, signed = true) {
  if (value == null) return "—";
  const text = readablePrice(value.replace(/^-/, ""));
  const exactCents = /^\d[\d,]*(\.\d)?$/.test(text)
    ? text + (text.includes(".") ? "0" : ".00")
    : text;
  return (
    (value.startsWith("-") ? "−" : signed && Number(value) > 0 ? "+" : "") +
    "$" +
    exactCents
  );
}
export function compactPnl(value: string) {
  const amount = new Decimal(value);
  return amount.gte(1000) || amount.lt("0.01")
    ? "+" + readableUsd(value)
    : money(value);
}
export function sales(trades: SmartMoneyFill[], outcome: "wins" | "losses") {
  const dir = outcome === "wins" ? 1 : -1;
  return trades
    .filter(
      (t) =>
        t.side === "sell" &&
        t.profitUsd != null &&
        Number(t.profitUsd) * dir > 0,
    )
    .sort((a, b) => dir * new Decimal(b.profitUsd!).cmp(a.profitUsd!));
}
