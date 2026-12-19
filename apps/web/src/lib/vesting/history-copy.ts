import type { VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import { coinDisplayAlias, coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";

type HistoryFigure = Readonly<{ label: "Claimed" | "Paid" | "Refund" | "Total"; atoms: string }>;

/** One History row: what happened in one word, who it concerns, and its figures under the labels the schedules use. */
export type HistoryEntry = Readonly<{
  word: "Canceled" | "Claimed" | "Closed" | "Created" | "Presale" | "Received";
  person: Readonly<{ label: "Beneficiary" | "From" | "Refund to"; address: string }>;
  /** What the schedule had paid by then; null when the event's own figure already says it. */
  paid: HistoryFigure | null;
  figure: HistoryFigure;
}>;

/** Blast's own alias first, then the coin's metadata, then its type's name. */
export function historySymbol(event: Pick<VestingHistoryEvent, "coin_type" | "coin_symbol">): string {
  return coinDisplayAlias(event.coin_type)?.symbol ?? event.coin_symbol ?? event.coin_type.split("::").at(-1) ?? "Coin";
}

/** Without decimals a figure stays in atoms; it is never read as whole coins. */
export function historyDecimals(event: Pick<VestingHistoryEvent, "coin_type" | "coin_decimals">): number | null {
  return event.coin_decimals ?? coreCoin(event.coin_type)?.decimals ?? null;
}

/** A presale schedule's creator is whoever sent the claim transaction, not a grantor: never named. */
function created(event: VestingHistoryEvent, wallet: string): Pick<HistoryEntry, "word" | "person"> {
  const beneficiary = { label: "Beneficiary", address: event.beneficiary } as const;
  if (event.presale_id !== null) return { word: "Presale", person: beneficiary };
  if (event.creator !== wallet) return { word: "Received", person: { label: "From", address: event.creator } };
  return { word: "Created", person: beneficiary };
}

/** Who canceled is not indexed, so it is not said; a refund that went to someone else names them. */
function refundee(event: VestingHistoryEvent, wallet: string): HistoryEntry["person"] {
  const { refund_recipient: address, refunded } = event;
  return address && address !== wallet && refunded !== null && refunded !== "0"
    ? { label: "Refund to", address }
    : { label: "Beneficiary", address: event.beneficiary };
}

/** One event as `wallet` reads it. */
export function historyEntry(event: VestingHistoryEvent, wallet: string): HistoryEntry {
  const person = { label: "Beneficiary", address: event.beneficiary } as const;
  const paid = event.released === null ? null : { label: "Paid", atoms: event.released } as const;
  switch (event.kind) {
    case "created": return { ...created(event, wallet), paid: null, figure: { label: "Total", atoms: event.total } };
    case "claimed": return { word: "Claimed", person, paid, figure: { label: "Claimed", atoms: event.amount ?? "0" } };
    case "canceled": return { word: "Canceled", person: refundee(event, wallet), paid, figure: { label: "Refund", atoms: event.refunded ?? "0" } };
    case "closed": return { word: "Closed", person, paid: null, figure: { label: "Paid", atoms: event.released ?? event.total } };
  }
}
