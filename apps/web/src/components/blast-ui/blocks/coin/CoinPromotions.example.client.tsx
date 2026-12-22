"use client";

import { useState, type ComponentProps } from "react";
import { BoostFormExample } from "./BoostForm.example.client.tsx";
import { CoinNameExample } from "./CoinNameForm.example.client.tsx";
import { CoinPromotions, type BoostStatus, type CoinNameStatus } from "./CoinPromotions.tsx";

type Opened = "boost" | "name" | null;

/** The card with working buttons. `boost` and `name` give only what differs from a coin with nothing bought. */
export function CoinPromotionsExample({ symbol = "X69", boost, name, opened = null }: Readonly<{
  symbol?: string;
  boost?: Partial<Omit<BoostStatus, "sale" | "check">> & { closed?: boolean; unconfirmed?: boolean } | ComponentProps<typeof CoinPromotions>["boost"];
  name?: Partial<Omit<CoinNameStatus, "sale">> & { closed?: boolean } | ComponentProps<typeof CoinPromotions>["name"];
  opened?: Opened;
}>) {
  const [open, setOpen] = useState<Opened>(opened);
  const sale = (kind: "boost" | "name", price: string, children: React.ReactNode) =>
    ({ price, open: open === kind, onOpenChange: (next: boolean) => setOpen(next ? kind : null), children: open === kind ? children : null });
  const until = typeof boost === "object" && boost?.until ? "24 Dec, 17:20" : null;
  return <CoinPromotions symbol={symbol}
    boost={boost === null || boost === "pending" ? boost : {
      until: null, terms: "#2 to #5 for 24 hours", more: "Add 24h", opens: null, sale: sale("boost", "25 SUI", <BoostFormExample until={until} onDone={() => setOpen(null)} />),
      ...boost, ...(boost && "closed" in boost && boost.closed ? { sale: null } : {}),
      check: boost && "unconfirmed" in boost && boost.unconfirmed ? { busy: false, onCheck: () => undefined } : null,
    }}
    name={name === null || name === "pending" ? name : {
      live: null, example: "x69", length: "one year", sale: sale("name", "50 USDC", <CoinNameExample />),
      ...name, ...(name && "closed" in name && name.closed ? { sale: null } : {}),
    }} />;
}
