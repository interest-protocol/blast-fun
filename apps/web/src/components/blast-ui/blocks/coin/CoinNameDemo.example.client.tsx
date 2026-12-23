"use client";

import { useEffect, useState } from "react";
import { coinNameIssue, tickerStem } from "@blast/core/modules/social/contracts/coin-names.ts";
import { CoinPromotions } from "./CoinPromotions.tsx";
import { CoinNameForm, type CoinNameAvailability } from "./CoinNameForm.tsx";
import { USDC_PRICE } from "./CoinPrice.example.tsx";
import { coinNameProblem } from "./coin-name-text.ts";

/** NOGAS as it is on blast.fun: its real logo and ticker. */
const NOGAS = {
  key: "0x34c1749c40571ae39c8253faf89aa28cb30e18cf7b2823106f327dc6ed8edf1c::nogas::NOGAS",
  symbol: "NOGAS",
  iconUrl: "https://h4swpwiztxadr5wd.public.blob.vercel-storage.com/create-logos/b8bba38bed7173eeb48f9556d6ab73cb0f5ef8da33fd90ed42b6372e9f600f25.webp",
};
/** Names someone else already holds, so the taken state can be tried. */
const TAKEN = new Set(["nogas"]);

/**
 * The whole purchase on NOGAS with the real naming rules and a stand-in for
 * the network: the availability read answers after 600 ms, the wallet after
 * 1.5 s and the chain after another 1.5 s. Nothing is paid.
 */
export function CoinNameDemo() {
  const [open, setOpen] = useState(true);
  const [named, setNamed] = useState<string | null>(null);
  return <CoinPromotions symbol={NOGAS.symbol} boost={null} name={{
    live: named === null ? null : { name: named, url: `https://blast.fun/coin/${named}`, until: "18 Dec 2027" },
    example: "nogas", length: "one year",
    sale: { price: USDC_PRICE, open, onOpenChange: setOpen, children: open ? <DemoForm onBought={(name) => { setNamed(name); setOpen(false); }} /> : null },
  }} />;
}

function DemoForm({ onBought }: Readonly<{ onBought: (name: string) => void }>) {
  const [name, setName] = useState("nogas");
  const [checked, setChecked] = useState<string | null>(null);
  const [step, setStep] = useState("");
  const [bought, setBought] = useState(false);
  const issue = coinNameIssue(name, NOGAS.symbol);
  useEffect(() => {
    if (issue) return;
    const timer = setTimeout(() => setChecked(name), 600);
    return () => clearTimeout(timer);
  }, [name, issue]);
  const availability: CoinNameAvailability = issue ? null : checked !== name ? "checking" : TAKEN.has(name) ? "taken" : "available";
  const pay = () => {
    setStep("Approve in your wallet");
    setTimeout(() => setStep("Confirming"), 1500);
    setTimeout(() => { setStep(""); setBought(true); }, 3000);
  };
  return <CoinNameForm coin={NOGAS} name={name} onName={setName} problem={issue && coinNameProblem(issue, name, tickerStem(NOGAS.symbol))}
    availability={availability} price={USDC_PRICE} days={365} signedIn step={step} press="pay" block={null} error="" onPay={pay}
    bought={bought ? { until: "18 Dec 2027", digest: "9xQ1111111111111111111111111111111111111111", onCopy: () => onBought(name) } : null} />;
}
