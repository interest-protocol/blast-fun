import { TEST_SUI_COIN_TYPES } from "@blast/core/web/contracts/create.ts";
import { coinPagePath, parseCoinPageKey } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type { UseSocialAccount } from "../use-social-account.ts";

const LIMIT = 8;
export type CoinVisit = Readonly<{ quoteType?: string | null; coinType: string | null; presaleId?: string | null; symbol: string | null; iconUrl: string | null }>;
export type RecentCoin = Readonly<{ coinType: string; presaleId: string | null; symbol: string; iconUrl: string | null }>;
export type Recents = Readonly<{ pin: string | null; coins: readonly RecentCoin[] }>;
const EMPTY: Recents = { pin: null, coins: [] };

export function historyKey(account: UseSocialAccount | null): string | null {
  const prefix = "blast.recent-coins.v1/";
  if (account?.status === "signed_out" && account.sessionStatus === "signed_out") return prefix + "guest";
  if (account?.status !== "ready" || !account.account?.account_id || (account.sessionStatus && account.sessionStatus !== "authenticated")) return null;
  return prefix + "account/" + account.account.account_id;
}

/** Never store a navigation URL, a quote or a balance. Rebuild routes from checked identities. */
export function recentCoin(value: CoinVisit): RecentCoin | null {
  if (typeof value.coinType !== "string" || typeof value.symbol !== "string") return null;
  const parsed = parseCoinPageKey(value.coinType);
  const symbol = value.symbol.trim().replace(/^\$/, "");
  const presaleId = value.presaleId ?? null;
  if (parsed?.kind !== "coin-type" || !symbol || symbol.length > 64) return null;
  const quote = typeof value.quoteType === "string" ? parseCoinPageKey(value.quoteType) : null;
  if (TEST_SUI_COIN_TYPES.includes(parsed.coinType) ||
    (quote?.kind === "coin-type" && TEST_SUI_COIN_TYPES.includes(quote.coinType))) return null;
  if (presaleId !== null && (typeof presaleId !== "string" || !SUI_OBJECT_ID_PATTERN.test(presaleId))) return null;
  const icon = value.iconUrl;
  const iconUrl = typeof icon === "string" && icon.length <= 2048 && /^(https:\/\/|\/(?![\/\\]))/.test(icon) ? icon : null;
  return { coinType: parsed.coinType, symbol, presaleId, iconUrl };
}

export function recentPath(coin: RecentCoin) {
  return coin.presaleId ? presalePath(coin.presaleId) : coinPagePath(coin.coinType);
}

/** The API serves pre-catalog tracked markets by exact type only. Keep
 * ordinary sales and launches together, irrespective of visit order. */
export function recentMarketBatches(coins: readonly RecentCoin[], current: string): string[][] {
  const ordinary = new Set<string>();
  const exact = new Set<string>();
  for (const coin of coins) {
    if (coin.coinType === current) continue;
    if (coin.presaleId) {
      ordinary.add(coin.presaleId);
      continue;
    }
    if (!COIN_TYPE.test(coin.coinType)) continue;
    const pool = indexedPoolCoin(coin.coinType);
    if (pool && "trackingStartedAtMs" in pool) exact.add(coin.coinType);
    else ordinary.add(coin.coinType);
  }
  return [...(ordinary.size ? [[...ordinary].sort()] : []), ...[...exact].map(id => [id])];
}

function ordered(coins: readonly RecentCoin[], pin: string | null): Recents {
  const pinned = pin && coins.find(coin => coin.coinType === pin);
  const rest = coins.filter(coin => coin.coinType !== pin).slice(0, LIMIT);
  return pinned ? { pin, coins: [pinned, ...rest] } : { pin: null, coins: rest };
}

export function parseRecents(raw: string | null): Recents {
  if (!raw || raw.length > 32_768) return EMPTY;
  try {
    const saved = JSON.parse(raw) as Recents;
    if (!Array.isArray(saved.coins) || saved.coins.length > LIMIT + 1) return EMPTY;
    const coins = saved.coins.map(recentCoin).filter((coin): coin is RecentCoin => coin !== null);
    if (new Set(coins.map(coin => coin.coinType)).size !== coins.length) return EMPTY;
    return ordered(coins, saved.pin);
  } catch {
    return EMPTY;
  }
}

type Action = { kind: "exclude"; ids: ReadonlySet<string> } | { kind: "visit" | "pin"; coin: RecentCoin } | { kind: "remove"; type: string };

export function updateRecents(state: Recents, action: Action): Recents {
  if (action.kind === "exclude") {
    return ordered(state.coins.filter(coin => !action.ids.has(coin.presaleId ?? coin.coinType)), state.pin);
  }
  const type = action.kind === "remove" ? action.type : action.coin.coinType;
  const rest = state.coins.filter(coin => coin.coinType !== type);
  if (action.kind === "remove") return ordered(rest, state.pin);
  if (action.kind === "visit") return ordered([action.coin, ...rest], state.pin);
  return ordered([action.coin, ...rest], type === state.pin ? null : type);
}
