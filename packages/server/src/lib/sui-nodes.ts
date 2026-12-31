import type { ClientWithCoreApi } from "@mysten/sui/client";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";

import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";

export type SuiNodeOptions = Readonly<{
  /** Stand in for the node clients; the settings below are then unused. */
  clients?: readonly ClientWithCoreApi[];
  baseUrls?: readonly string[];
  fetch?: typeof globalThis.fetch;
  /** For each node. */
  timeoutMs: number;
}>;

/**
 * gRPC statuses with which a node rejects what it was sent: the input is
 * wrong, and another node would say the same. Every other status, and any
 * error without one (network, transport, abort), means the node could not answer.
 */
const INVALID_INPUT = new Set(["INVALID_ARGUMENT", "FAILED_PRECONDITION", "OUT_OF_RANGE"]);

export function nodeRefusedInput(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && INVALID_INPUT.has(code);
}

const MAINNET = getBlastDeployment("mainnet").chainIdentifier;
/** A node further behind than this cannot say which keys an account has now. */
const NODE_BEHIND_MS = 60_000;

/**
 * Lets through only what a node on mainnet, at its latest checkpoint, says.
 * Anything else is a node that cannot answer. It is told apart here because
 * the client turns a gateway's plain HTTP 400 into "invalid argument", and the
 * SDK that into "not a valid signature". A node's own refusal arrives as HTTP
 * 200 with a gRPC status.
 */
function currentMainnet(transport: typeof globalThis.fetch): typeof globalThis.fetch {
  return Object.assign(async (...request: Parameters<typeof globalThis.fetch>) => {
    const response = await transport(...request);
    const behindMs = Math.abs(Date.now() - Date.parse(response.headers.get("x-sui-timestamp") ?? ""));
    const fault = !response.ok ? `HTTP ${response.status}`
      : response.headers.get("x-sui-chain-id") !== MAINNET ? "another chain"
      : !(behindMs <= NODE_BEHIND_MS) ? "behind" : null;
    if (fault === null) return response;
    await response.body?.cancel();
    throw new Error(`Sui node cannot answer: ${fault}`);
  }, transport);
}

/** The process's mainnet node (`RuntimeConfig.suiNodeUrl`), then the public one. */
export function mainnetNodes({ clients, baseUrls, fetch, timeoutMs }: SuiNodeOptions): readonly ClientWithCoreApi[] {
  if (clients) return clients;
  // By their parsed form: the public node is also written without its port.
  const nodes = new Map((baseUrls ?? [runtimeConfig().suiNodeUrl, SUI_MAINNET_GRPC_URL]).map((baseUrl) => [new URL(baseUrl).href, baseUrl]));
  return [...nodes.values()].map((baseUrl) =>
    new SuiGrpcClient({ network: "mainnet", baseUrl, format: "text", timeout: timeoutMs, fetch: currentMainnet(boundedFetch(timeoutMs, fetch)) }));
}

/**
 * Asks the next node only when one cannot answer: the first answer counts.
 * `onFailure` hears of each that could not, so that a first node that stays
 * down is seen behind the second. Rejects with the first failure when none can.
 */
export async function askNodes<Answer>(
  nodes: readonly ClientWithCoreApi[],
  ask: (node: ClientWithCoreApi) => Promise<Answer>,
  onFailure: (error: unknown, node: number) => void,
): Promise<Answer> {
  let failure: unknown;
  for (const [index, node] of nodes.entries()) {
    try {
      return await ask(node);
    } catch (error) {
      if (nodeRefusedInput(error)) throw error;
      onFailure(error, index);
      failure ??= error;
    }
  }
  throw failure;
}
