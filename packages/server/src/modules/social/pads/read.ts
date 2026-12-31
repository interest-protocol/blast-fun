import {
  PAD_WALLET_TRADES_PATH,
  PAD_WALLETS_MAX,
  padAmongRead,
  padCoinsPath,
  padCoinsSchema,
  padTradesSchema,
  type PadCoin,
  type PadTrade,
  type PadWalletTrades,
} from "@blast/core/modules/launchpad-contract/pads.ts";
import { padTradersSchema } from "@blast/core/modules/launchpad-contract/pad-people.ts";
import { MARKET_BODY_LIMIT_BYTES, type MarketUpstream } from "@blast/server/modules/launchpad-market/routes.ts";
import { createReadCache } from "@blast/server/modules/social/read-cache.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

const TIMEOUT_MS = 2_500;

/** Other launchpads' coins, read from blast-infra by this server for what the app shows of people. */
/** What one wallet paid for a Blast coin and made of it, sold and still held together, while it held `balance`: all of it at `checkpoint`. Null: not known. */
export type PadProfit = Readonly<{ checkpoint: number | null; traded: boolean; balance: string; boughtUsd: string | null; profitUsd: string | null }>;

export type PadReader = Readonly<{
  /** The coin of that type on another launchpad, or null when none has it. Blast's own coins are not looked up here: our database says which of them are shown. */
  coin: (coinType: string) => Promise<PadCoin | null>;
  /** The newest `limit` buys of each coin (1 to 10 of them) by every `PAD_WALLETS_MAX` of `wallets`. All of them or none, within one deadline. */
  buys: (launchIds: readonly string[], wallets: readonly string[], limit: number) => Promise<readonly PadTrade[]>;
  /** Each of `wallets` by address, also one that never traded the Blast coin. Null when the coin was not launched on Blast, or an answer is only part of one. */
  profits: (coin: Readonly<{ coin_type: string; presale_id: string | null }>, wallets: readonly string[]) => Promise<ReadonlyMap<string, PadProfit> | null>;
}>;

/** The most traders one answer holds, so the most wallets one read asks about. */
const PROFITS_MAX = 100;

const batchesOf = (wallets: readonly string[], size: number) =>
  Array.from({ length: Math.ceil(wallets.length / size) }, (_, n) => wallets.slice(n * size, (n + 1) * size));

/** Ours: how long a coin's launch, or that it has none on Blast, is remembered. */
const LAUNCH_TTL_MS = 10 * 60_000;

export function createPadReader(upstream: () => MarketUpstream): PadReader {
  const launches = createReadCache<string | null>(LAUNCH_TTL_MS, 1_024);
  async function read(path: string, init: RequestInit = {}): Promise<unknown> {
    const { origin, fetch } = upstream();
    const response = await fetch(new URL(path, origin), { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
    const text = await readBoundedText(response, MARKET_BODY_LIMIT_BYTES);
    if (response.status !== 200 || text === null) throw new Error(`The pads' read answered ${response.status}.`);
    return JSON.parse(text);
  }

  /** A presale's coin is launched under the presale's id; a curve's coin is looked up, and never changes its launch. */
  async function blastLaunch({ coin_type, presale_id }: Readonly<{ coin_type: string; presale_id: string | null }>): Promise<string | null> {
    if (presale_id !== null) return presale_id;
    return launches.read(coin_type, async () => {
      const page = await read(padCoinsPath(new Map([["pad", "blast"], ["coin_type", coin_type], ["limit", "1"]])));
      return padCoinsSchema.parse(page).coins.find((coin) => coin.coin_type === coin_type)?.launch_id ?? null;
    });
  }

  return {
    async coin(coinType) {
      const page = await read(padCoinsPath(new Map([["coin_type", coinType], ["limit", "1"]])));
      return padCoinsSchema.parse(page).coins.find((coin) => coin.coin_type === coinType && coin.pad !== "blast") ?? null;
    },
    async buys(launchIds, wallets, limit) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const pages = await Promise.all(batchesOf(wallets, PAD_WALLETS_MAX).map(async (batch) => {
        const body: PadWalletTrades = { wallets: batch, launch_ids: launchIds, side: "buy", limit };
        const page = await read(PAD_WALLET_TRADES_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
        return padTradesSchema.parse(page).trades;
      }));
      return pages.flat();
    },
    async profits(coin, wallets) {
      if (wallets.length === 0) return new Map();
      const launchId = await blastLaunch(coin);
      if (launchId === null) return null;
      const batches = batchesOf(wallets, PROFITS_MAX);
      const pages = await Promise.all(batches.map(async (batch) => {
        const { path, body } = padAmongRead("traders", launchId, batch, new Map([["period", "all"], ["limit", String(PROFITS_MAX)]]));
        return padTradersSchema.parse(await read(path, { method: "POST", headers: { "content-type": "application/json" }, body }));
      }));
      if (pages.some((page) => page.next_offset !== null)) return null;
      return new Map(pages.flatMap(({ wallets_checkpoint: checkpoint, traders }, n) => batches[n]!.map((wallet) => {
        const row = traders.find(({ address }) => address === wallet);
        const known = row?.history_known ? row : null;
        return [wallet, { checkpoint, traded: row !== undefined, balance: row?.balance ?? "0", boughtUsd: known?.bought_usd ?? null, profitUsd: known?.profit_usd ?? null }] as const;
      })));
    },
  };
}
