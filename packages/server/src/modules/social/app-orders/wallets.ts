import { createHash } from "node:crypto";

import { z } from "zod";

import { MAIN_WALLET_PREFIX } from "@blast/core/lib/privy-adapter/wallet-role.ts";
import type { PrivyProviderGateway } from "@blast/core/lib/privy-adapter/types.ts";
import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { AppChain, AppWallets } from "@blast/core/modules/social/contracts/app-orders.ts";

/** Chains whose wallets this module makes and keeps. The Sui wallet is the website's (`modules/social/app`). */
const OWN_CHAINS = ["solana", "robinhood"] as const;
type OwnChain = (typeof OWN_CHAINS)[number];
const CHAIN_TYPE = { solana: "solana", robinhood: "ethereum" } as const satisfies Record<OwnChain, string>;

export type AppWallet = AppWallets["wallets"][number];
export type ReadyWallet = Readonly<{ chain: AppChain; walletId: string; address: string }>;
export type Person = Readonly<{ accountId: string; did: string }>;

export type AppWalletsDependencies = Readonly<{
  /** The primary: a wallet made a moment ago must be seen. */
  database: () => ReadableDatabase;
  privy: () => Pick<PrivyProviderGateway, "createEmbeddedWallet" | "getUser" | "getWallet">;
  /** Chains with nothing switched on get no wallet: people would send money to an address the app can't use yet. */
  inUse: (chain: AppChain) => boolean;
  /** Today's Sui wallet, read or made by the app's own code. */
  sui: Readonly<{ read(did: string): Promise<SuiWallet | null>; make(did: string): Promise<SuiWallet> }>;
}>;
type SuiWallet = Readonly<{ id: string; address: string; other_signers: boolean }>;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const address = z.union([z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/), z.string().regex(/^0x[0-9a-fA-F]{40}$/)]);
const madeWallet = z.object({ id, address, chain_type: z.string(), additional_signers: z.array(z.unknown()), archived_at: z.null().optional() });
/** What Privy's kit on the phone needs to sign on Privy's side: with another recovery method it would drop our signature. */
const phoneWallet = z.object({
  type: z.literal("wallet"), wallet_client_type: z.literal("privy"), connector_type: z.literal("embedded"), recovery_method: z.literal("privy-v2"),
  chain_type: z.string(), id, address,
});

const KEPT_WALLETS = 5_000;

const externalId = (did: string, chain: OwnChain) => `${MAIN_WALLET_PREFIX}${chain}_${createHash("sha256").update(did).digest("base64url")}`;

export function createAppWallets({ database, privy, sui, inUse }: AppWalletsDependencies) {
  const suiWallets = new Map<string, ReadyWallet>();

  async function kept(accountId: string): Promise<ReadyWallet[]> {
    const { rows } = await database().read<{ chain: OwnChain; wallet_id: string; address: string }>(
      "SELECT chain, wallet_id, address FROM social_app_wallets WHERE account_id = $1", [accountId]);
    return rows.map((row) => ({ chain: row.chain, walletId: row.wallet_id, address: row.address }));
  }

  /** Makes the wallet, or finds the one an earlier call made, and checks that the person owns it and nobody else can sign. */
  async function make(did: string, chain: OwnChain): Promise<ReadyWallet> {
    const name = externalId(did, chain);
    const failure = await privy().createEmbeddedWallet({ chainType: CHAIN_TYPE[chain], ownerPrivyDid: did, externalId: name })
      .then(() => null, (error: unknown) => error);
    const made = madeWallet.safeParse(await privy().getWallet(`ext_wal_${name}`).catch(() => null)).data;
    if (!made) throw failure ?? new Error("The new wallet could not be read.");
    const user = z.object({ id: z.literal(did), linked_accounts: z.array(z.unknown()) }).parse(await privy().getUser(did));
    const linked = user.linked_accounts.map((entry) => phoneWallet.safeParse(entry).data).find((entry) => entry?.id === made.id);
    if (!linked || linked.address !== made.address || linked.chain_type !== CHAIN_TYPE[chain] || made.chain_type !== CHAIN_TYPE[chain] || made.additional_signers.length > 0) {
      throw new Error("The new wallet is not the person's alone.");
    }
    return { chain, walletId: made.id, address: chain === "robinhood" ? made.address.toLowerCase() : made.address };
  }

  const shown = (wallet: ReadyWallet): AppWallet =>
    ({ chain: wallet.chain, status: "ready", wallet_id: wallet.walletId, address: wallet.address, other_signers: false });
  const without = (chain: AppChain, status: "missing" | "unavailable"): AppWallet => ({ chain, status, wallet_id: null, address: null, other_signers: null });
  const shownSui = (wallet: SuiWallet | null): AppWallet =>
    wallet ? { chain: "sui", status: "ready", wallet_id: wallet.id, address: wallet.address, other_signers: wallet.other_signers } : without("sui", "missing");

  return Object.freeze({
    async read({ accountId, did }: Person): Promise<AppWallet[]> {
      const [suiWallet, own] = await Promise.all([sui.read(did).then(shownSui, () => without("sui", "unavailable")), kept(accountId)]);
      return [suiWallet, ...OWN_CHAINS.map((chain) => {
        const wallet = own.find((candidate) => candidate.chain === chain);
        return wallet ? shown(wallet) : without(chain, "missing");
      })];
    },

    /**
     * The wallets a price or an order can use. A person's Sui wallet never changes, so each process asks for it once. One
     * that can't be read now fails the call: without it, nobody can say what the person has.
     */
    async ready({ accountId, did }: Person): Promise<ReadonlyMap<AppChain, ReadyWallet>> {
      const own = await kept(accountId);
      let suiWallet = suiWallets.get(did);
      if (!suiWallet) {
        const read = await sui.read(did);
        if (read) {
          suiWallet = { chain: "sui", walletId: read.id, address: read.address };
          if (suiWallets.size >= KEPT_WALLETS) suiWallets.delete(suiWallets.keys().next().value!);
          suiWallets.set(did, suiWallet);
        }
      }
      return new Map([...(suiWallet ? [suiWallet] : []), ...own.filter((wallet) => inUse(wallet.chain))].map((wallet) => [wallet.chain, wallet]));
    },

    /** Makes what is missing. One chain that fails leaves the others, and asking again is safe. */
    async make({ accountId, did }: Person, save: (operation: (social: ModuleTransaction<"social">) => Promise<void>) => Promise<void>): Promise<AppWallet[]> {
      const own = await kept(accountId);
      const makeOwn = async (chain: OwnChain): Promise<AppWallet> => {
        const existing = own.find((wallet) => wallet.chain === chain);
        if (existing) return shown(existing);
        const wallet = await make(did, chain);
        await save(async (social) => {
          await social.write("social_app_wallets", `INSERT INTO social_app_wallets (account_id, chain, wallet_id, address) VALUES ($1, $2, $3, $4)
            ON CONFLICT (account_id, chain) DO NOTHING`, [accountId, chain, wallet.walletId, wallet.address]);
        });
        return shown(wallet);
      };
      return Promise.all([
        sui.make(did).then(shownSui, () => without("sui", "unavailable")),
        ...OWN_CHAINS.map((chain) => (inUse(chain) ? makeOwn(chain) : Promise.resolve(without(chain, "missing"))).catch(() => without(chain, "unavailable"))),
      ]);
    },
  });
}

export type AppWalletsService = ReturnType<typeof createAppWallets>;
