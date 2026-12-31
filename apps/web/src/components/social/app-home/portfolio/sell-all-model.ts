import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { coinMarks, coreCoin, type CoinMarks } from "@blast/core/modules/social/coins/coin-catalog.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import { headerDollars } from "#web/components/blast-ui/header-figures.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";

import type { KeptReason } from "../../trade/sell-all-send.ts";
import type { QuickPay } from "../app-home-model";
import { balanceDollars } from "../desktop/desktop-home-model";
import { heldUsd, type SellPlan } from "./portfolio-model.ts";

/** One coin the trader could sell, with what is left of it. */
export type SellAllCoin = Readonly<{
  coinType: string;
  symbol: string;
  name: string;
  icon: string | null;
  presaleId: string | null;
  decimals: number;
  atoms: string;
  /** The whole balance, as it was read: a sale is cut from it until a newer read. */
  balance: string;
  usd: number | null;
}> & Pick<CoinMarks, "verified" | "verifiedCommunity">;

/** What Sell all needs of the portfolio. */
export type SellAllSource = Readonly<{
  coins: readonly SellAllCoin[];
  /** The account and wallet the coins belong to, and that wallet's address. */
  owner: string;
  address: string;
  /** When the balances were read. */
  readAt: number;
  /** The trader's own Quick Buy coin and slippage. */
  payout: QuickPay;
  slippageBps: number;
  hidden: boolean;
  /** How a coin trades now; `fresh` reads it again. */
  plan: (coinType: string, fresh: boolean) => Promise<SellPlan>;
  /** How a coin trades as far as this page knows, with nothing asked. */
  known: (coinType: string) => SellPlan | undefined;
}>;

/**
 * What one coin brings now, in the payout coin. `none`: nothing buys it, or (`small`) it pays less than the smallest
 * amount there is. `unread`: its price could not be read;
 * `serverMay`: the browser has no route for it, and our server may. `share`: the part of its worth the sale pays
 * (0.98), null when either has no dollars. `impactBps`: how much the trader loses, to the price or to fees and burns.
 * `routeBps`: the part of it that is the price impact of the route or curve, known without any dollars.
 * `dustUsd`: it was dust when it was priced, and this was its worth.
 */
export type SellAllEstimate =
  | Readonly<{ status: "priced"; out: bigint; minOut: bigint; impactBps: number | null; share: number | null; routeBps?: number | null; dustUsd?: number; launchId?: string }>
  | Readonly<{ status: "none"; small?: true }>
  | Readonly<{ status: "unread"; serverMay?: true }>;

/** How far below its worth a coin sells. */
export const lossBps = (share: number | null) => share === null ? null : Math.max(0, Math.round((1 - share) * 10_000));

/** A sale signs what its quote pays. Past this the dollars have moved under it: a tenth is all a coin may lose and stay ticked. */
const QUOTE_DRIFT = 0.03;
/** Whether what the quote pays is worth less of the coin than when it was asked for, as when SUI alone has fallen since: by much, or past what a ticked coin may lose. */
export function quoteDrifted({ usd }: SellAllCoin, estimate: SellAllEstimate | undefined, payout: QuickPay, payoutUsd: number | null): boolean {
  if (estimate?.status !== "priced" || estimate.share === null || !usd || usd < DUST_USD) return false;
  const paid = payoutDollars(estimate.out, payout, payoutUsd);
  if (paid === null) return false;
  const share = paid / usd;
  const past = (part: number) => lossBps(part)! > SELL_ALL_MAX_IMPACT_BPS;
  return share < estimate.share * (1 - QUOTE_DRIFT) || (past(share) && !past(estimate.share));
}

export type SellAllRow = Readonly<{
  coin: SellAllCoin;
  /** Null: it cannot be sold, so there is nothing to tick. */
  picked: boolean | null;
  /** Undefined while it is read. */
  estimate: SellAllEstimate | undefined;
  /** Why it stays, in a word or three. */
  note?: string;
  /** Nobody can say what the sale loses, so only the trader ticks it. */
  unknown?: true;
  /** Its page, where its own form asks before a second sale: one press for many coins can't. */
  href?: string;
}>;

/** Kinds of catalog coins an exit from memes sells. A coin outside the catalog is one too. */
const SOLD_CATEGORIES: ReadonlySet<string> = new Set(["Sui ecosystem", "Community", "Legacy"]);
const KEPT_WORDS: Readonly<Record<string, string>> = { "Liquid staking": "Still staked", Stablecoin: "Already dollars" };
/** Above this a sale is the trader's own choice, coin by coin. The same 10% shows red on every swap. */
export const SELL_ALL_MAX_IMPACT_BPS = 1_000;
/**
 * Under it a coin is only in the way, and Sell all is there to clear it (Jose, 2026-12-25): it sells at any loss.
 * Its price is asked once the list opens, never for the button.
 */
export const DUST_USD = 0.1;
/** The part of the button's figure that dust may be worth and still go unsaid. */
const DUST_UNSAID = 0.05;

export const REASON_WORDS: Readonly<Record<KeptReason, string>> = {
  no_market: "No market",
  price_moved: "Price moved",
  insufficient_balance: "Balance changed",
  cannot_trade: "Can’t be sold",
  try_again: "Try again",
  open_sale: "Sale still open",
};
/** Nothing on this page can change these. */
const FINAL_REASONS: ReadonlySet<KeptReason> = new Set(["no_market", "cannot_trade"]);

const CASH: ReadonlySet<string | null> = new Set([coinKey(SUI_COIN_TYPE), coinKey(USDC_COIN_TYPE)]);

/** The wallet's coins without its SUI and USDC, less the sales on their way (`left`, in atoms). */
export function sellAllCoins(coins: readonly PortfolioCoin[], left: (coin: PortfolioCoin) => string): readonly SellAllCoin[] {
  return coins.flatMap((coin) => {
    const atoms = left(coin);
    if (atoms === "0" || typeof coin.decimals !== "number" || CASH.has(coinKey(coin.coin_type))) return [];
    const usd = heldUsd(coin);
    return [{
      coinType: coin.coin_type,
      symbol: coin.symbol,
      name: coin.name ?? coin.symbol,
      ...coinMarks(coin.coin_type, coin.verified_team),
      icon: coin.icon_url ?? null,
      presaleId: coin.presale_id ?? null,
      decimals: coin.decimals,
      atoms,
      balance: coin.balance,
      usd: usd === null || atoms === coin.balance ? usd : usd * (Number(atoms) / Number(coin.balance)),
    }];
  });
}

/** Why a coin stays unless the trader ticks it: what kind of coin it is. */
function keptKind(coinType: string): string | null {
  const category = coreCoin(coinType)?.category;
  if (!category || SOLD_CATEGORIES.has(category)) return null;
  return KEPT_WORDS[category] ?? category;
}

export const isDust = ({ usd }: SellAllCoin) => usd !== null && usd < DUST_USD;

/** Whether a coin is ticked before its price is in, by what it is. With none there is no button. */
export const tickedFirst = (coin: SellAllCoin) => keptKind(coin.coinType) === null;

/** What decides a coin's tick, beside the coin. */
type SellAllTick = Readonly<{
  estimate: SellAllEstimate | undefined;
  /** What the trader set. */
  pick?: boolean;
  /** Why the last sale kept it. */
  refused?: KeptReason;
  /** It was put in the list of coins to sell when the prices came. */
  sold?: true;
}>;

const noBuyerWords = (coin: SellAllCoin, { small }: Extract<SellAllEstimate, { status: "none" }>) => small && isDust(coin) ? "Too small" : REASON_WORDS.no_market;

/** Whether the trader must choose this sale. A few cents of dust are worth no such question. */
function losesTooMuch(coin: SellAllCoin, estimate: Extract<SellAllEstimate, { status: "priced" }> | undefined): boolean {
  if (!estimate || isDust(coin)) return false;
  const { impactBps, share, dustUsd } = estimate;
  // Dust is priced once, so a coin that is worth more by now is measured against that.
  const now = dustUsd && share !== null && coin.usd ? lossBps(share * dustUsd / coin.usd) : null;
  return Math.max(impactBps ?? 0, now ?? 0) > SELL_ALL_MAX_IMPACT_BPS;
}

function whyKept({ coinType }: SellAllCoin, refused: KeptReason | undefined, kind: string | null): Pick<SellAllRow, "note" | "href"> {
  if (refused) return { note: REASON_WORDS[refused], ...(refused === "open_sale" ? { href: coinPagePath(coinType) } : {}) };
  return kind ? { note: kind } : {};
}

export function sellAllRow(coin: SellAllCoin, { estimate, pick, refused, sold }: SellAllTick): SellAllRow {
  const stays = (note: string): SellAllRow => ({ coin, picked: null, estimate, note });
  if (refused && FINAL_REASONS.has(refused)) return stays(REASON_WORDS[refused]);
  if (estimate?.status === "none") return stays(noBuyerWords(coin, estimate));
  if (estimate?.status === "unread") return stays("No price");
  const kind = keptKind(coin.coinType);
  // The coin or the payout coin has no dollars, so its sale was never held against its worth. Dust sells at any loss.
  const unknown = coin.usd === null || (estimate?.share === null && !isDust(coin));
  const risky = unknown || losesTooMuch(coin, estimate);
  const picked = pick ?? ((sold ?? kind === null) && !risky && !refused);
  const why = picked ? {} : whyKept(coin, refused, kind ?? (unknown ? "Value unknown" : null));
  return { coin, picked, estimate, ...why, ...(unknown && kind === null && !refused ? { unknown } : {}) };
}

/** The coins to sell and the ones that stay, by coin type. */
export type SellAllGroups = Readonly<{ sold: readonly string[]; kept: readonly string[] }>;

/** The two lists, biggest first as the coins came. A coin nothing can sell goes last. */
export function sellAllGroups(rows: readonly SellAllRow[]): SellAllGroups {
  const types = (wanted: SellAllRow["picked"]) => rows.filter(({ picked }) => picked === wanted).map(({ coin }) => coin.coinType);
  return { sold: types(true), kept: [...types(false), ...types(null)] };
}

/** The rows in the places `order` gave them, however prices and ticks move. A coin that came later goes under its list. */
export function sellAllPlaces(rows: readonly SellAllRow[], order: SellAllGroups | null): Readonly<Record<keyof SellAllGroups, readonly SellAllRow[]>> {
  const byType = new Map(rows.map((row) => [row.coin.coinType, row]));
  const placed = new Set([...order?.sold ?? [], ...order?.kept ?? []]);
  const late = sellAllGroups(rows.filter(({ coin }) => !placed.has(coin.coinType)));
  const list = (group: keyof SellAllGroups) => [...order?.[group] ?? [], ...late[group]].flatMap((type) => byType.get(type) ?? []);
  return { sold: list("sold"), kept: list("kept") };
}

export type SellAllPick = Readonly<{ coin: SellAllCoin; estimate: Extract<SellAllEstimate, { status: "priced" }> }>;

/** What a press sells now: the ticked coins whose price is in. */
export function sellAllPicks(rows: readonly SellAllRow[]): readonly SellAllPick[] {
  return rows.flatMap(({ coin, picked, estimate }) => picked && estimate?.status === "priced" ? [{ coin, estimate }] : []);
}

const sum = (values: readonly bigint[]) => values.reduce((total, value) => total + value, 0n);
export const sellAllTotals = (picks: readonly SellAllPick[]) => ({
  out: sum(picks.map(({ estimate }) => estimate.out)),
  minOut: sum(picks.map(({ estimate }) => estimate.minOut)),
});

/** Atoms of the payout coin in dollars; null without its rate. */
export function payoutDollars(atoms: bigint, payout: QuickPay, rate: number | null): number | null {
  return rate === null ? null : Number(atoms) / 10 ** quickPayCoin(payout).decimals * rate;
}

/** What a sale pays, as the button and the list both say it, rounded down: "~$1,020", its cents under a dollar, and nothing without a figure. */
export function saleDollars(usd: number | null): string | null {
  if (usd === null || usd <= 0) return null;
  if (usd < 0.01) return "<$0.01";
  // The small part keeps a whole cent whole: 0.29 * 100 is 28.999999999999996.
  const text = usd < 1 ? balanceDollars(Math.floor(usd * 100 + 1e-6) / 100) : headerDollars(usd);
  return text === null ? null : `~${text}`;
}

/**
 * Whether a coin the list may sell has no price here. The list asks our server too for one the browser cannot price.
 */
const lacksPrice = ({ estimate }: SellAllRow): boolean => !estimate || estimate.status === "unread";

/**
 * The button's figure: what the list behind it says you get before a tick is changed. Null until every coin it ticks
 * has its price. What the coins are worth is no stand-in: a coin nobody buys still has a price. Dust is not asked for,
 * so with enough of it there is no figure. Nor is a coin whose value is unknown, which the list does not tick: one worthless
 * coin sent to a wallet would take the figure away. Without the payout coin's rate the list ticks nothing it could promise. Between two asks a coin's live price moves its part of the figure.
 */
export function sellAllFigure({ coins, estimates, payout, payoutUsd }: Readonly<{ coins: readonly SellAllCoin[]; estimates: ReadonlyMap<string, SellAllEstimate>; payout: QuickPay; payoutUsd: number | null }>): string | null {
  if (payoutUsd === null) return null;
  const ticked = coins.filter(tickedFirst);
  const rows = ticked.filter((coin) => coin.usd !== null && !isDust(coin)).map((coin) => sellAllRow(coin, { estimate: estimates.get(coin.coinType) }));
  if (rows.some(lacksPrice)) return null;
  let usd = 0;
  for (const { coin, estimate } of sellAllPicks(rows)) {
    const paid = coin.usd !== null && estimate.share !== null ? coin.usd * estimate.share : payoutDollars(estimate.out, payout, payoutUsd);
    if (paid === null) return null;
    usd += paid;
  }
  const dust = ticked.reduce((total, coin) => total + (isDust(coin) ? coin.usd ?? 0 : 0), 0);
  if (dust > usd * DUST_UNSAID) return null;
  return saleDollars(usd);
}
