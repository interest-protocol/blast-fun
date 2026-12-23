import { walletSnapshotReader } from "./wallet-snapshot.ts";
import { publicWalletBook } from "./public-wallet-book.ts";
import { walletResearch } from "./wallet-research.ts";
import { recordMetric, timed } from "@blast/core/lib/metrics.ts";
import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import { SOCIAL_WALLET_PAGE_PATH } from "@blast/core/modules/backend-api/private/social-home-contracts.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SOCIAL_WALLET_PAGE_ROUTE, type SocialWalletPage } from "@blast/core/modules/social/contracts/wallet-page.ts";
import { sharedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { ledgerByCoinType, readPnlLedger } from "./pnl-ledger.ts";
import { lifetimePnl, pnlAssetIds, readPnlAssets } from "./pnl.ts";
import { costBasisFiguresOf, type CostBasisLedger } from "./cost-basis.ts";
import { readChainHoldings, readFullnodeHoldings, walletHoldingExactValue, walletHoldingValue } from "./wallet-holdings.ts";
import { readOwnerBalances, type CoinsFullnode } from "@blast/server/modules/social/coins/wallet.ts";
import { PORTFOLIO_RECEIVED_PARAM, type PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";

export type SocialWalletPageRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The primary: who owns an address is decided where a revoked link or a new privacy setting is current. */
  identity: () => ReadableDatabase;
  /** The replica: chain figures only. */
  chain: () => ReadableDatabase;
  /** The mainnet fullnode: what the address holds now. */
  fullnode: () => CoinsFullnode;
  now?: () => number;
}>;

/**
 * $1 the address: the callsign the feed's naming rule gives it now (a public, sharing account),
 * if that account also shows its portfolio; else null. A page that sets holdings beside a name only
 * names an account that shows its holdings. Nothing here says whether any other account holds it.
 */
const OWNER_SQL = `SELECT s.callsign FROM (${sharedWalletsOfSql("ARRAY[$1::text]")}) s LIMIT 1`;

export async function readWalletCallsign(db: ReadableDatabase, address: string): Promise<string | null> {
  return (await db.read<{ callsign: string }>(OWNER_SQL, [address])).rows[0]?.callsign ?? null;
}

/** One unlinked wallet's lifetime PnL of Blast coins: the profile's accounting over the indexer's holder balances. */
export async function readWalletPnl(db: ReadableDatabase, address: string, nowMs: number) {
  const wallet = await readChainHoldings(db, [address]);
  const ledger = await readPnlLedger(db, [address], wallet);
  return lifetimePnl(ledger, wallet, await readPnlAssets(db, pnlAssetIds(ledger)), nowMs);
}

/** Short enough that a slow node holds the page's headline back by at most this long. */
const FULLNODE_DEADLINE_MS = 2_000;

/**
 * What the address holds now, from the fullnode, valued as the portfolio values a holding. With the
 * settled `ledger` a row also has its cost and the part somebody sent, as a portfolio coin does: only
 * while the ledger explains the balance, so a buy it has not reached yet is an unknown cost and never
 * a gift. Null when the fullnode fails or is late: the rest of the page still answers.
 */
export async function readWalletCoins(db: ReadableDatabase, fullnode: CoinsFullnode, address: string, nowMs: number,
  ledger: Promise<CostBasisLedger | null> | null = null): Promise<PortfolioCoin[] | null> {
  try {
    const holdings = await readFullnodeHoldings(db, address, await readOwnerBalances(fullnode, address, FULLNODE_DEADLINE_MS));
    const measured = holdings.flatMap(coin => coin.decimals === null ? [] : [{ ...coin, decimals: coin.decimals, price: coin.priceUnavailable ? null : coin.price }]);
    const costOf = costBasisFiguresOf(await ledger, measured, nowMs, { includeExactBasis: true, includeReceived: true });
    return holdings.map((coin) => ({
      coin_type: coin.coin_type, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, icon_url: coin.icon_url,
      presale_id: coin.presale_id, ...(coin.verified_team ? { verified_team: true } : {}), balance: coin.balance,
      value_usd: walletHoldingValue(coin, nowMs), value_usd_exact: walletHoldingExactValue(coin, nowMs), ...costOf(coin.coin_type),
    })).sort((a, b) => Number(b.value_usd ?? -1) - Number(a.value_usd ?? -1) || a.coin_type.localeCompare(b.coin_type));
  } catch {
    recordMetric("social.wallet_page_coins", { outcome: "unavailable" });
    return null;
  }
}

/** The public book as a holding is measured against it; null while the index does not cover the wallet. */
function settledLedger({ ledger, assets, lifetime }: Awaited<ReturnType<typeof publicWalletBook>>): CostBasisLedger | null {
  return lifetime.wallet_sync.status === "ready" ? ledgerByCoinType(ledger, assets) : null;
}

export function walletAddressParameter(request: Request): string {
  const value = routeParams(SOCIAL_WALLET_PAGE_PATH, new URL(request.url).pathname)?.address;
  if (!isSuiAddress(value)) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "address" } });
  return value;
}

/** `GET /api/social/wallets/{address}` (contract in `contracts/wallet-page.ts`). */
export function createSocialWalletPageRoute({ kit, identity, chain, fullnode, now = Date.now }: SocialWalletPageRouteDependencies) {
  const research = walletResearch(chain, now);
  const snapshot = walletSnapshotReader(chain, now);
  const recent = walletSnapshotReader(chain, now, true);
  return Object.freeze({
    GET: kit.route(
      { name: SOCIAL_WALLET_PAGE_ROUTE, auth: "none", bucket: "social_read_portfolio", cache: "public-fresh" },
      async (context) => {
        const address = walletAddressParameter(context.request);
        const params = new URL(context.request.url).searchParams;
        const withCost = params.get(PORTFOLIO_RECEIVED_PARAM) === "1";
        const publicPage = params.get("research") === "page" && params.size === (withCost ? 2 : 1);
        if (params.has("research") && !publicPage) {
          if (!context.trading) throw new SocialRouteError("not_found");
          const view = params.get("research");
          if (params.size === 1 && (view === "snapshot" || view === "recent")) {
            const response = context.json(await (view === "recent" ? recent : snapshot)(address));
            // The snapshot already has its own age. Do not extend it at a proxy.
            response.headers.set("Cache-Control", "no-store");
            return response;
          }
          return context.json(await research(address, params));
        }
        const body = await timed("social.wallet_page", async (): Promise<SocialWalletPage> => {
          const nowMs = now();
          const book = publicPage ? publicWalletBook(chain(), address, nowMs) : null;
          const [callsign, pnl, coins] = await Promise.all([
            readWalletCallsign(identity(), address),
            book ? book.then(({ lifetime }) => lifetime) : readWalletPnl(chain(), address, nowMs),
            readWalletCoins(chain(), fullnode(), address, nowMs, book && withCost ? book.then(settledLedger) : null),
          ]);
          return { address, callsign, pnl, coins };
        }, {}, { sampleRate: 0.1 });
        const response = context.json(body);
        // Unknown holdings are not cached, so Try again asks the fullnode again.
        if (body.coins === null) response.headers.set("Cache-Control", "no-store");
        return response;
      },
    ),
  });
}
