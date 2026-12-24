import type { Round, RoundCoin, Rounds } from "#web/components/social/trade/trade-rounds.ts";

const coins = (symbols: string, change: (symbol: string) => Partial<RoundCoin> = () => ({})): RoundCoin[] =>
  symbols.split(" ").map((symbol, id) => ({ id, state: "buying", side: "buy", coin: symbol, symbol, amount: "2 SUI", iconUrl: null, ...change(symbol) }));
const round = (id: number, phase: Round["phase"], of: readonly RoundCoin[]): Round => ({ id, phase, asks: phase === "signing", walletName: phase === "signing" ? "Slush" : null, coins: of });

const THREE = "JOEY MANIFEST NOGAS";
const gathering = (symbols: string) => round(2, "gathering", coins(symbols, () => ({ state: "waiting" })));
const none = (symbol?: string) => (each: string): Partial<RoundCoin> => symbol && each !== symbol ? { state: "bought" } : { state: "not_bought", why: "The price moved past your slippage." };

/** Several quick buys in each state the bar can show them in. */
export const EXAMPLE_ROUNDS = {
  gathering: { out: null, next: gathering(THREE) },
  buying: { out: round(1, "landing", coins(THREE)), next: null },
  asking: { out: round(1, "signing", coins(THREE)), next: null },
  more: { out: round(1, "landing", coins(THREE)), next: gathering("WHEELS KOALA") },
  bought: { out: round(1, "done", coins(THREE, () => ({ state: "bought" }))), next: null },
  partly: { out: round(1, "done", coins(THREE, none("MANIFEST"))), next: null },
  failed: { out: round(1, "done", coins(THREE, none())), next: null },
  unknown: { out: round(1, "done", coins(THREE, () => ({ state: "unknown" }))), next: null },
  eight: { out: round(1, "building", coins(`WHEELS KOALA TURBO PEPE BONK ${THREE}`)), next: null },
  sells: { out: round(1, "landing", coins(THREE, () => ({ side: "sell", amount: "25%" }))), next: null },
} as const satisfies Record<string, Rounds>;
