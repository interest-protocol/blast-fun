"use client";

import { useState } from "react";
import { CoinNameForm, type CoinNameAvailability } from "./CoinNameForm.tsx";

const COIN = { key: "0x5d3f7a::x69::X69", symbol: "X69", iconUrl: null };

export function CoinNameExample({ start = "x69", availability = "available", problem = "", signedIn = true, busy = false, error = "", bought = false }: Readonly<{
  start?: string;
  availability?: CoinNameAvailability;
  problem?: string;
  signedIn?: boolean;
  busy?: boolean;
  error?: string;
  bought?: boolean;
}>) {
  const [name, setName] = useState(start);
  return <CoinNameForm coin={COIN} name={name} onName={setName} problem={problem} availability={availability} price="50 USDC" days={365}
    signedIn={signedIn} busy={busy} step="Approve in your wallet" error={error} onPay={() => undefined}
    bought={bought ? { until: "18 Dec 2027", digest: "9xQ1111111111111111111111111111111111111111", onCopy: () => undefined } : null} />;
}
