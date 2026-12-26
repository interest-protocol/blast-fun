import { dollarsText, multiple, px, quoteOf, readsInCoin, servedUsd } from "@blast/core/web/format.ts";
import { exactAtoms, groupedExact } from "@blast/core/web/exact-amount.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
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

type Sale = Pick<ProfilePresale, "presale_id" | "symbol" | "name" | "icon_url" | "coin_type" | "verified_team">;

/** A presale's coin as a `CoinRow` leads with it. The row opens the presale. */
export function presaleCoin({ presale_id, symbol, name, icon_url, coin_type, verified_team }: Sale) {
  return {
    coin: { type: coin_type, symbol, name, icon: icon_url || null, verified: verified_team === true, key: presale_id },
    href: presalePath(presale_id),
  };
}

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

/** How a backed coin did: its multiple once it trades, over what it cost and is worth now ("$0.0005 → $0.0021"). */
export function callFigures({ presale, committed_usd, committed_atoms, entry_price_usd, price_usd, multiple: times }: ProfileCall) {
  const m = num(times);
  const [entry, now] = [num(entry_price_usd), num(price_usd)];
  return {
    paid: rowMoney(presale, committed_usd, committed_atoms),
    result: m === null ? null : { text: multiple(m), tone: m >= 1 ? "up" as const : "down" as const },
    prices: entry === null ? null : px(entry) + (m !== null && now !== null ? " → " + px(now) : ""),
  };
}
