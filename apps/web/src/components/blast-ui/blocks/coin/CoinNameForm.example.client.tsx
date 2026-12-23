"use client";

import { useState } from "react";
import type { ActionBlock } from "../../kit/MainAction.tsx";
import { CoinNameForm, type CoinNameAvailability } from "./CoinNameForm.tsx";
import { USDC_PRICE } from "./CoinPrice.example.tsx";
import type { CoinNameProblem } from "./coin-name-text.ts";
import type { PurchasePress } from "./PurchaseAction.tsx";

const COIN = { key: "0x5d3f7a::x69::X69", symbol: "X69", iconUrl: null };

export function CoinNameExample({ start = "x69", availability = "available", problem = null, signedIn = true, step = "", press = "pay", block = null, error = "", bought = false }: Readonly<{
  start?: string;
  availability?: CoinNameAvailability;
  problem?: CoinNameProblem | null;
  signedIn?: boolean;
  step?: string;
  press?: PurchasePress;
  block?: ActionBlock | null;
  error?: string;
  bought?: boolean;
}>) {
  const [name, setName] = useState(start);
  return <CoinNameForm coin={COIN} name={name} onName={setName} problem={problem} availability={availability} price={USDC_PRICE} days={365}
    signedIn={signedIn} step={step} press={press} block={block} error={error} onPay={() => undefined}
    bought={bought ? { until: "18 Dec 2027", digest: "9xQ1111111111111111111111111111111111111111", onCopy: () => undefined } : null} />;
}
