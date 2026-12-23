import type { SmartMoneyFill, SmartMoneySaleTrade } from "@blast/core/modules/social/contracts/smart-money.ts";
import { accountSale } from "./example-board.ts";
import type { SaleStory } from "./feed.ts";

const TOKENS = 1e9;
const ATOMS = 1e9;
const SUPPLY = String(TOKENS * ATOMS);
const HOUR = 3_600_000;

/** One trade: how far into the round it is (0…1), the market cap it happened at, and the dollars. */
type Step = Readonly<{ at: number; cap: number; usd: number; side?: "sell"; presale?: true }>;
type Example = Readonly<{ t: SmartMoneyFill; story: SaleStory }>;

/** A round and the sale that ends it, with the sale's cost, profit and return worked out as the worker does. */
function example(steps: readonly Step[], exit: Readonly<{ cap: number; part?: number }>, hours: number, fill: Partial<SmartMoneyFill> = {}): Example {
  let held = 0;
  let basis = 0;
  for (const { cap, usd, side } of steps) {
    const tokens = usd / cap * TOKENS;
    if (side) basis -= basis * tokens / held;
    else basis += usd;
    held += side ? -tokens : tokens;
  }
  const sold = held * (exit.part ?? 1);
  const cost = basis * (exit.part ?? 1);
  const usd = sold * exit.cap / TOKENS;
  const start = accountSale.timestampMs - hours * HOUR;
  const amount = (tokens: number) => String(Math.round(tokens * ATOMS));
  const trades: SmartMoneySaleTrade[] = [...steps.map(step => ({
    atMs: start + Math.round(step.at * hours * HOUR), side: step.side ?? "buy" as const, presale: !!step.presale,
    usd: String(step.usd), amount: amount(step.usd / step.cap * TOKENS),
  })), { atMs: accountSale.timestampMs, side: "sell", presale: false, usd: usd.toFixed(6), amount: amount(sold) }];
  const caps = [...steps, { at: 1, cap: exit.cap }];
  const points = Array.from({ length: 97 }, (_, i) => {
    const at = i / 96;
    const next = Math.max(1, caps.findIndex(step => step.at >= at));
    const [a, b] = [caps[next - 1]!, caps[next]!];
    const k = (at - a.at) / (b.at - a.at || 1);
    // The market wanders between two trades and is at each trade's own price when it happens.
    const wander = Math.sin(k * Math.PI) * (Math.sin(i * 1.7) + Math.sin(i * .61)) * .07;
    return { atMs: start + Math.round(at * hours * HOUR), priceUsd: (a.cap + (b.cap - a.cap) * k) * (1 + wander) / TOKENS };
  });
  const t: SmartMoneyFill = { ...accountSale, amount: amount(sold), usd: usd.toFixed(2), costUsd: cost.toFixed(2),
    profitUsd: (usd - cost).toFixed(2), returnPct: ((usd / cost - 1) * 100).toFixed(2), ...fill };
  return { t, story: { sale: t.position, supply: SUPPLY, points, trades } };
}

export const saleExamples = {
  one: example([{ at: 0, cap: 59_000, usd: 200 }], { cap: 128_000 }, 30, { position: "1:2:3:13" }),
  five: example([{ at: 0, cap: 21_000, usd: 120 }, { at: .12, cap: 34_000, usd: 80 }, { at: .3, cap: 26_500, usd: 150 },
    { at: .47, cap: 52_000, usd: 60 }, { at: .6, cap: 71_000, usd: 90 }], { cap: 214_000 }, 76, { position: "1:2:3:7", symbol: "ORBIT" }),
  loss: example([{ at: 0, cap: 88_000, usd: 240 }, { at: .4, cap: 51_000, usd: 100 }], { cap: 33_500 }, 9, { position: "1:2:3:8", symbol: "FLAME" }),
  part: example([{ at: 0, cap: 44_000, usd: 300 }, { at: .55, cap: 97_000, usd: 260, side: "sell" }], { cap: 162_000, part: .5 }, 52, { position: "1:2:3:9", symbol: "PIP" }),
  presale: example([{ at: 0, cap: 20_000, usd: 500, presale: true }], { cap: 1_240_000 }, 240, { position: "1:2:3:10", symbol: "MOCHI" }),
  tiny: example([{ at: 0, cap: 940, usd: .07 }], { cap: 1_310 }, .4, { position: "1:2:3:11", symbol: "GRANDMASCOOKIEJAR" }),
  crowd: example(Array.from({ length: 40 }, (_, i) => ({ at: i / 44, cap: 30_000 + 9_000 * Math.sin(i / 3) + i * 900, usd: 25 })),
    { cap: 58_000 }, 300, { position: "1:2:3:12", symbol: "LADDER" }),
} satisfies Record<string, Example>;
