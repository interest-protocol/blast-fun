import { z } from "zod";

import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

/** One call to a Solana node. The answer is not checked yet. A refusal, an error or no answer throws. */
export type SolanaRpc = (method: string, params: readonly unknown[], signal?: AbortSignal) => Promise<unknown>;

const TIMEOUT_MS = 6_000;
/** A block with all its signatures is the largest answer we ask for. */
const MAX_ANSWER_BYTES = 8 * 1024 * 1024;
// https://solana.com/docs/references/clusters
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

const envelope = z.object({ result: z.unknown().optional(), error: z.object({ code: z.number() }).optional() });

export class SolanaNodeError extends Error {
  /** The node's own code, or the HTTP status. Never its text, which can hold the address with our key. */
  readonly code: number | null;
  constructor(code: number | null) {
    super("The Solana node did not answer.");
    this.name = "SolanaNodeError";
    this.code = code;
  }
}

export function createSolanaRpc(ask: Readonly<{ url: string; maxConcurrency: number; transport?: typeof fetch }>): SolanaRpc {
  const { url, transport = fetch } = ask;
  const limiter = createSemaphore(ask.maxConcurrency);

  async function call(method: string, params: readonly unknown[], outer?: AbortSignal): Promise<unknown> {
    const release = await limiter.acquire(TIMEOUT_MS);
    try {
      const signal = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(outer ? [outer] : [])]);
      const response = await transport(url, {
        method: "POST", redirect: "error", cache: "no-store", signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new SolanaNodeError(response.status);
      }
      const text = await readBoundedText(response, MAX_ANSWER_BYTES, { signal });
      const answer = envelope.safeParse(text ? JSON.parse(text) : null).data;
      if (!answer || answer.error || answer.result === undefined) throw new SolanaNodeError(answer?.error?.code ?? null);
      return answer.result;
    } catch (error) {
      outer?.throwIfAborted();
      throw error instanceof SolanaNodeError ? error : new SolanaNodeError(null);
    } finally {
      release();
    }
  }

  // Asked once, so a node of a test network can never show balances or take a transaction.
  let isMainnet: Promise<boolean> | null = null;
  return async (method, params, signal) => {
    isMainnet ??= call("getGenesisHash", []).then((hash) => hash === MAINNET_GENESIS);
    const checked = await isMainnet.catch((error: unknown) => {
      isMainnet = null;
      throw error;
    });
    if (!checked) throw new SolanaNodeError(null);
    return call(method, params, signal);
  };
}
