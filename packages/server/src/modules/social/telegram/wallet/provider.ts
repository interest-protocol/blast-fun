import { createHash } from "node:crypto";
import { z } from "zod";

import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { AI_WALLET_PREFIX, isAiWalletId } from "@blast/core/lib/privy-adapter/wallet-role.ts";
import { linkedWallet, publicKey } from "./identity.ts";

type Config = Readonly<{
  appId: string;
  appSecret: string;
  maxConcurrency?: number;
  transport?: typeof fetch;
}>;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const suiAccount = linkedWallet.pick({
  type: true,
  chain_type: true,
  address: true,
});
const walletSchema = z.object({
  id,
  address: linkedWallet.shape.address,
  chain_type: z.literal("sui"),
  public_key: z.string().max(68),
  external_id: id,
  owner_id: id,
  imported_at: z.null(),
  archived_at: z.null(),
  parent_wallet_id: id.nullish(),
  additional_signers: z.array(z.unknown()).length(0),
  policy_ids: z.array(z.unknown()).length(0),
});

function invalid(): never {
  throw new PrivyAdapterError("PROVIDER_RESPONSE_INVALID");
}

/** Write-once, unique per Privy app. Relinking Telegram cannot change the wallet. */
export function externalId(accountId: string) {
  return AI_WALLET_PREFIX + createHash("sha256").update(accountId).digest("base64url");
}

export function createProvider({
  appId,
  appSecret,
  transport = fetch,
  maxConcurrency = 8,
}: Config) {
  const limiter = createSemaphore(maxConcurrency);
  const authorization = "Basic " + Buffer.from(appId + ":" + appSecret).toString("base64");

  async function request(path: string, create?: { did: string; externalId: string }) {
    const release = await limiter.acquire(1_000);
    const signal = AbortSignal.timeout(4_000);
    try {
      const headers = new Headers({ authorization, "privy-app-id": appId });
      if (create) {
        headers.set("content-type", "application/json");
        headers.set("privy-idempotency-key", create.externalId);
      }
      const response = await transport("https://api.privy.io/v1/" + path, {
        method: create ? "POST" : "GET",
        signal,
        headers,
        redirect: "error",
        cache: "no-store",
        body: create
          ? JSON.stringify({
              chain_type: "sui",
              owner: { user_id: create.did },
              external_id: create.externalId,
              display_name: "Blast AI",
            })
          : undefined,
      });
      if (!response.ok || response.redirected) {
        await response.body?.cancel().catch(() => undefined);
        if (
          !create &&
          !response.redirected &&
          response.status === 404 &&
          path.startsWith("wallets/ext_wal_")
        ) {
          return null;
        }
        throw new PrivyAdapterError("PROVIDER_UNAVAILABLE");
      }
      const text = await readBoundedText(response, 256 * 1024, {
        signal,
        fatal: true,
      });
      const value: unknown = text ? JSON.parse(text) : null;
      return value ?? invalid();
    } catch {
      throw new PrivyAdapterError(signal.aborted ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE");
    } finally {
      release();
    }
  }

  async function linked(did: string, main: string) {
    const user = z
      .object({ id: z.literal(did), linked_accounts: z.array(z.unknown()) })
      .safeParse(await request("users/" + encodeURIComponent(did))).data;
    if (!user) {
      return invalid();
    }
    const addresses = user.linked_accounts.flatMap((entry) => {
      const account = suiAccount.safeParse(entry).data;
      return account ? [account.address] : [];
    });
    const wallets = user.linked_accounts.flatMap((entry) => {
      const wallet = linkedWallet.safeParse(entry).data;
      return wallet ? [wallet] : [];
    });
    const primary = wallets.find((item) => item.address === main);
    if (
      !primary || isAiWalletId(primary.external_id) ||
      new Set(wallets.map((w) => w.id)).size !== wallets.length ||
      new Set(addresses).size !== addresses.length
    ) {
      return invalid();
    }
    return { wallets, addresses, primary };
  }

  async function verify(value: unknown, externalId: string, did: string, main: string) {
    const wallet = walletSchema.safeParse(value).data;
    if (
      !wallet ||
      wallet.external_id !== externalId ||
      wallet.address === main ||
      publicKey(wallet.public_key).toSuiAddress() !== wallet.address
    ) {
      return invalid();
    }

    // owner_id names a quorum, not a user. Reject any other key or nested authority.
    const [{ wallets, primary }, quorum] = await Promise.all([
      linked(did, main),
      request("key_quorums/" + wallet.owner_id),
    ]);
    const soleOwner = z.object({
      id: z.literal(wallet.owner_id),
      authorization_threshold: z.literal(1),
      user_ids: z.tuple([z.literal(did)]),
      authorization_keys: z.array(z.unknown()).length(0),
      key_quorum_ids: z.array(z.unknown()).length(0).optional(),
    });
    // Privy can derive a second Sui address from the user's embedded primary.
    // Never infer that relationship from wallet order or a shared owner alone.
    if (
      wallet.parent_wallet_id != null &&
      (wallet.parent_wallet_id !== primary.id || primary.delegated !== false)
    ) {
      return invalid();
    }
    if (
      !soleOwner.safeParse(quorum).success ||
      !wallets.some(
        (entry) =>
          entry.id === wallet.id && entry.address === wallet.address && entry.delegated === false &&
          (entry.external_id == null || entry.external_id === externalId),
      )
    ) {
      return invalid();
    }
    return { address: wallet.address, walletId: wallet.id };
  }

  async function resolveIdentity(externalId: string, did: string, main: string) {
    const value = await request("wallets/ext_wal_" + externalId + "?include_archived=true");
    return value === null ? null : verify(value, externalId, did, main);
  }

  return {
    linked,
    resolveIdentity,
    async create(externalId: string, did: string, main: string) {
      const value = await request("wallets", { did, externalId });
      return (await verify(value, externalId, did, main)).address;
    },
  };
}
