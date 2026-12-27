import { z } from "zod";

import { concurrencyFromEnvironment, createSemaphore } from "@blast/server/lib/concurrency.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";

const TIMEOUT_MS = 5_000;
const ANSWER_BYTES = 2 * 1024 * 1024;
const answer = z.object({ result: z.unknown().optional(), error: z.object({ code: z.number() }).nullish() });

/** `rejected`: the node read the call and refused it. Otherwise nobody knows whether it was heard. */
export class RobinhoodNodeError extends Error {
  readonly code: "ROBINHOOD_NODE_REJECTED" | "ROBINHOOD_NODE_UNAVAILABLE";
  readonly rejected: boolean;

  constructor(method: string, rejected: boolean) {
    super(`Robinhood Chain ${method} ${rejected ? "was refused" : "got no usable answer"}.`);
    this.name = "RobinhoodNodeError";
    this.code = rejected ? "ROBINHOOD_NODE_REJECTED" : "ROBINHOOD_NODE_UNAVAILABLE";
    this.rejected = rejected;
  }
}

export type RobinhoodNode = <T extends z.ZodType>(method: string, params: readonly unknown[], schema: T, signal?: AbortSignal) => Promise<z.infer<T>>;

export function createRobinhoodNode(url: string, env: Readonly<Record<string, string | undefined>>, transport = fetch): RobinhoodNode {
  const limiter = createSemaphore(concurrencyFromEnvironment(env, "ROBINHOOD_NODE_MAX_CONCURRENCY", 16, 256));
  return async (method, params, schema, outer) => {
    const release = await limiter.acquire(1_000);
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const signal = outer ? AbortSignal.any([outer, timeout]) : timeout;
    try {
      const response = await transport(url, {
        method: "POST", signal, redirect: "error", cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const body = answer.parse(JSON.parse(await readBoundedText(response, ANSWER_BYTES, { signal, fatal: true }) ?? "null"));
      if (body.error) throw new RobinhoodNodeError(method, true);
      return schema.parse(body.result);
    } catch (error) {
      if (error instanceof RobinhoodNodeError) throw error;
      throw new RobinhoodNodeError(method, false);
    } finally {
      release();
    }
  };
}

export const hexData = z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/).transform((value) => value.toLowerCase());
export const hexNumber = z.string().regex(/^0x[0-9a-fA-F]{1,64}$/).transform((value) => BigInt(value));
