import { dollarsText, multiple, px, quoteOf, readsInCoin, servedUsd } from "@blast/core/web/format.ts";
import { exactAtoms, groupedExact } from "@blast/core/web/exact-amount.ts";
import type { ProfileCall, ProfilePresale, ProfilePresaleStatus } from "@blast/core/web/contracts/profile-page.ts";

/** The design's status chip labels (`LIFE`) and classes (`.status.<class>`). */
export const STATUS_LABELS: Readonly<Record<ProfilePresaleStatus, string>> = {
  pending: "Upcoming",
  open: "Open",
  closed: "Closed",
  funded: "Funded",
  trading: "Trading",
  cancelled: "Cancelled",
};

const num = (value: string | null): number | null => (value === null ? null : Number(value));

/**
 * A sale amount on a profile row: whole dollars for every sale (cents under a
 * dollar), as the gate's calls, positions and "in right now" rows draw them
 * (a SUI sale's dollars from the read). R3-40: a SUI amount with no dollar
 * figure (no SUI price) reads in SUI from its atoms, never a guess.
 */
export function rowMoney(presale: ProfilePresale, usdValue: string | null, atoms: string | null): string {
  if (usdValue !== null) return dollarsText(servedUsd(usdValue, atoms));
  if (!readsInCoin(quoteOf(presale))) return "—";
  const amount = exactAtoms(atoms, presale.quote_decimals);
  return amount === null ? "—" : `${groupedExact(amount, presale.quote_decimals)} ${presale.quote_symbol}`;
}

export type CallRow = Readonly<{
  presale: ProfilePresale;
  sub: string;
  /** A trading call's multiple, or null (the row then shows its status chip). */
  result: Readonly<{ text: string; tone: "up" | "down" }> | null;
  status: Readonly<{ label: string; tone: ProfilePresaleStatus }>;
  hasSeries: boolean;
  /** The account's thesis on the call (its latest active why), one line under the row; null without one. */
  why: string | null;
}>;

/**
 * A call row: "$25,000 at $0.0005 · now $0.0021" (the design's), or "$2,000
 * committed" while the presale price is not known yet (OA-13: it comes from
 * claims, after launch).
 */
export function callRow(call: ProfileCall): CallRow {
  const committed = rowMoney(call.presale, call.committed_usd, call.committed_atoms);
  // The gate's call row: `usd(x.amt) at px(price) · now px(now)`, dollars for every sale.
  const entry = num(call.entry_price_usd);
  const now = num(call.price_usd);
  const m = num(call.multiple);
  const sub = entry === null ? `${committed} committed` : `${committed} at ${px(entry)}${m !== null && now !== null ? ` · now ${px(now)}` : ""}`;
  return {
    presale: call.presale,
    sub,
    result: m === null ? null : { text: multiple(m), tone: m >= 1 ? "up" : "down" },
    status: { label: STATUS_LABELS[call.presale.status], tone: call.presale.status },
    hasSeries: call.series !== null,
    why: call.why?.trim() || null,
  };
}

export type SideRow = Readonly<{
  presale: ProfilePresale;
  sub: string;
  /** The right column; `inner` draws the top figure in the row's small type, as the design's fill figure renders. */
  right: Readonly<{ top: string; bottom?: string; tone: "up" | "down" | null; inner?: boolean }> | null;
  status: ProfilePresaleStatus | null;
}>;
