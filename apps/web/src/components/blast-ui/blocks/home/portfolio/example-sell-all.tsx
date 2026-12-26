"use client";

import { useState } from "react";

import type { PayCoin } from "../../../kit/icons-coin.tsx";
import { SellAllHead, SellAllPayout } from "./SellAll.tsx";
import { SellAllForm, type SellAllLine } from "./SellAllForm.tsx";

type Held = Readonly<{ symbol: string; name: string; usd: number; verified?: boolean; impact?: number; stays?: string; stuck?: string }>;

const HELD: readonly Held[] = [
  { symbol: "AUG", name: "August", usd: 4298 },
  { symbol: "STONE", name: "Stone Cut", usd: 2677.6 },
  { symbol: "WAL", name: "Walrus", usd: 1204.4, verified: true },
  { symbol: "VELA", name: "Vela", usd: 982.01 },
  { symbol: "SNOW", name: "Snowball", usd: 945.92, impact: 4.2 },
  { symbol: "SUN", name: "Sun", usd: 572.19 },
  { symbol: "DRIFT", name: "Drift", usd: 412.98 },
];
const KEPT: readonly Held[] = [
  { symbol: "CLOUD", name: "Cloudline", usd: 378.12, impact: 38 },
  { symbol: "MIST", name: "Mistral", usd: 12.4, stays: "Value unknown" },
  { symbol: "PEBBLE", name: "Pebble", usd: 0.31, stays: "Value unknown" },
  { symbol: "haSUI", name: "Staked SUI", usd: 343.45, stays: "Still staked" },
  { symbol: "FOG", name: "Fogline", usd: 0, stuck: "No market" },
];
const UNKNOWN = KEPT.filter(({ stays }) => stays === "Value unknown").map(({ symbol }) => symbol);
const SUI_USD = 3.62;
const noop = () => {};

const figure = (value: number, digits: number) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const inCoin = (usd: number, pay: PayCoin) => {
  const units = pay === "SUI" ? usd / SUI_USD : usd;
  return `${figure(units, units >= 100 ? 0 : 2)} ${pay}`;
};
const brings = ({ usd, impact = 0 }: Held) => usd * (1 - impact / 100);

function noteOf(held: Held): string {
  if (held.stuck) return held.stuck;
  if (held.impact) return `−${held.impact}% price impact`;
  return held.stays ?? `$${figure(brings(held), 2)}`;
}

function toneOf({ impact = 0 }: Held): SellAllLine["tone"] {
  if (impact === 0) return undefined;
  return impact > 10 ? "down" : "warn";
}

/** The list with the board's wallet: tick coins, switch SUI and USDC. */
export function SellAllExample({ phone, onBack = noop, state }: Readonly<{ phone?: boolean; onBack?: () => void; state?: "loading" | "signing" }>) {
  const [pay, setPay] = useState<PayCoin>("SUI");
  const [picks, setPicks] = useState<ReadonlySet<string>>(() => new Set(HELD.map(({ symbol }) => symbol)));
  const loading = state === "loading";
  const line = (held: Held): SellAllLine => ({
    key: held.symbol, symbol: held.symbol, name: held.name, logo: null, verified: held.verified,
    picked: held.stuck ? null : picks.has(held.symbol),
    gets: inCoin(brings(held), pay), note: noteOf(held), tone: toneOf(held),
  });
  const picked = [...HELD, ...KEPT].filter(({ symbol }) => picks.has(symbol));
  const total = picked.reduce((sum, held) => sum + brings(held), 0);
  const pick = (keys: readonly string[], on: boolean) => setPicks((now) => {
    const next = new Set(now);
    for (const key of keys) {
      if (on) next.add(key);
      else next.delete(key);
    }
    return next;
  });
  return (
    <>
      <SellAllHead onBack={onBack} phone={phone}><SellAllPayout onChange={setPay} value={pay} /></SellAllHead>
      <SellAllForm
        action={{
          verb: `Sell ${picked.length} coins`, onPress: noop, waiting: loading,
          block: picked.length > 0 ? null : { reason: "Pick a coin" },
          working: state === "signing" ? "Confirm in your wallet…" : null,
        }}
        facts={[
          { label: "You get", value: loading ? null : pay === "SUI" ? `~$${figure(total, 0)} · ${inCoin(total, pay)}` : inCoin(total, pay), total: true },
          { label: "At least", value: loading ? null : inCoin(total * 0.99, pay) },
        ]}
        kept={KEPT.map(line)} loading={loading} waiting={loading} locked={state === "signing"} onPick={(key, on) => pick([key], on)} unknown={{ count: UNKNOWN.length, picked: UNKNOWN.every((symbol) => picks.has(symbol)), onPick: (on) => pick(UNKNOWN, on) }} phone={phone} sold={HELD.map(line)} />
    </>
  );
}
