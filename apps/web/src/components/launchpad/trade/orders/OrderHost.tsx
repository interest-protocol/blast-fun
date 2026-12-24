"use client";

import type { ComponentProps, ReactNode } from "react";

import { TradeCoin, TradeDock } from "#web/components/blast-ui/blocks/coin/CoinTradeCard.tsx";
import { OrderTicket } from "#web/components/blast-ui/blocks/coin/OrderTicket.tsx";

import type { TicketMode, useHeldOrder } from "./OrderModeTabs.tsx";
import { useOrderTicket } from "./use-order-ticket.tsx";

type TicketProps = Omit<Parameters<typeof useOrderTicket>[0], "payUnit" | "iconUrl"> & Readonly<{
  /** The traded coin, as the page names it. */
  coin: ComponentProps<typeof TradeCoin>["coin"] | null;
  /** On a phone the action docks to the sheet's bottom edge. */
  docked: boolean;
}>;

/** Limit or DCA in place of the market ticket (`children`), keyed by mode and side so each starts fresh. */
export function OrderHost({ orders, children, ...ticket }: Pick<TicketProps, "id" | "coin" | "balances" | "docked" | "amounts"> & Readonly<{ orders: Omit<ReturnType<typeof useHeldOrder>, "locked"> & Readonly<{ mode: TicketMode }>; children: ReactNode }>) {
  // The order's own market, which outlasts the page's live one while the wallet signs.
  const { mode, side, market, placing } = orders;
  if (mode === "market" || !market) return children;
  return <div id={`${ticket.id}-panel-${side}`} role="tabpanel" aria-labelledby={`${ticket.id}-tab-${side}`}>
    <HostedTicket key={`${mode}:${side}`} {...ticket} mode={mode} side={side} market={market} placing={placing} />
  </div>;
}

function HostedTicket({ coin, docked, ...props }: TicketProps) {
  // A buy picks the coin it pays with; a sell pays with the traded coin.
  const ticket = useOrderTicket({ ...props, payUnit: coin && <TradeCoin coin={coin} />, iconUrl: coin?.iconUrl ?? null });
  return <OrderTicket {...ticket} dock={(action) => <TradeDock docked={docked}>{action}</TradeDock>} />;
}
