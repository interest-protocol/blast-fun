import type { VestingHistoryEvent } from "@blast/core/modules/vesting/model.ts";
import { coinDisplayAlias, coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { HIDDEN_AMOUNT, shortAddress } from "@blast/core/web/format.ts";
import { displayVestingAmount } from "#web/lib/vesting/amount-display.ts";

export type HistoryTone = "up" | "down" | null;

/** One History row in words: the coin, what happened, the figures and who else was involved. */
export type HistoryLine = Readonly<{
  symbol: string;
  side: string;
  tone: HistoryTone;
  /** The main figure, `1,250 BLAST`. */
  lead: string;
  /** The figure under it: progress, a refund, or who the schedule pays. */
  line: string | null;
  /** Who acted when it was not this wallet, `by 0xab…cd`. */
  peer: string | null;
}>;

/** The symbol a row names: Blast's own alias first, then the coin's metadata, then its type's name. */
export function historySymbol(event: Pick<VestingHistoryEvent, "coin_type" | "coin_symbol">): string {
  return coinDisplayAlias(event.coin_type)?.symbol ?? event.coin_symbol ?? event.coin_type.split("::").at(-1) ?? "Coin";
}

function decimalsOf(event: VestingHistoryEvent) {
  return event.coin_decimals ?? coreCoin(event.coin_type)?.decimals ?? null;
}

function whom(address: string, wallet: string) {
  return address === wallet ? "you" : shortAddress(address);
}

type Figures = Readonly<{ event: VestingHistoryEvent; wallet: string; symbol: string; amount: (atoms: string) => string }>;
type Words = Omit<HistoryLine, "symbol">;

function nonZero(atoms: string | null): atoms is string {
  return atoms !== null && atoms !== "0";
}

function claimed({ event, wallet, symbol, amount }: Figures): Words {
  const mine = event.beneficiary === wallet;
  return {
    side: "Claimed", tone: mine ? "up" : null,
    lead: `${amount(event.amount ?? "0")} ${symbol}`,
    line: event.released === null ? null : `${amount(event.released)} of ${amount(event.total)} claimed`,
    peer: mine ? null : `by ${shortAddress(event.beneficiary)}`,
  };
}

/** A presale schedule's creator is whoever sent the claim transaction, not a grantor: never named. */
function created({ event, wallet, symbol, amount }: Figures): Words {
  const lead = `${amount(event.total)} ${symbol}`;
  if (event.presale_id !== null) return { side: "Presale vesting", tone: null, lead, line: `to ${whom(event.beneficiary, wallet)}`, peer: null };
  if (event.creator !== wallet) return { side: "Received", tone: null, lead, line: `from ${shortAddress(event.creator)}`, peer: null };
  return { side: "Created", tone: null, lead, line: event.beneficiary === wallet ? "for yourself" : `for ${shortAddress(event.beneficiary)}`, peer: null };
}

/** Only the parts that moved, each figure on its own line; who canceled is not indexed, so it is not said. */
function canceled({ event, wallet, symbol, amount }: Figures): Words {
  const parts: string[] = [];
  if (nonZero(event.amount)) parts.push(`${amount(event.amount)} ${symbol} paid`);
  if (nonZero(event.refunded)) parts.push(`${amount(event.refunded)} ${symbol} refunded`);
  const people = [
    event.beneficiary === wallet ? null : `for ${shortAddress(event.beneficiary)}`,
    event.refund_recipient && event.refund_recipient !== wallet ? `refund to ${shortAddress(event.refund_recipient)}` : null,
  ].filter((part): part is string => part !== null);
  return {
    side: "Canceled", tone: "down",
    lead: parts[0] ?? `${amount(event.released ?? "0")} of ${amount(event.total)} ${symbol} paid`,
    line: parts[1] ?? null,
    peer: people.length ? people.join(" · ") : null,
  };
}

function closed({ event, symbol, amount }: Figures): Words {
  return { side: "Closed", tone: null, lead: `${amount(event.released ?? event.total)} ${symbol}`, line: "fully claimed", peer: null };
}

const WORDS = { claimed, created, canceled, closed } as const;

/** The words for one event, read from `wallet`'s side. With amounts hidden, only the figures are masked. */
export function historyLine(event: VestingHistoryEvent, wallet: string, hidden = false): HistoryLine {
  const symbol = historySymbol(event);
  const decimals = decimalsOf(event);
  // Without decimals the figure stays in atoms (`1,000 atoms COIN`); it is never read as whole coins.
  const amount = (atoms: string) => hidden ? HIDDEN_AMOUNT : displayVestingAmount(atoms, decimals);
  return { symbol, ...WORDS[event.kind]({ event, wallet, symbol, amount }) };
}

const sameYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const otherYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** `18 Dec, 14:02` this year, `3 Nov 2025, 09:15` before it, in the reader's time zone. */
export function historyDate(at: Date, nowMs: number): string {
  return (at.getFullYear() === new Date(nowMs).getFullYear() ? sameYear : otherYear).format(at);
}
