"use client";

import { useEffect, useState } from "react";
import { coinNameIssue, tickerStem } from "@blast/core/modules/social/contracts/coin-names.ts";
import { NOVA_COIN } from "../../example-coins.ts";
import { CoinPromotions } from "./CoinPromotions.tsx";
import { CoinNameForm, type CoinNameAvailability } from "./CoinNameForm.tsx";
import { NAME_PRICE } from "./CoinPrice.example.tsx";
import { coinNameProblem } from "./coin-name-text.ts";

const NOVA = { key: NOVA_COIN, symbol: "NOVA", iconUrl: null };
/** Names someone else already holds, so the taken state can be tried. */
const TAKEN = new Set(["nova"]);

/**
 * The whole purchase on NOVA with the real naming rules and a stand-in for
 * the network: the availability read answers after 600 ms, the wallet after
 * 1.5 s and the chain after another 1.5 s. Nothing is paid.
 */
export function CoinNameDemo() {
  const [open, setOpen] = useState(true);
  const [named, setNamed] = useState<string | null>(null);
  return <CoinPromotions symbol={NOVA.symbol} boost={null} name={{
    live: named === null ? null : { name: named, url: `https://blast.fun/coin/${named}`, until: "18 Dec 2027" },
    example: "nova", length: "one year",
    sale: { price: NAME_PRICE, open, onOpenChange: setOpen, children: open ? <DemoForm onBought={(name) => { setNamed(name); setOpen(false); }} /> : null },
  }} />;
}

function DemoForm({ onBought }: Readonly<{ onBought: (name: string) => void }>) {
  const [name, setName] = useState("nova");
  const [checked, setChecked] = useState<string | null>(null);
  const [step, setStep] = useState("");
  const [bought, setBought] = useState(false);
  const issue = coinNameIssue(name, NOVA.symbol);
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
  return <CoinNameForm coin={NOVA} name={name} onName={setName} problem={issue && coinNameProblem(issue, name, tickerStem(NOVA.symbol))}
    availability={availability} price={NAME_PRICE} days={365} signedIn step={step} press="pay" block={null} error="" onPay={pay}
    bought={bought ? { until: "18 Dec 2027", digest: "9xQ1111111111111111111111111111111111111111", onCopy: () => onBought(name) } : null} />;
}
