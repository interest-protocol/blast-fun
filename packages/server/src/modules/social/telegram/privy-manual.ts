import { createPrivateKey, sign } from "node:crypto";
import { bcs } from "@mysten/sui/bcs";
import { messageWithIntent, Signer, toSerializedSignature } from "@mysten/sui/cryptography";
import { Ed25519PublicKey } from "@mysten/sui/keypairs/ed25519";
import { z } from "zod";

import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import { concurrencyFromEnvironment, createSemaphore } from "@blast/server/lib/concurrency.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { isAiWalletId } from "@blast/core/lib/privy-adapter/wallet-role.ts";
import { linkedWallet, publicKey } from "./wallet/identity.ts";
import type { BotWallet } from "./manual-store.ts";

const API = "https://api.privy.io/v1";
const TIMEOUT_MS = 5_000;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const address = z.string().regex(/^0x[a-f0-9]{64}$/);
const walletResponse = z.object({
  id, address, chain_type: z.literal("sui"), owner_id: id,
  external_id: z.string().nullish(),
  imported_at: z.null(), archived_at: z.null().optional(), public_key: z.string().max(68),
  additional_signers: z.array(z.object({ signer_id: id, override_policy_ids: z.array(id).optional() })),
});
const signed = z.object({
  method: z.literal("raw_sign"),
  data: z.object({ encoding: z.literal("hex"), signature: z.string().regex(/^0x[0-9a-fA-F]{128}$/) }),
});

function invalid(): never {
  throw new PrivyAdapterError("PROVIDER_RESPONSE_INVALID");
}

function authorizationKey(secret?: string) {
  try {
    const encoded = secret?.match(/^wallet-auth:([a-zA-Z0-9+/]{1,512}={0,2})$/)?.[1];
    if (encoded) {
      const key = createPrivateKey({ key: Buffer.from(encoded, "base64"), format: "der", type: "pkcs8" });
      if (key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1") return key;
    }
  } catch {
    // Do not surface key material or provider internals.
  }
  throw new PrivyAdapterError("INVALID_CONFIGURATION");
}

function transactionBytes(input: Uint8Array, sender: string) {
  if (!(input instanceof Uint8Array) || input.length > 128 * 1024) invalid();
  const bytes = Buffer.from(input);
  try {
    const tx = bcs.TransactionData.parse(bytes);
    if (tx.V1?.sender === sender && tx.V1.kind.ProgrammableTransaction &&
        bytes.equals(bcs.TransactionData.serialize(tx).toBytes())) return bytes;
  } catch {
    // Only canonical TransactionData, never a caller-provided digest or intent.
  }
  return invalid();
}

export function createManualPrivy(
  env: Readonly<Record<string, string | undefined>>, transport = fetch,
) {
  const appId = env.PRIVY_APP_ID?.trim();
  const secret = env.PRIVY_APP_SECRET?.trim();
  if (!appId || !secret) return null;
  const authorization = "Basic " + Buffer.from(appId + ":" + secret).toString("base64");
  const appHeader = { "privy-app-id": appId };
  const signerId = id.safeParse(env.BLAST_TELEGRAM_SIGNER_ID).data ?? null;
  const policyId = id.safeParse(env.BLAST_TELEGRAM_POLICY_ID).data ?? null;
  const limiter = createSemaphore(concurrencyFromEnvironment(env, "PRIVY_MAX_CONCURRENCY", 16, 256));

  async function request(url: string, post?: { body: string; headers: Record<string, string> }): Promise<unknown> {
    const release = await limiter.acquire(1_000);
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const response = await transport(url, {
        method: post ? "POST" : "GET", signal, redirect: "error", cache: "no-store",
        headers: { authorization, ...appHeader, ...post?.headers }, body: post?.body,
      });
      if (!response.ok || response.redirected) {
        await response.body?.cancel().catch(() => undefined);
        throw new PrivyAdapterError("PROVIDER_UNAVAILABLE");
      }
      const text = await readBoundedText(response, 256 * 1024, { signal, fatal: true });
      return text ? JSON.parse(text) : invalid();
    } catch {
      throw new PrivyAdapterError(signal.aborted ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE");
    } finally {
      release();
    }
  }

  async function inspect({ walletId, address: expected }: BotWallet) {
    if (!id.safeParse(walletId).success || !address.safeParse(expected).success) invalid();
    const url = API + "/wallets/" + walletId;
    const wallet = walletResponse.safeParse(await request(url)).data;
    if (!wallet || wallet.id !== walletId || wallet.address !== expected || wallet.owner_id === signerId) invalid();
    const key = publicKey(wallet.public_key);
    if (key.toSuiAddress() !== expected) invalid();
    const grants = wallet.additional_signers;
    const policies = grants[0]?.override_policy_ids;
    const aiWallet = isAiWalletId(wallet.external_id);
    const delegated = !aiWallet && signerId !== null && policyId !== null && grants.length === 1 &&
      grants[0].signer_id === signerId && policies?.length === 1 && policies[0] === policyId;
    return { key, url, aiWallet, delegated, otherSigners: grants.length > 0 && !delegated };
  }

  async function wallets(did: string) {
    if (!/^did:privy:[a-zA-Z0-9_-]{1,128}$/.test(did)) invalid();
    // owner_id is a Privy quorum ID. The authenticated user's linked accounts establish ownership.
    const user = z.object({ id: z.literal(did), linked_accounts: z.array(z.unknown()) })
      .safeParse(await request(API + "/users/" + encodeURIComponent(did))).data;
    if (!user) invalid();
    const entries = user.linked_accounts.flatMap((entry) => {
      const linked = linkedWallet.safeParse(entry).data;
      return linked && !isAiWalletId(linked.external_id) ? [{ walletId: linked.id, address: linked.address }] : [];
    });
    if (entries.length > 16 || new Set(entries.map((w) => w.walletId)).size !== entries.length) invalid();
    const checked = await Promise.all(entries.map(async (wallet) => {
      const { delegated, otherSigners, aiWallet } = await inspect(wallet);
      return aiWallet ? null : { ...wallet, delegated, otherSigners };
    }));
    return checked.filter((entry) => entry !== null);
  }

  async function signer({ walletId, address }: BotWallet): Promise<Signer> {
    const signingKey = authorizationKey(env.BLAST_TELEGRAM_SIGNER_KEY);
    const wallet = { walletId, address };
    const { key, url, delegated } = await inspect(wallet);
    if (!delegated) throw new PrivyAdapterError("WALLET_RESOLUTION_FAILED");
    const endpoint = url + "/raw_sign";
    return new class extends Signer {
      getPublicKey() { return new Ed25519PublicKey(key.toBase64()); }
      getKeyScheme() { return "ED25519" as const; }
      async sign(): Promise<never> { throw new PrivyAdapterError("WALLET_RESOLUTION_FAILED"); }
      async signPersonalMessage(): Promise<never> { return this.sign(); }
      async signAndExecuteTransaction(): Promise<never> { return this.sign(); }
      async signWithIntent(): Promise<never> { return this.sign(); }

      async signTransaction(input: Uint8Array) {
        const bytes = transactionBytes(input, address);
        if (!(await inspect(wallet)).delegated) throw new PrivyAdapterError("WALLET_RESOLUTION_FAILED");
        const intent = messageWithIntent("TransactionData", bytes);
        // Fixed RFC 8785 key order at every level. Privy evaluates the full Sui intent
        // under signTransactionBytes before hashing, so never send a hash instead.
        const body = { params: { bytes: Buffer.from(intent).toString("hex"), encoding: "hex", hash_function: "blake2b256" } };
        const headers = { ...appHeader, "privy-request-expiry": String(Date.now() + TIMEOUT_MS) };
        const payload = JSON.stringify({ body, headers, method: "POST", url: endpoint, version: 1 });
        const signature = sign("sha256", Buffer.from(payload), signingKey).toString("base64");
        const result = signed.safeParse(await request(endpoint, {
          body: JSON.stringify(body),
          headers: { ...headers, "content-type": "application/json", "privy-authorization-signature": signature },
        })).data;
        if (!result) invalid();
        const raw = Buffer.from(result.data.signature.slice(2), "hex");
        if (!(await key.verifyTransaction(bytes, raw))) invalid();
        return {
          bytes: bytes.toString("base64"),
          signature: toSerializedSignature({ signature: raw, signatureScheme: "ED25519", publicKey: key }),
        };
      }
    }();
  }

  return { signerId, policyId, wallets, signer };
}
