"use client";

import { useEffect, useRef } from "react";
import { toast as messages } from "sonner";

import type { SmartMoneyFill } from "@blast/core/modules/social/contracts/smart-money.ts";
import { exactDecimal, fixedExact } from "@blast/core/web/exact-amount.ts";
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

function profitCents(usd: string | null): bigint | null {
  const size = usd === null ? null : exactDecimal(usd.replace(/^-/, ""));
  if (!size) return null;
  const made = cents(fixedExact(size, 2));
  return usd!.startsWith("-") ? -made : made;
}

/** What one sale made, in cents, by its own transaction: another sale of the coin never counts in. Null while the record does not list it, or does not know its cost. */
export function saleMade(sales: readonly SmartMoneyFill[], coinType: string, digest: string): bigint | null {
  const made = sales.filter((sale) => sale.digest === digest && sale.side === "sell" && coinKey(sale.coin) === coinType).map(({ profitUsd }) => profitCents(profitUsd));
  return made.length ? made.reduce((sum, part) => sum === null || part === null ? null : sum + part) : null;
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
      const made = sales && saleMade(sales.trades, coinType, digest);
      if (made === null) continue;
      // The table beside it tells the same result, from the same moment.
      const after = assetOf(await client.fetchQuery({ ...query, staleTime: 0 }).catch(() => undefined), coinType);
      if (signal.aborted) return;
      if (isProfit(made)) tell(coinType, made, callsign ? saleCard(before, after, callsign, address) : null);
      break;
    }
    waits.current.delete(wait);
  };
}
