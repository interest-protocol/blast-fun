"use client";

/*
 * Client wrappers for the phone Home block examples: they hold the state a server-rendered
 * example cannot, and replay sample events so the live motion can be seen in the catalog.
 */
import { useEffect, useState } from "react";

import { PhoneTicker, type PhoneTickerBuy } from "./PhoneTicker.tsx";

const BUYS: readonly PhoneTickerBuy[] = [
  { id: "b1", who: { name: "Nova", avatar: null, tone: "violet" }, verb: "bought", amount: 12.4, pay: "SUI", big: false, coin: { symbol: "MOON", name: "Paper Moon", href: "#moon", logo: null, tone: "neutral" } },
  { id: "b2", who: { name: "Reed", avatar: null, tone: "cyan" }, verb: "bought", amount: 420, pay: "SUI", big: true, coin: { symbol: "RAD", name: "Radial", href: "#rad", logo: null, tone: "cyan" } },
  { id: "b3", who: { name: "Ivy", avatar: null, tone: "warn" }, verb: "bought", amount: 64, pay: "USDC", big: false, coin: { symbol: "PICO", name: "Pico", href: "#pico", logo: null, tone: "warn" } },
];

/** The ticker taking a sample buy every two seconds: the slide, the green flash, gold for a big one. */
export function LiveTickerExample({ first }: Readonly<{ first: PhoneTickerBuy }>) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setN((value) => value + 1), 2000);
    return () => clearInterval(timer);
  }, []);
  return <PhoneTicker buy={n ? BUYS[(n - 1) % BUYS.length]! : first} />;
}
