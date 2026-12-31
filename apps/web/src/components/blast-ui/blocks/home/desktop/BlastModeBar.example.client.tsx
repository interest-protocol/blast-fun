"use client";

import { useState } from "react";
import { createStore } from "zustand/vanilla";

import type { PayCoin } from "../../../kit/icons-coin.tsx";
import { useKitPopoverTrigger } from "../../../kit/KitPopover.tsx";
import { BlastModeBar, type BlastModeBarProps } from "./BlastModeBar.tsx";
import type { BuyModeNews } from "./buy-mode.ts";
import styles from "./example-home.module.css";

const none = () => undefined;
const NO_ROUNDS: BlastModeBarProps["rounds"] = { out: null, next: null };

/** The bar on its own: it saves what is typed, as the Quick Buy setting does. */
export function BlastModeBarExample({ news = null, held = null, wallet = "", rounds = NO_ROUNDS, balances = { SUI: "4.2", USDC: "2.36" } }: Readonly<{
  news?: BuyModeNews; held?: boolean | null; wallet?: string; rounds?: BlastModeBarProps["rounds"]; balances?: BlastModeBarProps["balances"];
}>) {
  const [stores] = useState(() => ({ news: createStore<BuyModeNews>()(() => news), aim: createStore<boolean | null>()(() => held) }));
  const [pay, setPay] = useState<PayCoin>("SUI");
  const [amount, setAmount] = useState("2");
  const [draft, setDraft] = useState<string | null>(null);
  const presetTrigger = useKitPopoverTrigger();
  return <div className={styles.dock}><BlastModeBar {...stores} amount={amount} balances={balances} draft={draft} onAmount={setAmount} onDraft={setDraft} onExit={none} onPay={setPay} onTakeOut={none} pay={pay} presetTrigger={presetTrigger} rounds={rounds} wallet={wallet} /></div>;
}
