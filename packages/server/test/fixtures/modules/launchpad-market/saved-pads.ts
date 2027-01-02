import { padCardSchema, type PadCard, type PadQuoteRate, type SavedPads } from "@blast/core/modules/launchpad-contract/pad-cards.ts";

/** The same numbers on every run. */
export function seeded(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const whole = (below: number) => Math.floor(next() * below);
  const pick = <Item>(items: readonly Item[]): Item => items[whole(items.length)]!;
  const digits = (most: number) => Array.from({ length: whole(most) + 1 }, () => whole(10)).join("").replace(/^0+(?=\d)/, "");
  return { whole, pick, digits, maybe: <Value>(chance: number, value: () => Value) => (next() < chance ? value() : null) };
}

export const SAVED_NOW_MS = 1_798_488_000_000;
const DAY_MS = 86_400_000;
const SLOT_MS = 45 * 60_000;
export const launchId = (place: number) => `0x${place.toString(16).padStart(64, "0")}`;
const PADS = ["suipump", "popular", "perpsplexity"] as const;
const WORDS = ["Moon", "MOON", "moonlight", "ＭＯＯＮ", "İstanbul", "ΣΟΦΟΣ", "ﬁne", "Straße", "中文幣", "🚀 Rocket", "50% off_", "a", "Dog", "dogwif"] as const;
const QUOTES = [["sui", "9"], ["usdc", "6"], ["pop", "9"], ["wide", "18"], ["flat", "0"], ["unknown", null], ["worthless", "9"], ["unpriced", "6"]] as const;

/** Coins of every kind: new and old, on curves and graduated, quiet, unpriced, with equal places and with awkward names. */
export function savedPads(seed: number, size: number): SavedPads {
  const { whole, pick, digits, maybe } = seeded(seed);
  const decimal = () => pick([() => digits(3), () => `0.${digits(30).replace(/0+$/, "")}1`, () => `${digits(6)}.${digits(12).replace(/0+$/, "")}5`])();
  const trades = (most: number) => {
    const [buys, sells] = [whole(most), whole(most)];
    return { volume: buys + sells === 0 ? "0" : pick([digits(16), digits(4), "0", "5000000"]), buys, sells, traders: whole(20) };
  };
  const card = (place: number, pad: string): PadCard => {
    const graduatedMs = pad === "blast" ? SAVED_NOW_MS - whole(50) * 3_600_000 : maybe(0.4, () => SAVED_NOW_MS - whole(50) * 3_600_000);
    const [quote, quoteDecimals] = pick(QUOTES);
    return padCardSchema.parse({
      launch_id: launchId(place), pad, coin_type: `${launchId(whole(size))}::Coin${whole(3)}::COIN`,
      name: maybe(0.9, () => `${pick(WORDS)} ${pick(WORDS)}`), symbol: maybe(0.9, () => pick(WORDS)), icon_url: null,
      decimals: maybe(0.95, () => pick(["0", "6", "9", "18"])), creator: maybe(0.9, () => launchId(whole(9))),
      status: graduatedMs === null ? "bonding" : "graduated",
      launched_ms: SAVED_NOW_MS - whole(40) * 3_600_000, opens_ms: null, graduated_ms: graduatedMs,
      raised: pick([digits(14), digits(14), "0", "-5"]), target: maybe(0.9, () => pick(["9000000000000", digits(13), "0"])), supply: digits(18),
      price: maybe(0.95, decimal), last_trade_ms: maybe(0.9, () => SAVED_NOW_MS - whole(30) * 3_600_000), holders: maybe(0.9, () => whole(30)),
      top10_bps: "3120", dev: { balance: "5" }, pools: [], special: pad === "blast" ? { presale_id: launchId(place) } : null,
      quote: { coin_type: `quote::${quote}`, symbol: quote, decimals: quoteDecimals },
      valued_supply: maybe(0.95, () => digits(18)), price_day_ago: maybe(0.6, decimal), price_usd_start: maybe(0.3, decimal),
      windows: { "5m": trades(2), "1h": trades(3), "24h": trades(4) },
      liquidity: { quote: maybe(0.95, () => digits(15)), coin: maybe(0.7, () => digits(17)) },
      next_ms: SAVED_NOW_MS + 60_000,
      // One close in some of the day's slots, the first and the last among them.
      closes: Array.from({ length: 33 }, (_, slot) => (Math.floor(SAVED_NOW_MS / SLOT_MS) - 32 + slot) * SLOT_MS + whole(SLOT_MS))
        .filter((at) => at > SAVED_NOW_MS - DAY_MS && at <= SAVED_NOW_MS && whole(3) > 0).map((at) => [at, maybe(0.9, decimal)]),
      past_line: maybe(0.2, () => ({ from_ms: 1, to_ms: 2, closes_bps: [10_000] })),
    });
  };
  const rates = new Map<string, PadQuoteRate>(QUOTES.filter(([quote]) => quote !== "unpriced")
    .map(([quote]) => [`quote::${quote}`, { usd: quote === "worthless" ? "0" : decimal(), usd_day_ago: maybe(0.8, decimal) }]));
  const places = Array.from({ length: size }, (_, place) => place);
  const sale = (place: number) => place % 10 === 0;
  return {
    pads: { cards: places.filter((place) => !sale(place)).map((place) => card(place, pick(PADS))), rates },
    blast: { cards: places.filter(sale).map((place) => card(place, "blast")), rates },
    pads_checkpoint: 9, pads_timestamp_ms: SAVED_NOW_MS, provenance: { checkpoint: 10, timestamp_ms: SAVED_NOW_MS },
  };
}
