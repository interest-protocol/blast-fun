import type { PNL_REPLAY_TRADES, PnlAsset, PnlReplay as ReplayRead, PnlReplayRange } from "@blast/core/web/contracts/pnl.ts";
import type { SharedPnlReplay } from "@blast/core/web/contracts/pnl-card-sharing.ts";
import type { PnlCard } from "./pnl-card.ts";
import { pnlFigure } from "./pnl-model.ts";
import { lastingMarks, tradeMarks, type PnlReplay, type ReplayPoint } from "./pnl-replay.ts";
import { percentPoints, percentText } from "./trade-result.ts";

const DAY = 86_400_000;
/** The portfolio's coin marks are bigger than a trade's letters, so fewer fit. */
const PORTFOLIO_MARKS = 14;
/** The read carries a coin's or a portfolio's latest trades, up to this many. */
const TRADES_READ = 100;

type CoinTrade = typeof PNL_REPLAY_TRADES[number];
/** What plays: a card's own figures, or the ones its shared link kept. */
type Played = Pick<PnlCard, "callsign" | "avatar" | "figures" | "returnText" | "days" | "values" | "note" | "coins"> & Readonly<{
  wallet: boolean;
  coin?: Readonly<{ symbol: string; icon: string | null; cost: number | null; closed: boolean }>;
}>;
export type ReplayScope = Readonly<({ range: PnlReplayRange } | { coin: string; trade: CoinTrade }) & { wallet?: string }>;

function coinTrade(period: PnlCard["period"]): CoinTrade {
  if (period === "Open trade") return "open";
  return period === "Last closed trade" ? "closed" : "all";
}

/** Which replay a card asks the server for: one coin's position, or the portfolio over the card's range. */
export function replayScope({ asset, days, period, wallet }: PnlCard): ReplayScope {
  const owner = wallet ? { wallet } : {};
  if (asset) return { coin: asset.coin_type, trade: coinTrade(period), ...owner };
  return { range: days === 7 ? "1w" : days === 30 ? "1m" : "all", ...owner };
}

/** That scope in a read's address, or in a shared card's. */
export function replayQuery(scope: ReplayScope): URLSearchParams {
  return new URLSearchParams({
    ...("range" in scope ? { replay: scope.range } : { replay: "coin", coin: scope.coin, trade: scope.trade }),
    ...(scope.wallet && { wallet: scope.wallet }),
  });
}

/** End the line on the exact figure, so the head lands where the card's total reads. */
function settle(line: ReplayPoint[], total: string, portfolio: boolean): ReplayPoint[] {
  const last = line.at(-1);
  if (!last) return line;
  const pnl = Number(total);
  return [...line.slice(0, -1), { ...last, pnl, value: portfolio ? pnl : last.value }];
}

function portfolioFacts(card: Played, trades: number) {
  const facts: [string, string][] = [["Realized", pnlFigure(card.figures.realized_usd).text], ["Unrealized", pnlFigure(card.figures.unrealized_usd).text]];
  if (trades) facts.push(["Trades", trades >= TRADES_READ ? TRADES_READ + "+" : String(trades)]);
  return facts;
}

/** Whether a line ends at the card's figure, but for the prices that moved since. One that ends elsewhere is another sum. */
function endsAt(line: readonly ReplayPoint[], total: number): boolean {
  const heights = [0, total, ...line.map(point => point.pnl)];
  const last = line.at(-1);
  return last !== undefined && Math.abs(last.pnl - total) <= (Math.max(...heights) - Math.min(...heights)) * .1;
}

function portfolioReplay(card: Played, read: ReplayRead, nowMs: number): PnlReplay | null {
  if (read.replay !== "portfolio") return null;
  const total = card.figures.total_usd!;
  let line: ReplayPoint[] = read.points.flatMap(p => p.value_usd === null ? [] : [{ at: p.at_ms, value: p.value_usd, pnl: p.value_usd, pct: null }]);
  // Without a line of this figure the period's daily marks play, when the record has them.
  const { values = [] } = card;
  if (line.length < 2 || !endsAt(line, Number(total))) line = values.map((pnl, i) => ({ at: nowMs - (values.length - 1 - i) * DAY, value: pnl, pnl, pct: null }));
  if (line.length < 2) return null;
  const icons = new Map(card.coins?.map(coin => [coin.coin_type, coin.icon_url]));
  return {
    kind: "portfolio", callsign: card.callsign, avatar: card.avatar, endMs: line.at(-1)!.at,
    status: (card.wallet ? "Wallet · " : "") + (card.days ? card.days + " days" : "All time"),
    line: settle(line, total, true),
    marks: lastingMarks(read.trades.map(t => ({ at: t.at_ms, side: t.side, icon: icons.get(t.coin_type ?? "") ?? null, symbol: t.symbol ?? undefined })), PORTFOLIO_MARKS),
    total, returnText: card.returnText ?? null,
    ...(card.note === undefined ? {} : { approximate: true, note: card.note }),
    facts: portfolioFacts(card, read.trades.length),
  };
}

/** Beside the coin's name. A card of one wallet says so, in words short enough for that place. */
function positionStatus(wallet: boolean, closed: boolean) {
  const state = closed ? "Closed" : "Open";
  return wallet ? "Wallet · " + state : state + " position";
}

const dollars = (usd: number) => pnlFigure(usd.toFixed(2)).text.replace(/^\+/, "");

function resultLabel(total: number): string {
  if (total === 0) return "Even";
  return total > 0 ? "With profit" : "With loss";
}

/** The market cap the buys were made at, on average: each took its dollars' share of the supply. */
function averageEntry(buys: ReplayRead["trades"], caps: ReadonlyMap<number, number>): number | null {
  let paid = 0;
  let share = 0;
  for (const { at_ms: at, usd } of buys) {
    const cap = caps.get(at);
    if (cap === undefined || usd === null) return null;
    paid += usd;
    share += usd / cap;
  }
  return share > 0 ? paid / share : null;
}

/** The coin's market cap at every moment it is known, with what the position had made by then. */
function tradePoints(read: ReplayRead, cost: number, hasReturn: boolean): ReplayPoint[] {
  const buys = read.trades.filter(t => t.side === "buy");
  return read.points.flatMap(({ at_ms: at, value_usd: value, pnl_usd: pnl = null }) => {
    if (value === null || value <= 0 || pnl === null) return [];
    const invested = buys.reduce((left, buy) => buy.at_ms > at ? left - (buy.usd ?? 0) : left, cost);
    return [{ at, value, pnl, pct: hasReturn && invested > 0 ? pnl / invested * 100 : null }];
  });
}

/** The position a card of a coin shows, among the coin's trades. */
function cardCoin(asset: PnlAsset, trade: CoinTrade): NonNullable<Played["coin"]> {
  const position = { all: asset, open: asset.open_trade, closed: asset.last_closed_trade }[trade];
  return {
    symbol: asset.symbol, icon: asset.icon_url,
    cost: position?.invested_usd === undefined ? null : Number(position.invested_usd),
    closed: trade === "closed" || (trade === "all" && asset.tracked_balance === "0"),
  };
}

function tradeReplay(card: Played, { symbol, icon, cost, closed }: NonNullable<Played["coin"]>, read: ReplayRead, nowMs: number): PnlReplay | null {
  const total = card.figures.total_usd!;
  const returnText = card.returnText ?? null;
  const known = tradePoints(read, cost ?? 0, returnText !== null);
  const last = known.at(-1);
  // Two known prices say nothing of the way between them. The head lands on the card's own figure, so the line needs the
  // price that figure stands on, and what a closed position made moves no more: only the rounding may differ.
  const drawn = last !== undefined && known.length > 2 && last.at >= read.end_ms
    && (closed ? Math.abs(last.pnl - Number(total)) < .02 : endsAt(known, Number(total)));
  if (!drawn && cost === null) return null;
  const line = drawn ? settle(known, total, false) : [];
  const caps = new Map(line.map(point => [point.at, point.value]));
  const complete = read.trades.length < TRADES_READ;
  const buys = read.trades.filter(t => t.side === "buy");
  const entry = complete && buys.length > 1 ? averageEntry(buys, caps) : null;
  // Coins that left unsold count at their cost, so the second amount is the cost and its result, never "sold for".
  const worth = Math.max(0, (cost ?? 0) + Number(total));
  return {
    kind: "trade", callsign: card.callsign, avatar: card.avatar, endMs: line.at(-1)?.at ?? nowMs,
    status: positionStatus(card.wallet, closed),
    coin: { symbol: symbol.replace(/^\$/, ""), icon },
    line, marks: tradeMarks(read.trades.map(t => ({ at: t.at_ms, side: t.side })), line, complete),
    ...(entry !== null && { entry }),
    ...(cost !== null && { amounts: [cost, worth] as const }),
    total, returnText,
    facts: cost === null ? [] : [["Invested", dollars(cost)], [resultLabel(Number(total)), dollars(worth)]],
  };
}

function play(card: Played, read: ReplayRead, nowMs: number): PnlReplay | null {
  if (card.figures.total_usd === null) return null;
  return card.coin ? tradeReplay(card, card.coin, read, nowMs) : portfolioReplay(card, read, nowMs);
}

/**
 * The replay for a PnL card. The server's replay read supplies the line and the dated trades; the card supplies the
 * exact closing figures. A coin's position plays its two amounts when too few of its prices are known.
 * Null when there is no figure, or nothing to play it with (the caller keeps the still card).
 */
export function cardReplay({ asset, wallet, ...card }: PnlCard, read: ReplayRead, nowMs: number): PnlReplay | null {
  return play({ ...card, wallet: !!wallet, ...(asset && { coin: cardCoin(asset, coinTrade(card.period)) }) }, read, nowMs);
}

/** The same replay behind a shared link, as it was when it was shared. Null keeps the picture. */
export function sharedReplay({ read, trade, coins, cost_usd: cost, closed, avatar_url: avatar, return_points: points, ...card }: SharedPnlReplay): PnlReplay | null {
  const played = { ...card, avatar, coins, returnText: points === null ? null : percentText(BigInt(points)) };
  if (!trade) return play({ ...played, ...(read.range === "1w" && { days: 7 }), ...(read.range === "1m" && { days: 30 }) }, read, read.end_ms);
  const [coin] = coins;
  return coin ? play({ ...played, coin: { symbol: coin.symbol, icon: coin.icon_url, cost: cost === null ? null : Number(cost), closed } }, read, read.end_ms) : null;
}

/**
 * What a shared link needs to play this card: which replay, and the figures of its picture. Only numbers leave the browser: the
 * server reads the trades, the names and the images itself. Null for a card that keeps its picture.
 */
export function shareQuery(card: PnlCard): URLSearchParams | null {
  const { figures, asset, note, period } = card;
  if (figures.total_usd === null || note !== undefined) return null;
  const query = replayQuery(replayScope(card));
  const coin = asset && cardCoin(asset, coinTrade(period));
  const shown = {
    total: figures.total_usd, realized: figures.realized_usd, unrealized: figures.unrealized_usd,
    cost: coin?.cost?.toFixed(2), return: percentPoints(card.returnText ?? ""), closed: coin?.closed ? 1 : null,
  };
  for (const [name, value] of Object.entries(shown)) if (value !== null && value !== undefined) query.set(name, String(value));
  return query;
}
