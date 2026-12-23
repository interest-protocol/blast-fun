"use client";

import { useState, type ReactNode } from "react";
import { BoostFormExample } from "./BoostForm.example.client.tsx";
import { CoinNameExample } from "./CoinNameForm.example.client.tsx";
import { SUI_PRICE, NAME_PRICE } from "./CoinPrice.example.tsx";
import type { CoinPriceValue } from "./CoinPrice.tsx";
import { CoinPromotions, type BoostStatus, type CoinNameStatus } from "./CoinPromotions.tsx";

type Opened = "boost" | "name" | null;
type Sale = BoostStatus["sale"];
type BoostCase = Partial<Omit<BoostStatus, "sale" | "check">> & { closed?: boolean; unconfirmed?: boolean };
type NameCase = Partial<Omit<CoinNameStatus, "sale">> & { closed?: boolean };

function boostStatus({ closed, unconfirmed, ...shown }: BoostCase, sale: Sale): BoostStatus {
  return {
    until: null, terms: "#2 to #5 for 24 hours", more: "Add 24h", opens: null, ...shown,
    sale: closed ? null : sale,
    check: unconfirmed ? { busy: false, onCheck: () => undefined } : null,
  };
}

function nameStatus({ closed, ...shown }: NameCase, sale: Sale): CoinNameStatus {
  return { live: null, example: "x69", length: "one year", ...shown, sale: closed ? null : sale };
}

const isCase = <Case extends object>(value: Case | "pending" | null): value is Case => value !== null && value !== "pending";

/** The card with working buttons. `boost` and `name` give only what differs from a coin with nothing bought. */
export function CoinPromotionsExample({ symbol = "X69", boost = {}, name = {}, opened = null }: Readonly<{
  symbol?: string;
  boost?: BoostCase | "pending" | null;
  name?: NameCase | "pending" | null;
  opened?: Opened;
}>) {
  const [open, setOpen] = useState<Opened>(opened);
  const sale = (kind: "boost" | "name", price: CoinPriceValue, form: ReactNode): Sale =>
    ({ price, open: open === kind, onOpenChange: (next) => setOpen(next ? kind : null), children: open === kind ? form : null });
  const until = isCase(boost) && boost.until ? "24 Dec, 17:20" : null;
  return <CoinPromotions symbol={symbol}
    boost={isCase(boost) ? boostStatus(boost, sale("boost", SUI_PRICE, <BoostFormExample until={until} onDone={() => setOpen(null)} />)) : boost}
    name={isCase(name) ? nameStatus(name, sale("name", NAME_PRICE, <CoinNameExample />)) : name} />;
}
