import { createHash } from "node:crypto";
import { fromBase58 } from "@mysten/sui/utils";
import { z } from "zod";

import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { AI_WALLET_PREFIX, isAiWalletId } from "@blast/core/lib/privy-adapter/wallet-role.ts";
import { enrollment, maxAutoLifetimeMs, policyName } from "../auto-config.ts";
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

// A base58 Ed25519 public key, as Privy names Solana wallets.
const solanaAddress = z
  .string()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
  .refine((value) => {
    try {
      return fromBase58(value).length === 32;
    } catch {
      return false;
    }
  });
const solanaWallet = walletSchema.extend({
  address: solanaAddress,
  chain_type: z.literal("solana"),
  public_key: z.string().max(68).optional(),
});
const solanaEntry = linkedWallet.extend({ chain_type: z.literal("solana"), address: solanaAddress });

const autoWallet = walletSchema.extend({
  additional_signers: z.tuple([
    z.object({ signer_id: id, override_policy_ids: z.array(id).max(1).optional() }),
  ]),
});
const primaryWallet = walletSchema.extend({
  external_id: id.nullish(),
  parent_wallet_id: z.null().optional(),
  delegated: z.literal(false).optional(),
  policy_ids: z.array(id),
});
const expiryCondition = (expiresAtMs: number) =>
  z.strictObject({
    field_source: z.literal("system"),
    field: z.literal("current_unix_timestamp"),
    operator: z.literal("lt"),
    value: z.literal(String(expiresAtMs / 1000)),
  });

/**
 * The exact Privy policy a non-supervised Auto grant must hold: signing is
 * allowed only before expiry and, unless the grant's scope is "any", only for
 * transfers to the AI wallet.
 */
export function autoPolicy(
  target: z.infer<typeof enrollment> & { policyId: string; expiresAtMs: number },
  ownerId: string,
) {
  const expiry = expiryCondition(target.expiresAtMs);
  return z.object({
    id: z.literal(target.policyId),
    name: z.literal(policyName(target)),
    owner_id: z.literal(ownerId),
    version: z.literal("1.0"),
    chain_type: z.literal("sui"),
    rules: z.tuple([
      z.strictObject({
        id: id.optional(),
        name: z.string().optional(),
        method: z.literal("signTransactionBytes"),
        action: z.literal("ALLOW"),
        conditions:
          target.scope === "any"
            ? z.tuple([expiry])
            : z.tuple([
              expiry,
              z.strictObject({
                field_source: z.literal("sui_transfer_objects_command"),
                field: z.literal("recipient"),
                operator: z.literal("eq"),
                value: z.literal(target.address),
              }),
            ]),
      }),
    ]),
  });
}

function invalid(): never {
  throw new PrivyAdapterError("PROVIDER_RESPONSE_INVALID");
}

/** Write-once, unique per Privy app. Relinking Telegram cannot change the wallet. */
export function externalId(accountId: string) {
  return AI_WALLET_PREFIX + createHash("sha256").update(accountId).digest("base64url");
}

/**
 * The Solana AI wallet's id, separate from the Sui one. Write-once, unique per
 * Privy app, and still inside the reserved AI namespace.
 */
export function solanaExternalId(accountId: string) {
  return AI_WALLET_PREFIX + "sol_" + createHash("sha256").update("solana\0" + accountId).digest("base64url");
}

export function createProvider({
  appId,
  appSecret,
  transport = fetch,
  maxConcurrency = 8,
}: Config) {
  const limiter = createSemaphore(maxConcurrency);
  const authorization = "Basic " + Buffer.from(appId + ":" + appSecret).toString("base64");

  async function request(
    path: string,
    create?: { did: string; externalId: string; chain?: "sui" | "solana" },
  ) {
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
              chain_type: create.chain ?? "sui",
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
    return { wallets, addresses, primary, entries: user.linked_accounts };
  }

  // owner_id names a quorum. Reject any other key or nested authority.
  async function verifyOwner(ownerId: string, did: string) {
    const soleOwner = z.object({
      id: z.literal(ownerId),
      authorization_threshold: z.literal(1),
      user_ids: z.tuple([z.literal(did)]),
      authorization_keys: z.array(z.unknown()).length(0),
      key_quorum_ids: z.array(z.unknown()).length(0).optional(),
    });
    const quorum = await request("key_quorums/" + ownerId);
    if (!soleOwner.safeParse(quorum).success) return invalid();
  }

  async function verifyBinding(
    wallet: z.infer<typeof walletSchema> | z.infer<typeof autoWallet>,
    externalId: string,
    did: string,
    main: string,
  ) {
    const key = publicKey(wallet.public_key);
    if (wallet.external_id !== externalId || wallet.address === main || key.toSuiAddress() !== wallet.address) {
      return invalid();
    }

    const [{ wallets, primary }] = await Promise.all([
      linked(did, main),
      verifyOwner(wallet.owner_id, did),
    ]);
    // Privy can derive a second Sui address from the user's embedded primary.
    // Never infer that relationship from wallet order or a shared owner alone.
    if (
      wallet.parent_wallet_id != null &&
      (wallet.parent_wallet_id !== primary.id || primary.delegated !== false)
    ) {
      return invalid();
    }
    const entry = wallets.find((item) => item.id === wallet.id && item.address === wallet.address);
    if (!entry || (entry.external_id != null && entry.external_id !== externalId)) {
      return invalid();
    }
    return { key, primary, entry };
  }

  async function verify(value: unknown, externalId: string, did: string, main: string) {
    const wallet = walletSchema.safeParse(value).data;
    if (!wallet) return invalid();
    const { entry } = await verifyBinding(wallet, externalId, did, main);
    if (entry.delegated !== false) return invalid();
    return { address: wallet.address, walletId: wallet.id };
  }

  async function verifyPolicy(target: z.infer<typeof enrollment>, ownerId: string) {
    if (target.supervised) return;
    if (!target.policyId || !target.expiresAtMs) return invalid();
    const remaining = target.expiresAtMs - Date.now();
    if (remaining <= 0 || remaining > maxAutoLifetimeMs) return invalid();
    const policy = autoPolicy({ ...target, policyId: target.policyId, expiresAtMs: target.expiresAtMs }, ownerId);
    if (!policy.safeParse(await request("policies/" + target.policyId)).success) return invalid();
  }

  async function verifyAutoGrant(target: z.infer<typeof enrollment>, ownerId: string) {
    const server = z.object({
      id: z.literal(target.signerId),
      authorization_threshold: z.literal(1),
      user_ids: z.array(z.unknown()).length(0),
      authorization_keys: z.tuple([z.object({ public_key: z.string().max(2048).regex(/\S/) })]),
      key_quorum_ids: z.array(z.unknown()).length(0).optional(),
    });
    const [quorum] = await Promise.all([
      request("key_quorums/" + target.signerId),
      verifyPolicy(target, ownerId),
    ]);
    const signer = server.safeParse(quorum).data;
    if (
      !signer ||
      createHash("sha256").update(signer.authorization_keys[0].public_key).digest("hex") !== target.signerKeyHash ||
      (target.expiresAtMs !== null && Date.now() >= target.expiresAtMs)
    ) {
      return invalid();
    }
  }

  /** Read only. An explicit grant on the AI wallet must never extend to the primary. */
  async function inspectAuto(
    externalId: string,
    did: string,
    main: string,
    expected: Readonly<z.infer<typeof enrollment>>,
  ) {
    const target = enrollment.safeParse(expected).data;
    if (
      !target || target.address === main || !linkedWallet.shape.address.safeParse(main).success ||
      !/^did:privy:[A-Za-z0-9_-]{1,128}$/.test(did) ||
      !id.safeParse(externalId).success || !isAiWalletId(externalId)
    ) {
      return invalid();
    }
    const value = await request("wallets/ext_wal_" + externalId + "?include_archived=true");
    if (value === null) return null;
    // Disjoint cases: exactly one expected signer, or the original zero-signer wallet.
    const delegated = autoWallet.safeParse(value).data;
    const wallet = delegated ?? walletSchema.safeParse(value).data;
    const signer = delegated?.additional_signers[0];
    if (
      !wallet || wallet.address !== target.address || wallet.owner_id === target.signerId ||
      (signer && (signer.signer_id !== target.signerId || (signer.override_policy_ids?.[0] ?? null) !== target.policyId))
    ) {
      return invalid();
    }

    const { key, primary, entry } = await verifyBinding(wallet, externalId, did, main);
    if (primary.delegated !== false || (!signer && entry.delegated !== false)) return invalid();
    const live = primaryWallet.safeParse(await request("wallets/" + primary.id)).data;
    if (
      !live || live.id !== primary.id || live.address !== main || live.owner_id === target.signerId ||
      isAiWalletId(live.external_id) || publicKey(live.public_key).toSuiAddress() !== main
    ) {
      return invalid();
    }
    if (live.owner_id !== wallet.owner_id) await verifyOwner(live.owner_id, did);
    return { address: wallet.address, walletId: wallet.id, enabled: !!signer, key, target, ownerId: wallet.owner_id };
  }

  async function resolveAutoCandidate(...args: Parameters<typeof inspectAuto>) {
    const result = await inspectAuto(...args);
    if (!result) return null;
    const { address, walletId, enabled } = result;
    try {
      await verifyAutoGrant(result.target, result.ownerId);
    } catch (error) {
      // Preserve removal without claiming a mismatched order is active.
      if (enabled) return { address, walletId, enabled, revokeOnly: true as const };
      throw error;
    }
    return { address, walletId, enabled };
  }

  async function resolveAutoIdentity(...args: Parameters<typeof inspectAuto>) {
    const result = await inspectAuto(...args);
    if (!result) return null;
    if (!result.enabled) return invalid();
    await verifyAutoGrant(result.target, result.ownerId);
    const { address, walletId, key } = result;
    return { address, walletId, key };
  }

  // The Solana AI wallet: owned by the user alone, no signers or policies,
  // listed on the user next to Main, and never delegated.
  async function verifySolana(value: unknown, externalId: string, did: string, main: string) {
    const wallet = solanaWallet.safeParse(value).data;
    if (!wallet || wallet.external_id !== externalId || wallet.parent_wallet_id != null) {
      return invalid();
    }
    // When Privy names the key, it must be this address's key, in a format we
    // can read. Anything else is refused, never skipped.
    if (wallet.public_key !== undefined && wallet.public_key !== wallet.address) {
      const key = /^(?:0x)?(?:00)?[a-fA-F0-9]{64}$/.test(wallet.public_key)
        ? Buffer.from(wallet.public_key.replace(/^0x/, "").slice(-64), "hex")
        : null;
      if (!key || !Buffer.from(fromBase58(wallet.address)).equals(key)) return invalid();
    }
    const [{ entries }] = await Promise.all([linked(did, main), verifyOwner(wallet.owner_id, did)]);
    const listed = entries.flatMap((entry) => {
      const found = solanaEntry.safeParse(entry).data;
      return found && found.id === wallet.id ? [found] : [];
    });
    const entry = listed[0];
    if (
      listed.length !== 1 || !entry || entry.address !== wallet.address ||
      (entry.external_id != null && entry.external_id !== externalId) || entry.delegated === true
    ) {
      return invalid();
    }
    return { address: wallet.address, walletId: wallet.id };
  }

  function solanaInputs(externalId: string, did: string, main: string) {
    if (
      !id.safeParse(externalId).success || !externalId.startsWith(AI_WALLET_PREFIX + "sol_") ||
      !/^did:privy:[A-Za-z0-9_-]{1,128}$/.test(did) || !linkedWallet.shape.address.safeParse(main).success
    ) {
      return invalid();
    }
  }

  async function resolveIdentity(externalId: string, did: string, main: string) {
    const value = await request("wallets/ext_wal_" + externalId + "?include_archived=true");
    return value === null ? null : verify(value, externalId, did, main);
  }

  return {
    linked,
    resolveIdentity,
    resolveAutoCandidate,
    resolveAutoIdentity,
    /** Read only. Null when the account has no Solana AI wallet yet. */
    async resolveSolana(externalId: string, did: string, main: string) {
      solanaInputs(externalId, did, main);
      const value = await request("wallets/ext_wal_" + externalId + "?include_archived=true");
      return value === null ? null : verifySolana(value, externalId, did, main);
    },
    /** Idempotent per external id. Creates an empty wallet; nothing is signed. */
    async createSolana(externalId: string, did: string, main: string) {
      solanaInputs(externalId, did, main);
      const value = await request("wallets", { did, externalId, chain: "solana" });
      return verifySolana(value, externalId, did, main);
    },
    async create(externalId: string, did: string, main: string) {
      const value = await request("wallets", { did, externalId });
      return (await verify(value, externalId, did, main)).address;
    },
  };
}
