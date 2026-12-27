import { z } from "zod";

import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import type { SolanaInstruction } from "./programs.ts";

// https://developers.jup.ag/docs/swap/build. It gives the instructions, not a finished transaction, so we keep only the
// swap itself and write every other instruction ourselves.
const BUILD = "https://api.jup.ag/swap/v2/build";
const TIMEOUT_MS = 5_000;
const MAX_ANSWER_BYTES = 512 * 1024;

const atoms = z.string().regex(/^\d{1,20}$/).transform(BigInt);
const instruction = z.object({
  programId: z.string(),
  accounts: z.array(z.object({ pubkey: z.string(), isSigner: z.boolean(), isWritable: z.boolean() })),
  data: z.base64(),
}).transform((raw): SolanaInstruction => ({ ...raw, data: new Uint8Array(Buffer.from(raw.data, "base64")) }));

const answer = z.object({
  inputMint: z.string(), outputMint: z.string(), inAmount: atoms, outAmount: atoms,
  swapMode: z.literal("ExactIn"), slippageBps: z.int(),
  /** A ratio: "0.001" is 0.1%. */
  priceImpactPct: z.string().nullish(),
  computeBudgetInstructions: z.array(instruction),
  swapInstruction: instruction,
  addressesByLookupTableAddress: z.record(z.string(), z.array(z.string())).nullable(),
});

export type JupiterSwap = z.infer<typeof answer>;
export type JupiterAsk = Readonly<{ from: string; to: string; atoms: bigint; slippageBps: number; person: string; maxBytes: number }>;
/** Null when nobody trades this amount. An error, or another answer than asked, throws. */
export type Jupiter = (ask: JupiterAsk, signal: AbortSignal) => Promise<JupiterSwap | null>;

export class JupiterError extends Error {
  readonly status: number | null;
  constructor(status: number | null) {
    super("The price service did not answer.");
    this.name = "JupiterError";
    this.status = status;
  }
}

export function createJupiter(config: Readonly<{ apiKey?: string; maxConcurrency: number; transport?: typeof fetch }>): Jupiter {
  const { apiKey, transport = fetch } = config;
  const limiter = createSemaphore(config.maxConcurrency);
  return async (ask, outer) => {
    const query = new URLSearchParams({
      inputMint: ask.from, outputMint: ask.to, amount: String(ask.atoms), taker: ask.person, slippageBps: String(ask.slippageBps),
      maxBytes: String(ask.maxBytes), wrapAndUnwrapSol: "false",
      // Else a route may pick its pools while it runs, and then the dry run shows something else than what happens.
      dynamicSwap: "false",
    });
    const release = await limiter.acquire(TIMEOUT_MS);
    try {
      const signal = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), outer]);
      const response = await transport(`${BUILD}?${query}`, {
        redirect: "error", cache: "no-store", signal, headers: apiKey ? { "x-api-key": apiKey } : {},
      });
      const text = await readBoundedText(response, MAX_ANSWER_BYTES, { signal });
      if (response.status === 400 && text && /no routes? found|could not find any route|COULD_NOT_FIND_ANY_ROUTE|NO_ROUTES_FOUND|TOKEN_NOT_TRADABLE/i.test(text)) return null;
      if (!response.ok) throw new JupiterError(response.status);
      const swap = answer.safeParse(text ? JSON.parse(text) : null).data;
      if (!swap || swap.inputMint !== ask.from || swap.outputMint !== ask.to || swap.inAmount !== ask.atoms || swap.slippageBps !== ask.slippageBps || swap.outAmount <= 0n) {
        throw new JupiterError(response.status);
      }
      return swap;
    } catch (error) {
      outer.throwIfAborted();
      throw error instanceof JupiterError ? error : new JupiterError(null);
    } finally {
      release();
    }
  };
}
