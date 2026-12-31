"use client";

import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { useRef, type ReactNode } from "react";

import type { Position } from "../../../list-restoration.ts";
import { IntentLink } from "../../../NavigationLink.tsx";

/** A coin the wallet holds. */
export type Holding = Readonly<{
  /** The coin type. */
  key: string;
  symbol: string;
  name?: string;
  logo?: string | null;
  presaleId?: string | null;
  verified?: boolean;
  verifiedCommunity?: boolean;
}>;

/** Opens a page from the wallet. No destination when the wallet is already over this coin. */
export type OpenHolding = (href: string | null, position?: Position) => void;

/** To the page of a coin you hold. `place`: where the link stands in its list, for the way back. */
export function HoldingLink({ coin, href, onOpenCoin, place, className, children }: Readonly<{
  coin: Holding;
  href: string;
  onOpenCoin?: OpenHolding;
  place?: (link: HTMLAnchorElement) => Position | undefined;
  className?: string;
  children: ReactNode;
}>) {
  const link = useRef<HTMLAnchorElement>(null);
  const { key, symbol, name, logo, presaleId, verified, verifiedCommunity } = coin;
  return (
    <IntentLink ref={link} className={className} data-list-row={key} href={href}
      destinationCoin={{ symbol, name: name ?? symbol, address: key, logo: logo ?? null, presaleId, verified, verifiedCommunity }}
      onNavigate={(event) => {
        const destination = presaleId ? presalePath(presaleId) : href;
        const path = window.location.pathname;
        if (path === destination || path === href || path === `/coin/${key}`) {
          event.preventDefault();
          onOpenCoin?.(null);
          return;
        }
        onOpenCoin?.(destination, link.current ? place?.(link.current) : undefined);
      }}>
      {children}
    </IntentLink>
  );
}
