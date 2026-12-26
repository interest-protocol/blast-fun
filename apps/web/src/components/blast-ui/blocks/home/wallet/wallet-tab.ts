"use client";

import { createContext } from "react";

import type { WalletTab } from "./wallet-icons.tsx";

/** What opens from your balance: moving money, or selling your coins. */
export type WalletPage = WalletTab | "sell-all";

export const WALLET_TAB_LABEL: Readonly<Record<WalletTab, string>> = { deposit: "Deposit", withdraw: "Withdraw", bridge: "Bridge" };

/** The wallet pages this site offers, in order. Without Bridge no button leads to it. */
export const WalletTabs = createContext<readonly WalletTab[]>(["deposit", "withdraw", "bridge"]);
