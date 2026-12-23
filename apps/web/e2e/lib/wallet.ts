/**
 * The stub wallet: a wallet-standard Sui wallet injected into the page before the app loads, so the app finds it
 * like any installed wallet extension. Every signing request crosses to the spec (node), which records it and
 * waits for the spec to approve or reject it. Approve signs with the throwaway viewer key (32 bytes of 0xe2,
 * holds nothing); nothing is ever executed on a chain. Personal messages (sign-in) are approved automatically
 * unless the spec asks otherwise.
 */
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import type { BrowserContext } from "playwright-core";

import { VIEWER } from "../stub/board.ts";

export type SignKind = "signTransaction" | "signAndExecuteTransaction" | "signPersonalMessage";
export type SignRequest = Readonly<{ id: number; kind: SignKind; bytes: string; at: number }>;
type Pending = { request: SignRequest; resolve(value: unknown): void; reject(error: unknown): void };

export const WALLET_ID = "e2e.stub-wallet";
const STORAGE_KEY = "blast:social:sign-in:v1";

export type StubWallet = {
  /** The viewer's Sui address (the account the wallet holds). */
  address: string;
  /** Every signing request so far, oldest first (approved, rejected and pending). */
  requests(): SignRequest[];
  /** Requests still waiting for approve() or reject(). */
  pending(): SignRequest[];
  /** Resolves with the next signing request (or the oldest pending one, if one is already waiting). */
  next(timeoutMs?: number): Promise<SignRequest>;
  /** Signs the oldest pending request with the viewer key. */
  approve(): Promise<void>;
  /** Refuses the oldest pending request as the user would: "User rejected the request" (code 4001). */
  reject(): Promise<void>;
  /** Whether personal messages (wallet sign-in) are approved without the spec (default true). */
  autoApprovePersonalMessages: boolean;
};

/** localStorage seeds that make the app remember this wallet for the viewer (as after a real sign-in). */
export const rememberedWalletStorage = (): Record<string, string> => ({
  [`${STORAGE_KEY}:wallet-id:${VIEWER.address}`]: WALLET_ID,
  [`${STORAGE_KEY}:wallet:${VIEWER.address}`]: VIEWER.walletName,
});

const keypair = () => Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(VIEWER.secretByte));

export async function installStubWallet(context: BrowserContext): Promise<StubWallet> {
  const log: SignRequest[] = [];
  const queue: Pending[] = [];
  const waiters: ((request: SignRequest) => void)[] = [];
  let seq = 0;
  const key = keypair();
  if (key.getPublicKey().toSuiAddress() !== VIEWER.address) throw new Error("stub wallet key does not match VIEWER.address");

  const sign = async (request: SignRequest) => {
    const bytes = Uint8Array.from(Buffer.from(request.bytes, "base64"));
    if (request.kind === "signPersonalMessage") return key.signPersonalMessage(bytes);
    const signed = await key.signTransaction(bytes);
    return request.kind === "signAndExecuteTransaction" ? { ...signed, digest: `e2e${request.id}` } : signed;
  };

  const wallet: StubWallet = {
    address: VIEWER.address,
    autoApprovePersonalMessages: true,
    requests: () => [...log],
    pending: () => queue.map((p) => p.request),
    next(timeoutMs = 10_000) {
      if (queue[0]) return Promise.resolve(queue[0].request);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no signing request within ${timeoutMs} ms`)), timeoutMs);
        waiters.push((request) => { clearTimeout(timer); resolve(request); });
      });
    },
    async approve() {
      const pending = queue.shift();
      if (!pending) throw new Error("approve(): no pending signing request");
      pending.resolve(await sign(pending.request));
    },
    async reject() {
      const pending = queue.shift();
      if (!pending) throw new Error("reject(): no pending signing request");
      pending.reject({ message: "User rejected the request", code: 4001 });
    },
  };

  await context.exposeBinding("__e2eWalletSign", async (_source, kind: SignKind, bytes: string) => {
    const request: SignRequest = { id: ++seq, kind, bytes, at: Date.now() };
    log.push(request);
    if (kind === "signPersonalMessage" && wallet.autoApprovePersonalMessages) return { ok: true, value: await sign(request) };
    const outcome = await new Promise<{ ok: boolean; value: unknown }>((resolve) => {
      queue.push({ request, resolve: (value) => resolve({ ok: true, value }), reject: (value) => resolve({ ok: false, value }) });
      waiters.splice(0).forEach((wake) => wake(request));
    });
    return outcome;
  });
  await context.addInitScript(registerStubWallet, { address: VIEWER.address, publicKey: VIEWER.publicKey, id: WALLET_ID, name: VIEWER.walletName });
  return wallet;
}

/** Runs in the page before any app script: registers the wallet with the wallet-standard registry. */
function registerStubWallet(meta: { address: string; publicKey: string; id: string; name: string }) {
  type Signed = { ok: boolean; value: { bytes?: string; signature?: string; digest?: string; message?: string; code?: number } };
  const bridge = (window as unknown as { __e2eWalletSign(kind: string, bytes: string): Promise<Signed> }).__e2eWalletSign;
  const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
  const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const chains = ["sui:mainnet"] as const;
  const features = ["sui:signPersonalMessage", "sui:signTransaction", "sui:signAndExecuteTransaction"] as const;
  const account = Object.freeze({ address: meta.address, publicKey: fromBase64(meta.publicKey), chains, features, label: meta.name });
  let connected = false;
  const listeners = new Set<(change: unknown) => void>();
  const emit = () => listeners.forEach((listener) => listener({ accounts: wallet.accounts }));
  const fail = (value: Signed["value"]) => Object.assign(new Error(value.message ?? "User rejected the request"), { code: value.code ?? 4001 });
  const ask = async (kind: string, bytes: string) => {
    const { ok, value } = await bridge(kind, bytes);
    if (!ok) throw fail(value);
    return value;
  };
  const txBytes = async (transaction: { toJSON(): Promise<string> } | Uint8Array | string) => {
    if (typeof transaction === "string") return transaction;
    if (transaction instanceof Uint8Array) return toBase64(transaction);
    return transaction.toJSON();
  };
  const icon = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#7c5cff"/></svg>')}` as const;
  const wallet = {
    version: "1.0.0" as const, id: meta.id, name: meta.name, icon, chains,
    get accounts() { return connected ? [account] : []; },
    features: {
      "standard:connect": { version: "1.0.0", async connect() { connected = true; emit(); return { accounts: wallet.accounts }; } },
      "standard:disconnect": { version: "1.0.0", async disconnect() { connected = false; emit(); } },
      "standard:events": { version: "1.0.0", on(_event: string, listener: (change: unknown) => void) { listeners.add(listener); return () => listeners.delete(listener); } },
      "sui:signPersonalMessage": {
        version: "1.1.0",
        async signPersonalMessage(input: { message: Uint8Array }) {
          const value = await ask("signPersonalMessage", toBase64(input.message));
          return { bytes: value.bytes!, signature: value.signature! };
        },
      },
      "sui:signTransaction": {
        version: "2.0.0",
        async signTransaction(input: { transaction: { toJSON(): Promise<string> } }) {
          const value = await ask("signTransaction", await txBytes(input.transaction));
          return { bytes: value.bytes!, signature: value.signature! };
        },
      },
      "sui:signAndExecuteTransaction": {
        version: "2.0.0",
        async signAndExecuteTransaction(input: { transaction: { toJSON(): Promise<string> } }) {
          const value = await ask("signAndExecuteTransaction", await txBytes(input.transaction));
          return { bytes: value.bytes!, signature: value.signature!, digest: value.digest!, effects: "" };
        },
      },
    },
  };
  const register = (api: { register(w: unknown): unknown }) => api.register(wallet);
  try {
    window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
  } catch {
    // The registry listens from app-ready below.
  }
  window.addEventListener("wallet-standard:app-ready", (event) => register((event as CustomEvent).detail));
}
