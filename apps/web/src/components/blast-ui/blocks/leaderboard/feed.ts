import { firstTrades, visibleTrades } from "./trade-cache";
import {
  SMART_MONEY_PATH,
  type SmartMoneyPage,
} from "@blast/core/modules/social/contracts/smart-money.ts";
import type { Player } from "./scores";

export const interval = 15 * 60_000;
async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(path, { signal });
  if (!res.ok) throw Error("Read failed");
  return res.json();
}
export async function leaderboard(signal: AbortSignal) {
  return read<SmartMoneyPage>(SMART_MONEY_PATH + "?leaderboard=1", signal);
}
export async function details(
  p: Player,
  filter: "wins" | "losses",
  signal: AbortSignal,
  before?: string,
) {
  const args = new URLSearchParams({
    wallet: p.wallet,
    outcome: filter === "wins" ? "win" : "loss",
  });
  if (before) args.set("before", before);
  const load = (request: AbortSignal) =>
    read<SmartMoneyPage>(SMART_MONEY_PATH + "?" + args, request);
  return before
    ? visibleTrades(p, await load(signal))
    : firstTrades(p, filter, load);
}
export function warmWins(p: Player) {
  if (p.wins && !document.hidden)
    void details(p, "wins", AbortSignal.timeout(10_000)).catch(() => {});
}
export async function publicX(p: Player, signal: AbortSignal) {
  if (!p.callsign) return;
  const user = await read<{
    callsign: string;
    private: boolean;
    portfolio_public: boolean;
    verified: boolean;
    x_handle: string | null;
  }>("/api/social/profiles/" + encodeURIComponent(p.callsign), signal);
  if (
    user.callsign === p.callsign &&
    user.private === false &&
    user.portfolio_public === true &&
    user.verified &&
    user.x_handle &&
    /^[a-zA-Z0-9_]{1,15}$/.test(user.x_handle)
  )
    return user.x_handle;
}

// Match the chart's current circulating supply. Coalesce identical coins in a
// wallet and never read supply for off-screen rows.
const cache = new Map<
  string,
  { until: number; value: Promise<string | null> }
>();
export function circulation(coin: string): Promise<string | null> {
  const cached = cache.get(coin);
  if (cached && cached.until > Date.now()) return cached.value;
  if (cache.size >= 100) cache.delete(cache.keys().next().value!);
  const value = read<{ coin_type: string; supply?: { circulating: string } }>(
    "/api/social/home/market?coin=" + encodeURIComponent(coin),
    AbortSignal.timeout(10000),
  )
    .then((d) =>
      d.coin_type === coin &&
      d.supply?.circulating &&
      /^\d+$/.test(d.supply.circulating)
        ? d.supply.circulating
        : null,
    )
    .catch(() => {
      cache.delete(coin);
      return null;
    });
  cache.set(coin, { until: Date.now() + interval, value });
  return value;
}
