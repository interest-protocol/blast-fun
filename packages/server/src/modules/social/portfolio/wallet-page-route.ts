import { timed } from "@blast/core/lib/metrics.ts";
import { isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { routeParams } from "@blast/core/modules/backend-api/route-path.ts";
import { SOCIAL_WALLET_PAGE_PATH } from "@blast/core/modules/backend-api/private/social-home-contracts.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { SOCIAL_WALLET_PAGE_ROUTE, type SocialWalletPage } from "@blast/core/modules/social/contracts/wallet-page.ts";
import { namedWalletsOfSql } from "@blast/core/modules/social/read-model/naming.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";
import { readPnlLedger } from "./pnl-ledger.ts";
import { lifetimePnl, pnlAssetIds, readPnlAssets } from "./pnl.ts";
import { readChainHoldings } from "./wallet-holdings.ts";

export type SocialWalletPageRouteDependencies = Readonly<{
  kit: SocialRouteKit;
  /** The primary: who owns an address is decided where a revoked link or a new privacy setting is current. */
  identity: () => ReadableDatabase;
  /** The replica: chain figures only. */
  chain: () => ReadableDatabase;
  now?: () => number;
}>;

type OwnerRow = { linked: boolean; callsign: string | null };

/**
 * $1 the address. `linked`: any account claims it, through any source the naming rule reads (the sales
 * list's per-wallet rule, `home/smart-money.ts`), so an address two accounts claim is linked too.
 * `callsign`: the account the naming rule gives it now, when that account is public and sharing.
 */
const OWNER_SQL = `SELECT
    EXISTS (SELECT 1 FROM social_account_wallets w WHERE w.address = $1)
      OR EXISTS (SELECT 1 FROM mission_control_account_wallets w WHERE w.sui_address = $1)
      OR EXISTS (SELECT 1 FROM presale_embedded_wallets w WHERE w.address = $1) AS linked,
    (SELECT i.callsign FROM (${namedWalletsOfSql("ARRAY[$1::text]")}) n
      JOIN social_account_identities i ON i.account_id = n.account_id
      WHERE n.address = $1 AND n.named_from_ms <= extract(epoch FROM now()) * 1000 AND i.callsign IS NOT NULL
      LIMIT 1) AS callsign`;

export async function readWalletOwner(db: ReadableDatabase, address: string): Promise<OwnerRow> {
  return (await db.read<OwnerRow>(OWNER_SQL, [address])).rows[0] ?? { linked: false, callsign: null };
}

/** One unlinked wallet's lifetime PnL of Blast coins: the profile's accounting over the indexer's holder balances. */
export async function readWalletPnl(db: ReadableDatabase, address: string, nowMs: number) {
  const wallet = await readChainHoldings(db, [address]);
  const ledger = await readPnlLedger(db, [address], wallet);
  return lifetimePnl(ledger, wallet, await readPnlAssets(db, pnlAssetIds(ledger)), nowMs);
}

export function walletAddressParameter(request: Request): string {
  const value = routeParams(SOCIAL_WALLET_PAGE_PATH, new URL(request.url).pathname)?.address;
  if (!isSuiAddress(value)) throw new SocialRouteError("invalid_parameter", { extra: { parameter: "address" } });
  return value;
}

/** `GET /api/social/wallets/{address}` (contract in `contracts/wallet-page.ts`). */
export function createSocialWalletPageRoute({ kit, identity, chain, now = Date.now }: SocialWalletPageRouteDependencies) {
  return Object.freeze({
    GET: kit.route(
      { name: SOCIAL_WALLET_PAGE_ROUTE, auth: "none", bucket: "social_read_portfolio", cache: "public-fresh" },
      async (context) => {
        const address = walletAddressParameter(context.request);
        // A refusal is the intended answer, so it is thrown outside the timing and never counts as an error.
        const body = await timed("social.wallet_page", async (): Promise<SocialWalletPage | null> => {
          const owner = await readWalletOwner(identity(), address);
          if (owner.callsign !== null) return { address, callsign: owner.callsign, pnl: null };
          if (owner.linked) return null;
          return { address, callsign: null, pnl: await readWalletPnl(chain(), address, now()) };
        }, {}, { sampleRate: 0.1 });
        if (body === null) throw new SocialRouteError("portfolio_private");
        return context.json(body);
      },
    ),
  });
}
