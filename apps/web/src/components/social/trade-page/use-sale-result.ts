"use client";

import { useEffect, useRef } from "react";
import { toast as messages } from "sonner";

import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import { addExact, compareExact, exactDecimal, fixedExact, subtractExact, ZERO_EXACT } from "@blast/core/web/exact-amount.ts";
import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { walletSales } from "../profile/profile-sales.ts";
import { cents, dollars } from "../profile/wallet-mark.ts";
import { walletPnlQuery } from "../queries.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { saleCard } from "./share-card.ts";

/** The record learns of a trade some seconds after it. It is asked these times, and then no more. */
const ASK_AFTER_MS = [5_000, 8_000, 15_000];
/** Long enough to read the result and to press Share. */
const STAYS_MS = 8_000;
const MESSAGE = "sale-result";

const assetOf = (record: SocialPnl | undefined, coinType: string): PnlAsset | undefined => record?.assets.find(({ coin_type }) => coinKey(coin_type) === coinType);

/** The sum of exact decimals, in whole cents: rounded once, or a sale in many parts is some cents off. */
function sumCents(parts: readonly string[]): bigint | null {
  let [up, down] = [ZERO_EXACT, ZERO_EXACT];
  for (const part of parts) {
    const size = exactDecimal(part.replace(/^-/, ""));
    if (!size) return null;
    if (part.startsWith("-")) down = addExact(down, size);
    else up = addExact(up, size);
  }
  const gain = compareExact(up, down) >= 0;
  const made = cents(fixedExact(gain ? subtractExact(up, down)! : subtractExact(down, up)!, 2));
  return gain ? made : -made;
}

/**
 * One sale by its own transaction: what it made, in cents, and how many atoms it sold (null when that is not told). Another
 * sale of the coin never counts in. Null while the record does not list it, or does not know its cost.
 */
export function saleOf(sales: readonly SmartMoneyFill[], coinType: string, digest: string): Readonly<{ made: bigint; sold: bigint | null }> | null {
  const parts = sales.filter((sale) => sale.digest === digest && sale.side === "sell" && coinKey(sale.coin) === coinType);
  const profits = parts.flatMap(({ profitUsd }) => profitUsd ?? []);
  const made = parts.length && profits.length === parts.length ? sumCents(profits) : null;
  if (made === null) return null;
  const amounts = parts.flatMap(({ amount }) => amount && /^[0-9]+$/.test(amount) ? [BigInt(amount)] : []);
  return { made, sold: amounts.length === parts.length ? amounts.reduce((sum, atoms) => sum + atoms, 0n) : null };
}

const isProfit = (made: bigint) => made > 0n;

type SaleProps = Readonly<{ address: string | undefined; hidden: boolean; nameOf: (coinType: string) => string; onCard: (card: PnlCard) => void }>;

/** After a sale that made money the page says how much, with a way to its card. Nothing opens by itself, and a loss says nothing. */
export function useSaleResult({ address, hidden, nameOf, onCard }: SaleProps) {
  const client = useAppQueryClient();
  const { callsign, getAccessToken } = useSocialViewer();
  const toast = useToast();
  /** The wallet this page is on; null once it is gone. */
  const here = useRef<string | null>(null);
  /** The sales the record does not know yet. */
  const waits = useRef(new Set<AbortController>());
  /** Amounts may be hidden while the record is asked. */
  const hides = useRef(hidden);
  useEffect(() => {
    hides.current = hidden;
    // The amount it says goes with the others.
    if (hidden) messages.dismiss(MESSAGE);
  }, [hidden]);
  // Another wallet, or another page: those sales are not this one's news.
  useEffect(() => {
    const open = waits.current;
    here.current = address ?? null;
    return () => { here.current = null; for (const wait of open) wait.abort(); open.clear(); messages.dismiss(MESSAGE); };
  }, [address]);

  const tell = (coinType: string, made: bigint, card: PnlCard | null) => {
    const name = nameOf(coinType);
    toast(hides.current ? `${name} sold for a profit` : `${name} sold, +$${dollars(made)}`, { life: STAYS_MS, id: MESSAGE, ...(card && { action: { label: "Share", onClick: () => onCard(card) } }) });
  };

  return async (coinType: string, digest: string | null) => {
    // A sale can end after the page was left, or its wallet: nobody would take its message away again.
    if (!address || here.current !== address || !getAccessToken || digest === null) return;
    const query = walletPnlQuery(getAccessToken, address);
    const before = assetOf(client.getQueryData<SocialPnl>(query.queryKey), coinType);
    const wait = new AbortController(), { signal } = wait;
    waits.current.add(wait);
    for (const ms of ASK_AFTER_MS) {
      await new Promise((resolve) => setTimeout(resolve, ms));
      if (signal.aborted) return;
      const sales = await walletSales(address, null, signal).catch(() => null);
      const sale = sales && saleOf(sales.trades, coinType, digest);
      if (!sale) continue;
      // The table beside it tells the same result, from the same moment.
      const after = assetOf(await client.fetchQuery({ ...query, staleTime: 0 }).catch(() => undefined), coinType);
      if (signal.aborted) return;
      if (isProfit(sale.made)) tell(coinType, sale.made, callsign ? saleCard(before, after, sale.sold, callsign, address) : null);
      break;
    }
    waits.current.delete(wait);
  };
}
