"use client";

import { useEffect, useRef } from "react";
import { toast as messages } from "sonner";

import type { PnlAsset, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PnlCard } from "#web/components/blast-ui/blocks/profile/pnl-card.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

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

/** What a sale made, in cents, once the record has it. Null while it does not, or where a cost is not known. */
export function saleMade(before: PnlAsset | undefined, after: PnlAsset | undefined): bigint | null {
  if (before?.realized_usd == null || after?.realized_usd == null || before.realized_usd === after.realized_usd) return null;
  return cents(after.realized_usd) - cents(before.realized_usd);
}

type SaleProps = Readonly<{ address: string | undefined; hidden: boolean; nameOf: (coinType: string) => string; onCard: (card: PnlCard) => void }>;

const isProfit = (made: bigint) => made > 0n;

/** After a sale that made money the page says how much, with a way to its card. Nothing opens by itself, and a loss says nothing. */
export function useSaleResult({ address, hidden, nameOf, onCard }: SaleProps) {
  const client = useAppQueryClient();
  const { callsign, getAccessToken } = useSocialViewer();
  const toast = useToast();
  /** The sales the record does not know for sure yet, by coin. */
  const waits = useRef(new Map<string, AbortController>());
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
    return () => { for (const wait of open.values()) wait.abort(); open.clear(); messages.dismiss(MESSAGE); };
  }, [address]);

  const tell = (coinType: string, made: bigint, after: NonNullable<ReturnType<typeof assetOf>>) => {
    const card = callsign && address ? saleCard(after, callsign, address) : null, name = nameOf(coinType);
    toast(hides.current ? `${name} sold for a profit` : `${name} sold, +$${dollars(made)}`, { life: STAYS_MS, id: MESSAGE, ...(card && { action: { label: "Share", onClick: () => onCard(card) } }) });
  };

  return async (coinType: string) => {
    if (!address || !getAccessToken) return;
    const query = walletPnlQuery(getAccessToken, address);
    const before = assetOf(client.getQueryData<SocialPnl>(query.queryKey), coinType);
    // Two sales of one coin on their way to the record: what it adds next is not this one's alone, so nothing is said.
    const mixed = waits.current.get(coinType);
    mixed?.abort();
    const wait = new AbortController(), { signal } = wait;
    waits.current.set(coinType, wait);
    for (const ms of ASK_AFTER_MS) {
      await new Promise((resolve) => setTimeout(resolve, ms));
      if (signal.aborted) return;
      const after = assetOf(await client.fetchQuery({ ...query, staleTime: 0 }).catch(() => undefined), coinType);
      if (signal.aborted) return;
      const made = mixed ? null : saleMade(before, after);
      if (made === null || !after) continue;
      waits.current.delete(coinType);
      if (isProfit(made)) tell(coinType, made, after);
      return;
    }
    waits.current.delete(coinType);
  };
}
