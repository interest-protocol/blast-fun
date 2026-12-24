"use client";

import { useState } from "react";
import { createStore } from "zustand/vanilla";

import type { PayCoin } from "../../../kit/icons-coin.tsx";
import { useKitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { BlastModeBar, type BlastModeBarProps } from "./BlastModeBar.tsx";
import type { BuyModeNews } from "./buy-mode.ts";

const none = () => undefined;

/** The bar on its own: it saves what is typed, as the Quick Buy setting does. */
export function BlastModeBarExample({ news = null, held = null, wallet = "", balances = { SUI: "4.2", USDC: "2.36" } }: Readonly<{
  news?: BuyModeNews; held?: boolean | null; wallet?: string; balances?: BlastModeBarProps["balances"];
}>) {
  const [stores] = useState(() => ({ news: createStore<BuyModeNews>()(() => news), aim: createStore<boolean | null>()(() => held) }));
  const [pay, setPay] = useState<PayCoin>("SUI");
  const [amount, setAmount] = useState("2");
  const [draft, setDraft] = useState<string | null>(null);
  const presetTrigger = useKitPopoverTrigger();
  return <BlastModeBar {...stores} amount={amount} balances={balances} draft={draft} onAmount={setAmount} onDraft={setDraft} onExit={none} onPay={setPay} pay={pay} presetTrigger={presetTrigger} wallet={wallet} />;
}
