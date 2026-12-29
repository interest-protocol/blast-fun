import { HOLDER_HISTORY_WAIT_MS } from "@blast/core/modules/backend-api/holder-history.ts";
import {
  PAD_WALLET_TRADES_PATH,
  PAD_WALLETS_MAX,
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

async function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("The pads' read took too long.")), TIMEOUT_MS); });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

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
      // Whoever asks for the same coin meanwhile shares this read and may wait longer, so only our own wait is short.
      const page = await inTime(read(padCoinsPath(new Map([["coin_type", coinType], ["limit", "1"]])), { signal: AbortSignal.timeout(HOLDER_HISTORY_WAIT_MS.server) }));
      return padCoinsSchema.parse(page).coins.find((coin) => coin.coin_type === coinType && coin.pad !== "blast") ?? null;
    },
    async buys(launchIds, wallets, limit) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const batches = Array.from({ length: Math.ceil(wallets.length / PAD_WALLETS_MAX) }, (_, n) => wallets.slice(n * PAD_WALLETS_MAX, (n + 1) * PAD_WALLETS_MAX));
      const pages = await Promise.all(batches.map(async (batch) => {
        const body: PadWalletTrades = { wallets: batch, launch_ids: launchIds, side: "buy", limit };
        const page = await read(PAD_WALLET_TRADES_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
        return padTradesSchema.parse(page).trades;
      }));
      return pages.flat();
    },
  };
}
