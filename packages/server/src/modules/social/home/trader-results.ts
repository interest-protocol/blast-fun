import { coinTypeSchema } from "@blast/core/modules/presale/contracts/primitives.ts";
import { isSocialCallsign } from "@blast/core/modules/social/contracts/accounts.ts";
import type { HomeTraderHolding } from "@blast/core/modules/social/contracts/home.ts";
import {
  TRADER_RESULT_COINS, type HomeTraderResults, type TraderHeldCoin, type TraderResultList, type TraderSoldCoin,
} from "@blast/core/modules/social/contracts/trader-results.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { PricedTraderAccount } from "@blast/server/modules/social/home/traders.ts";
import { sum, usd, type PnlAssetMetadata } from "@blast/server/modules/social/portfolio/pnl.ts";

/** A coin as stored: under its launch. Its name and icon are read when somebody asks. */
type Stored<Coin> = Omit<Coin, "coin_type" | "symbol" | "icon_url" | "decimals"> & { id: string };
export type StoredTraderResults = Omit<HomeTraderResults, "wins" | "losses" | "holding"> & Readonly<{
  wins: TraderResultList<Stored<TraderSoldCoin>>;
  losses: TraderResultList<Stored<TraderSoldCoin>>;
  holding: TraderResultList<Stored<TraderHeldCoin>>;
}>;

/**
 * Ours: an icon longer than an address is a whole image (up to 65 KB seen). The first coins of each list always carry
 * theirs, as on every other screen. The images of the rest fill at most this much of one answer.
 */
const ICONS_ALWAYS = 10;
const ICON_ADDRESS_CHARS = 512;
const ICON_IMAGE_CHARS = 40_000;

const utcDay = (ms: number | null | undefined) => ms == null ? null : new Date(ms).toISOString().slice(0, 10);

function listOf<Coin extends { pnl_usd: string }>(coins: readonly Coin[]): TraderResultList<Coin> {
  return { usd: sum(coins.map((coin) => coin.pnl_usd))!, total: coins.length, coins: coins.slice(0, TRADER_RESULT_COINS) };
}

/**
 * The lists behind a complete live figure, or null when they do not add up to it. `held` are the live coins the account
 * holds, the largest first.
 */
export function traderResults({ livePnl, history }: PricedTraderAccount, held: readonly HomeTraderHolding[], nowMs: number): StoredTraderResults | null {
  const assets = new Map(livePnl.assets.map((asset) => [asset.launch_id ?? asset.presale_id!, asset]));
  const sold = [...assets].flatMap(([id, { realized_usd }]) => {
    const sales = history.sold.get(id);
    const pnl = Number(realized_usd);
    if (!sales || pnl === 0) return [];
    const cost_usd = usd(sales.cost);
    return [{ id, pnl_usd: realized_usd!, cost_usd, sold_usd: sum([cost_usd, realized_usd])!, amount: sales.atoms.toString(),
      sales: sales.count, sold_on: utcDay(sales.last_ms) }];
  }).sort((a, b) => Number(b.pnl_usd) - Number(a.pnl_usd) || a.id.localeCompare(b.id));
  const holding = held.flatMap(({ launch_id, presale_id, balance, value_usd }) => {
    const id = launch_id ?? presale_id!;
    const asset = assets.get(id);
    if (!asset) return [];
    const { tracked_balance: bought, basis_usd, unrealized_usd } = asset;
    // Somebody sent all that is held: the day of an earlier buy, sold since, says nothing about it.
    const held_since = bought === "0" ? null : utcDay(history.boughtMs.get(id));
    return [{ id, pnl_usd: unrealized_usd!, balance, value_usd, bought, cost_usd: basis_usd!, held_since }];
  });
  const results = {
    pnl_usd: livePnl.totals.total_usd!,
    as_of_ms: nowMs,
    wins: listOf(sold.filter(({ pnl_usd }) => Number(pnl_usd) > 0)),
    losses: listOf(sold.filter(({ pnl_usd }) => Number(pnl_usd) < 0).reverse()),
    holding: listOf(holding),
  };
  return sum([results.wins.usd, results.losses.usd, results.holding.usd]) === results.pnl_usd ? results : null;
}

/** The launches the stored lists name. */
export function resultCoins({ wins, losses, holding }: StoredTraderResults): string[] {
  return [...new Set([wins, losses, holding].flatMap(({ coins }) => coins.map(({ id }) => id)))];
}

/** The stored lists with each coin's name and icon. A coin far down a list whose image finds no room shows its letter. */
export function namedResults({ wins, losses, holding, ...figure }: StoredTraderResults, assets: readonly PnlAssetMetadata[]): HomeTraderResults {
  const byId = new Map(assets.map((asset) => [asset.launch_id ?? asset.presale_id!, asset]));
  let room = ICON_IMAGE_CHARS;
  const iconOf = (icon: string | null, place: number) => {
    if (!icon || place < ICONS_ALWAYS || icon.length <= ICON_ADDRESS_CHARS) return icon || null;
    if (icon.length > room) return null;
    room -= icon.length;
    return icon;
  };
  const named = <Row extends { id: string }>(list: TraderResultList<Row>) => ({
    ...list,
    coins: list.coins.flatMap(({ id, ...row }, place) => {
      const asset = byId.get(id);
      return asset ? [{ ...row, coin_type: asset.coin_type, symbol: asset.symbol, icon_url: iconOf(asset.icon_url, place), decimals: asset.decimals }] : [];
    }),
  });
  return { ...figure, wins: named(wins), losses: named(losses), holding: named(holding) };
}

/** `?results=<callsign>` asks for one listed account's lists, with `coin=<type>` for one coin's sales; null is the board. */
export function parseTraderResults(params: URLSearchParams): Readonly<{ callsign: string; coin: string | null }> | null {
  const callsign = params.get("results");
  if (callsign === null) return null;
  const coin = params.get("coin");
  if (!isSocialCallsign(callsign) || params.size !== (coin === null ? 1 : 2)) {
    throw new SocialRouteError("invalid_parameter", { extra: { parameter: "results" } });
  }
  if (coin !== null && !coinTypeSchema.safeParse(coin).success) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "coin" } });
  return { callsign, coin };
}
