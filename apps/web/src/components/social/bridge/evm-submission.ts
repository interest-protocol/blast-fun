import { readBrowserStorage } from "#web/lib/browser-storage.ts";

import { BRIDGE_CHAINS, type BridgeChain } from "./bridge-config.ts";
import type { Eip1193 } from "./bridge-sdk.ts";
import { dropSendRecord, saveSendRecord, withSendLock } from "./send-record.ts";

/**
 * Our guard against sending twice; Mayan's docs and SDK say nothing on it. A
 * wallet can send a transaction and still answer with an error, or never answer,
 * and an EVM wallet signs and sends in one step. So the send is recorded before
 * the wallet is asked. A transaction hash or the person's "no" in the wallet
 * clears it. Anything else holds the next send until the person says they checked:
 * no read proves a wallet will never send a request it already has.
 */
const keyFor = (address: string) => `blast:evm-bridge-submission:${address.toLowerCase()}`;

export function readEvmSubmission(address: string): string | null {
  return readBrowserStorage("local", keyFor(address));
}

/** The record is `<source chain>:<time the wallet was asked, ms>`. */
export function evmSubmission(saved: string | null): Readonly<{ chain: BridgeChain | null; at: number; saved: string }> | null {
  if (!saved) return null;
  const [chain, at] = saved.split(":");
  return { chain: BRIDGE_CHAINS.find((known) => known === chain) ?? null, at: Number(at), saved };
}

export function clearEvmSubmission(address: string) {
  dropSendRecord(keyFor(address));
}

export function withEvmSubmissionLock<T>(address: string, work: () => Promise<T>): Promise<T> {
  return withSendLock(keyFor(address), work);
}

/**
 * The wallet saying the person said no: EIP-1193's 4001, or its words for it.
 * Narrower than the card's `rejected`, because a wrong yes here allows a second send.
 */
function userSaidNo(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === 4001 || (typeof message === "string" && /user (rejected|denied|declined|cancell?ed)/i.test(message));
}

/** The wallet's provider, keeping the record around `eth_sendTransaction`. */
export function recordingProvider(provider: Eip1193, address: string, chain: BridgeChain, check?: () => void): Eip1193 {
  return {
    async request(args) {
      if (args.method !== "eth_sendTransaction") return provider.request(args);
      check?.();
      saveSendRecord(keyFor(address), `${chain}:${Date.now()}`);
      let answer: unknown;
      try {
        answer = await provider.request(args);
      } catch (error) {
        if (userSaidNo(error)) clearEvmSubmission(address);
        throw error;
      }
      if (typeof answer !== "string" || !/^0x[0-9a-f]{64}$/i.test(answer)) throw new Error("The wallet returned no transaction hash");
      try {
        clearEvmSubmission(address);
      } catch {
        // The hash is authoritative even if storage disappeared during signing.
      }
      return answer;
    },
  };
}
