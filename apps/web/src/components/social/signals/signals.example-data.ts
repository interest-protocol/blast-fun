import type { SignalPerson, SignalTrade, SocialSignals } from "@blast/core/web/contracts/signals.ts";
import type { SocialNotification } from "@blast/core/web/contracts/notifications.ts";

/** Example signals for the tests and the dev catalog. */
export const NOW = new Date(2026, 11, 23, 15).getTime();
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const hex = (byte: number) => "0x" + byte.toString(16).padStart(2, "0").repeat(32);
export const account = (callsign: string, display_name = callsign[0]!.toUpperCase() + callsign.slice(1)) => ({ callsign, display_name, avatar_url: null, verified: false });

export const coin = (byte: number, symbol: string, name = symbol) => ({ coin_key: hex(byte), coin_type: `${hex(byte)}::coin::COIN`, name, symbol, icon_url: "" });
export const COINS = {
  FERRO: coin(1, "FERRO", "Ferro"), CUSTARD: coin(2, "CUSTARD", "Custard"), BRRR: coin(3, "BRRR"), X69: coin(4, "69x"), QUANTUM: coin(5, "QSUI", "Quantum Sui"),
  PUFF: coin(6, "PUFF", "Puff"), NOVA: coin(7, "NOVA", "Nova"), JOEY: coin(8, "JOEY", "Joey"),
} as const;

export type Share = Readonly<{ who: string | null; role?: SignalPerson["role"]; trades?: number; usd: string | null; price?: string | null; ago?: number; isNew?: boolean }>;

export function trade(side: "buy" | "sell", of: SignalTrade["coin"], shares: readonly Share[]): SignalTrade {
  const people = shares.map(({ who, role = null, trades = 1, usd, price = "0.001", ago = HOUR, isNew = false }): SignalPerson => ({
    account: who === null ? null : account(who), role, trades, usd, price_usd: price, first_ms: NOW - ago - (trades > 1 ? MINUTE : 0), last_ms: NOW - ago, new: isNew,
  }));
  const usd = people.some(person => person.usd === null) ? null : String(people.reduce((sum, person) => sum + Number(person.usd), 0));
  return {
    side, coin: of, people, usd, price_usd: people[0]!.price_usd, trades: people.reduce((sum, person) => sum + person.trades, 0),
    first_ms: Math.min(...people.map(person => person.first_ms)), last_ms: Math.max(...people.map(person => person.last_ms)), new: people.some(person => person.new),
  };
}

export function note(id: number, fields: Partial<SocialNotification> & Pick<SocialNotification, "title">): SocialNotification {
  const { coin_key } = fields.coin ?? {};
  return { id: String(id), kind: "follow", sub: "", occurred_at_ms: NOW - HOUR, read: true, href: coin_key ? `/coin/${coin_key}` : "/", presale: null, coin: null, actor: null, ...fields };
}

export const sale = (byte: number, name: string, symbol: string) => ({ presale_id: hex(byte), name, symbol, icon_url: "", coin_type: `${hex(byte)}::coin::COIN` });

export const EMPTY: SocialSignals = { from_ms: null, next_cursor: null, read_through: null, trades: [], bonding: [], presales: [], payouts: [], moves: [] };

const curve = (progress_bps: number, quote_remaining: string) => ({ lifecycle: "live" as const, progress_bps, quote_remaining, quote_symbol: "SUI", quote_decimals: 9 });
const share = (who: string, usd: string): SignalPerson => ({ account: account(who), role: null, trades: 1, usd, price_usd: null, first_ms: NOW - HOUR, last_ms: NOW - HOUR, new: true });

/** A busy week: every group, a dev sale and a coin three people bought. */
export const BUSY: SocialSignals = {
  from_ms: NOW - 5 * DAY, next_cursor: "older", read_through: "90",
  trades: [
    trade("sell", COINS.NOVA, [{ who: null, role: "dev", usd: "900", ago: 12 * MINUTE, isNew: true }]),
    trade("buy", COINS.FERRO, [
      { who: "mira", trades: 3, usd: "640", ago: 2 * HOUR, isNew: true }, { who: "kai", usd: "420", ago: 3 * HOUR, isNew: true }, { who: "cussy", trades: 2, usd: "180", ago: 4 * HOUR },
    ]),
    trade("sell", COINS.QUANTUM, [{ who: "jose", usd: "24.29", ago: 3 * HOUR, isNew: true }]),
    trade("buy", COINS.CUSTARD, [{ who: "cussy", trades: 4, usd: "15.34", ago: 5 * HOUR, isNew: true }]),
    trade("buy", COINS.BRRR, [{ who: "nefarii", trades: 2, usd: "310", ago: 9 * HOUR, isNew: true }]),
    trade("sell", COINS.JOEY, [{ who: "kai", trades: 2, usd: "300", ago: DAY }, { who: "lulu", usd: "120", ago: DAY }]),
    trade("buy", COINS.X69, [{ who: "cussy", trades: 15, usd: "9.01", ago: 3 * DAY }]),
    trade("sell", COINS.BRRR, [{ who: "lulu", usd: "55", ago: 4 * DAY }]),
    trade("buy", COINS.QUANTUM, [{ who: "jose", trades: 4, usd: "3.57", ago: 5 * DAY }]),
    trade("buy", COINS.PUFF, [{ who: "mira", usd: "60", ago: 5 * DAY }, { who: "cussy", trades: 2, usd: "36", ago: 5 * DAY }]),
  ],
  bonding: [
    { note: note(80, { kind: "fill", title: "Puff reached 90% of its bonding target", coin: COINS.PUFF, read: false }), new: true, curve: curve(9_412, "312000000000") },
    { note: note(79, { kind: "fill", title: "Ferro reached 80% of its bonding target", coin: COINS.FERRO, read: false }), new: true, curve: curve(8_130, "1010000000000") },
    { note: note(78, { title: "Jose launched Quantum Sui", coin: COINS.QUANTUM, actor: account("jose") }), new: false, curve: curve(4_400, "2900000000000") },
    { note: note(77, { kind: "graduated", title: "Joey bonded", sub: "Now trading on Bluefin", coin: COINS.JOEY, occurred_at_ms: NOW - 2 * DAY }), new: false, curve: { ...curve(10_000, "0"), lifecycle: "migrated" } },
  ],
  presales: [
    { note: note(76, { title: "Kai blasted $50 into Moonbag", presale: sale(20, "Moonbag", "MOON"), read: false }), new: true, phase: "pending", start_ms: NOW + 42 * MINUTE, end_ms: null, filled_bps: null, people: [share("kai", "50")] },
    { note: note(75, { title: "Mira blasted $20 into Glint", presale: sale(21, "Glint", "GLINT"), read: false }), new: true, phase: "open", start_ms: NOW - DAY, end_ms: NOW + 3 * HOUR, filled_bps: 8_200, people: [share("mira", "20"), share("nefarii", "10")] },
    { note: note(74, { kind: "claim", title: "Claims are open for Nogas", sub: "Your NOGAS are ready", presale: sale(22, "Nogas", "NOGAS"), occurred_at_ms: NOW - DAY }), new: false, phase: "trading", start_ms: null, end_ms: null, filled_bps: null, people: [] },
  ],
  payouts: [note(73, { kind: "funded", title: "We contributed your share", href: "/invites", occurred_at_ms: NOW - 2 * DAY })],
  moves: [note(72, { title: "Mira locked 1.2M FERRO in vesting", coin: COINS.FERRO, actor: account("mira"), occurred_at_ms: NOW - 7 * HOUR })],
};
