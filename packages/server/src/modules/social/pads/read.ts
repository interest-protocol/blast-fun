import {
  PAD_WALLET_TRADES_PATH,
  PAD_WALLETS_MAX,
  answersPadWalletTrades,
  padCoinsPath,
  padCoinsSchema,
  padTradesSchema,
  type PadCoin,
  type PadTrade,
  type PadWalletTrades,
} from "@blast/core/modules/launchpad-contract/pads.ts";
import { MARKET_BODY_LIMIT_BYTES, type MarketUpstream } from "@blast/server/modules/launchpad-market/routes.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

const TIMEOUT_MS = 2_500;
/** Batches of wallets one answer reads together, so that it never takes all the places there are for them (`pad-rankings.ts`). */
const BATCHES_AT_ONCE = 2;

/** Other launchpads' coins, read from blast-infra by this server for what the app shows of people. */
export type PadReader = Readonly<{
  /** The coin of that type on another launchpad, or null when none has it. Blast's own coins are not looked up here: our database says which of them are shown. */
  coin: (coinType: string) => Promise<PadCoin | null>;
  /** The newest `limit` buys of each coin (1 to 10 of them) by every `PAD_WALLETS_MAX` of `wallets`. All of them or none, within one deadline. */
  buys: (launchIds: readonly string[], wallets: readonly string[], limit: number) => Promise<readonly PadTrade[]>;
}>;

export function createPadReader(upstream: () => MarketUpstream): PadReader {
  async function read(path: string, init: RequestInit = {}): Promise<unknown> {
    const { origin, fetch } = upstream();
    const response = await fetch(new URL(path, origin), { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
    const text = await readBoundedText(response, MARKET_BODY_LIMIT_BYTES);
    if (response.status !== 200 || text === null) throw new Error(`The pads' read answered ${response.status}.`);
    return JSON.parse(text);
  }

  return {
    async coin(coinType) {
      const page = await read(padCoinsPath(new Map([["coin_type", coinType], ["limit", "1"]])));
      return padCoinsSchema.parse(page).coins.find((coin) => coin.coin_type === coinType && coin.pad !== "blast") ?? null;
    },
    async buys(launchIds, wallets, limit) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const batches = Array.from({ length: Math.ceil(wallets.length / PAD_WALLETS_MAX) }, (_, n) => wallets.slice(n * PAD_WALLETS_MAX, (n + 1) * PAD_WALLETS_MAX));
      const trades: PadTrade[] = [];
      const next = async () => {
        for (let batch = batches.shift(); batch; batch = batches.shift()) {
          const body: PadWalletTrades = { wallets: batch, launch_ids: launchIds, side: "buy", limit };
          const page = await read(PAD_WALLET_TRADES_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
          if (!answersPadWalletTrades(body, page)) throw new Error("The pads' read answered something else.");
          trades.push(...padTradesSchema.parse(page).trades);
        }
      };
      try {
        await Promise.all(Array.from({ length: BATCHES_AT_ONCE }, next));
      } finally {
        // One that failed is all of them: the rest is not worth reading.
        batches.length = 0;
      }
      return trades;
    },
  };
}
