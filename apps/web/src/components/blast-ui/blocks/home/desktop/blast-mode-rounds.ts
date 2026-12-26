/*
 * Several quick trades pressed one after the other leave as one transaction (`social/trade/trade-rounds.ts`). Here is what
 * Blast mode's bar says about them.
 */

import { TRADE_VERBS, type ShownTrade, type TradeEnd } from "#web/components/blast-feel/trade-show.ts";

/** What the bar reads of the store's rounds. */
export type RoundCoin = Readonly<{ id: number; state: "pricing" | "waiting" | "buying" | "bought" | "not_bought" | "unknown" }> & Pick<ShownTrade, "side" | "coin" | "symbol" | "iconUrl">;
export type Round = Readonly<{
  id: number;
  phase: "gathering" | "building" | "signing" | "landing" | "done";
  /** The trader's own wallet opens a window for it, by its name when that is known. */
  asks: boolean;
  walletName: string | null;
  coins: readonly RoundCoin[];
}>;
/** `out`: on its way, or just done. `next`: still gathering. */
export type Rounds = Readonly<{ out: Round | null; next: Round | null }>;

const NAMES = {
  buy: { many: "buys", pending: TRADE_VERBS.buy.pending, confirmed: TRADE_VERBS.buy.confirmed, none: "Not bought" },
  sell: { many: "sells", pending: TRADE_VERBS.sell.pending, confirmed: TRADE_VERBS.sell.confirmed, none: "Not sold" },
  both: { many: "trades", pending: "Trading", confirmed: "Traded", none: "Not traded" },
} as const;

/** `gather`: nothing has left yet, and each coin can still be taken out. `wait`: on their way. */
export type TradesEnd = "gather" | "wait" | TradeEnd;

/** "+5" stands for the first five of eight: how many of the first coins it counts. The last three always stand there. */
export const countedOf = (count: number) => count > 4 ? count - 3 : 0;

/** Those that gather have a picture each up to here, so each can be taken out. The first of more are counted at every width. */
export const GATHERED_SHOWN = 8;

/** How much room several trades take, by their pictures ("+5" is one): up to 3, up to 5, up to 8, or more. Null for a coin alone, which shows its own trade. */
export function roundsSize({ out, next }: Rounds): "few" | "some" | "many" | "most" | null {
  const [going, gathering] = [out?.coins.length ?? 0, next?.coins.length ?? 0];
  if (going + gathering < 2) return null;
  // The count stands in the place of a fourth picture.
  const pictures = Math.min(going, 4) + Math.min(gathering, GATHERED_SHOWN);
  if (pictures <= 3) return "few";
  if (pictures <= 5) return "some";
  return pictures <= 8 ? "many" : "most";
}

function namesOf(coins: readonly RoundCoin[]) {
  const sides = new Set(coins.map(({ side }) => side));
  return NAMES[sides.size > 1 ? "both" : coins[0]?.side ?? "buy"];
}

const inState = (coins: readonly RoundCoin[], state: RoundCoin["state"]) => coins.filter((coin) => coin.state === state);

function roundEnd({ phase, coins }: Round): TradesEnd {
  if (phase === "gathering") return "gather";
  if (inState(coins, "buying").length > 0) return "wait";
  // What left is one transaction and ends one way: no coin of it is bought while nobody can say of another.
  if (inState(coins, "bought").length > 0) return "confirmed";
  return inState(coins, "unknown").length > 0 ? "unknown" : "failed";
}

/** A round in two or three words: "3 buys", "Buying 3", "Approve in Slush", "Bought 2 of 3". */
function roundWords({ phase, asks, walletName, coins }: Round, end: TradesEnd): string {
  const { many, pending, confirmed, none } = namesOf(coins);
  const bought = inState(coins, "bought").length;
  switch (end) {
    case "gather": return `${coins.length} ${many}`;
    case "wait": return phase === "signing" && asks ? `Approve in ${walletName ?? "your wallet"}` : `${pending} ${inState(coins, "buying").length}`;
    case "confirmed": return bought === coins.length ? `${confirmed} ${bought}` : `${confirmed} ${bought} of ${coins.length}`;
    case "unknown": return "Not finished yet";
    case "failed": return none;
  }
}

/** The coins as they stand. Where the first of them are counted, those that were not traded stand last, in sight. */
function standing(coins: readonly RoundCoin[]): readonly RoundCoin[] {
  const left = inState(coins, "not_bought");
  if (left.length === 0 || countedOf(coins.length) === 0) return coins;
  return [...coins.filter(({ state }) => state !== "not_bought"), ...left];
}

export function roundFace(round: Round): Readonly<{ end: TradesEnd; side: "buy" | "sell"; words: string; coins: readonly RoundCoin[] }> {
  const end = roundEnd(round);
  return { end, side: round.coins.every(({ side }) => side === "sell") ? "sell" : "buy", words: roundWords(round, end), coins: standing(round.coins) };
}

/** Changes when a coin that gathers may stand somewhere else: another coin came or left, or the round before it. */
export function gatheringPlace(rounds: Rounds): string {
  return [roundsSize(rounds), rounds.out === null, ...rounds.next?.coins.map(({ id }) => id) ?? []].join(" ");
}

const symbols = (coins: readonly RoundCoin[]) => coins.map(({ symbol }) => symbol).join(", ");

function roundLine(round: Round): string {
  const { end, words } = roundFace(round);
  // When none was traded, the words say it of all.
  const isLeft = ({ state }: RoundCoin) => end !== "failed" && state === "not_bought";
  const left = round.coins.filter(isLeft);
  const line = `${words} · ${symbols(round.coins.filter((coin) => !isLeft(coin)))}`;
  return left.length === 0 ? line : `${line}. ${namesOf(left).none}: ${symbols(left)}`;
}

/** The rounds in one line, for who hears them: "Buying 3 · JOEY, MANIFEST, NOGAS. Next: WHEELS". */
export function roundsLine({ out, next }: Rounds): string {
  return [out && roundLine(out), next && (out ? `Next: ${symbols(next.coins)}` : roundLine(next))].filter(Boolean).join(". ");
}
