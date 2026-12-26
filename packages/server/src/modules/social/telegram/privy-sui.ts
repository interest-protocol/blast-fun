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

export class SigningRequestError extends PrivyAdapterError {
  readonly reason: string;

  constructor(status: number, body: unknown) {
    super("PROVIDER_UNAVAILABLE");
    const code = rejection.safeParse(body).data?.code;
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

  function transactionSigner(
    walletId: string,
    key: Ed25519PublicKey,
    signingKey: ReturnType<typeof authorizationKey>,
    authorized: () => Promise<boolean>,
  ): Signer {
    const address = key.toSuiAddress();
    const url = walletUrl(walletId);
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
        if (!(await authorized())) throw new PrivyAdapterError("WALLET_RESOLUTION_FAILED");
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

  return { request, walletUrl, transactionSigner };
}
