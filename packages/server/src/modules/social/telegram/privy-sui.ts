import { createPrivateKey, sign } from "node:crypto";
import { bcs } from "@mysten/sui/bcs";
import { messageWithIntent, Signer, toSerializedSignature } from "@mysten/sui/cryptography";
import { Ed25519PublicKey } from "@mysten/sui/keypairs/ed25519";
import { z } from "zod";

import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import { concurrencyFromEnvironment, createSemaphore } from "@blast/server/lib/concurrency.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

const API = "https://api.privy.io/v1";
const TIMEOUT_MS = 5_000;
const signed = z.object({
  method: z.literal("raw_sign"),
  data: z.object({ encoding: z.literal("hex"), signature: z.string().regex(/^0x[0-9a-fA-F]{128}$/) }),
});

// Allowlist stable reasons. Raw provider text can contain sensitive data.
const rejection = z.object({
  code: z.enum([
    "policy_violation", "zero_correct_authorization_signatures",
    "insufficient_correct_authorization_signatures", "incorrect_quantity_of_authorization_signatures",
    "missing_or_empty_authorization_header", "request_expired", "insufficient_app_secret_permissions",
    "invalid_request", "invalid_input", "unsupported_chain_type",
  ]),
});

// Privy answers a refused proof with 401 and a sentence, no code (seen live on 25 December 2026).
// A wrong app secret is a 401 too, so only these sentences count, and none is ever passed on.
const PROOF_SENTENCES = [
  ["No valid authorization signatures", "zero_correct_authorization_signatures"],
  ["Missing `privy-authorization-signature`", "missing_or_empty_authorization_header"],
  ["The request has expired", "request_expired"],
] as const;
const sentence = z.object({ error: z.string() });

function rejectionCode(status: number, body: unknown): string | undefined {
  const code = rejection.safeParse(body).data?.code;
  if (code || status !== 401) return code;
  const text = sentence.safeParse(body).data?.error;
  return PROOF_SENTENCES.find(([start]) => text?.startsWith(start))?.[1];
}

/** Privy read the request and refused it, so sending the same proof again cannot help. */
const PROOF_REFUSALS: ReadonlySet<string> = new Set([
  "zero_correct_authorization_signatures", "insufficient_correct_authorization_signatures",
  "incorrect_quantity_of_authorization_signatures", "missing_or_empty_authorization_header", "request_expired",
  "policy_violation", "invalid_request", "invalid_input",
]);

export class SigningRequestError extends PrivyAdapterError {
  readonly reason: string;
  readonly proofRefused: boolean;

  constructor(status: number, body: unknown) {
    super("PROVIDER_UNAVAILABLE");
    const code = rejectionCode(status, body);
    this.proofRefused = code !== undefined && PROOF_REFUSALS.has(code);
    this.reason = code ? code + ", HTTP " + status : "HTTP " + status;
  }
}

function invalid(): never {
  throw new PrivyAdapterError("PROVIDER_RESPONSE_INVALID");
}

export function authorizationKey(secret?: string) {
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

export function transactionBytes(input: Uint8Array, sender: string) {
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

export function createPrivyTransport(
  env: Readonly<Record<string, string | undefined>>, transport = fetch,
) {
  const appId = env.PRIVY_APP_ID?.trim();
  const secret = env.PRIVY_APP_SECRET?.trim();
  if (!appId || !secret) return null;
  const authorization = "Basic " + Buffer.from(appId + ":" + secret).toString("base64");
  const appHeader = { "privy-app-id": appId };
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
        if (post) {
          const body = await readBoundedText(response, 4096, { signal, fatal: true })
            .then((text) => text && JSON.parse(text)).catch(() => null);
          throw new SigningRequestError(response.status, body);
        }
        await response.body?.cancel().catch(() => undefined);
        throw new PrivyAdapterError("PROVIDER_UNAVAILABLE");
      }
      const text = await readBoundedText(response, 256 * 1024, { signal, fatal: true });
      return text ? JSON.parse(text) : invalid();
    } catch (error) {
      if (error instanceof SigningRequestError) throw error;
      throw new PrivyAdapterError(signal.aborted ? "PROVIDER_TIMEOUT" : "PROVIDER_UNAVAILABLE");
    } finally {
      release();
    }
  }

  function walletUrl(walletId: string) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(walletId)) invalid();
    return API + "/wallets/" + walletId;
  }

  /** One raw_sign call for exactly `bytes`. `authorize` answers the P-256 proof over the canonical payload. */
  async function signBytes(
    walletId: string, key: Ed25519PublicKey, bytes: Buffer, expiresAtMs: number, authorize: (payload: string) => string,
  ) {
    const endpoint = walletUrl(walletId) + "/raw_sign";
    const intent = messageWithIntent("TransactionData", bytes);
    // Fixed RFC 8785 key order at every level. Privy evaluates the full Sui intent
    // under signTransactionBytes before hashing, so never send a hash instead.
    const body = { params: { bytes: Buffer.from(intent).toString("hex"), encoding: "hex", hash_function: "blake2b256" } };
    const headers = { ...appHeader, "privy-request-expiry": String(expiresAtMs) };
    const payload = JSON.stringify({ body, headers, method: "POST", url: endpoint, version: 1 });
    const result = signed.safeParse(await request(endpoint, {
      body: JSON.stringify(body),
      headers: { ...headers, "content-type": "application/json", "privy-authorization-signature": authorize(payload) },
    })).data;
    if (!result) invalid();
    const raw = Buffer.from(result.data.signature.slice(2), "hex");
    if (!(await key.verifyTransaction(bytes, raw))) invalid();
    return {
      bytes: bytes.toString("base64"),
      signature: toSerializedSignature({ signature: raw, signatureScheme: "ED25519", publicKey: key }),
    };
  }

  /** Signs with the wallet owner's own proof for these bytes, made on their phone. Uses no key of ours. */
  function signApproved(
    walletId: string, key: Ed25519PublicKey, input: Uint8Array, proof: Readonly<{ expiresAtMs: number; signature: string }>,
  ) {
    return signBytes(walletId, key, transactionBytes(input, key.toSuiAddress()), proof.expiresAtMs, () => proof.signature);
  }

  function transactionSigner(
    walletId: string,
    key: Ed25519PublicKey,
    signingKey: ReturnType<typeof authorizationKey>,
    authorized: () => Promise<boolean>,
  ): Signer {
    const address = key.toSuiAddress();
    walletUrl(walletId);
    return new class extends Signer {
      getPublicKey() { return new Ed25519PublicKey(key.toBase64()); }
      getKeyScheme() { return "ED25519" as const; }
      async sign(): Promise<never> { throw new PrivyAdapterError("WALLET_RESOLUTION_FAILED"); }
      async signPersonalMessage(): Promise<never> { return this.sign(); }
      async signAndExecuteTransaction(): Promise<never> { return this.sign(); }
      async signWithIntent(): Promise<never> { return this.sign(); }

      async signTransaction(input: Uint8Array) {
        const bytes = transactionBytes(input, address);
        if (!(await authorized())) throw new PrivyAdapterError("WALLET_RESOLUTION_FAILED");
        return signBytes(walletId, key, bytes, Date.now() + TIMEOUT_MS,
          (payload) => sign("sha256", Buffer.from(payload), signingKey).toString("base64"));
      }
    }();
  }

  return { request, walletUrl, transactionSigner, signApproved };
}
