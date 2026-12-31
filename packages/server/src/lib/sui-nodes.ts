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
 *
 * A node states its chain and time in headers. When a provider leaves one out,
 * the node is asked for them, within the request's own deadline.
 */
function currentMainnet(baseUrl: string, transport: typeof globalThis.fetch): typeof globalThis.fetch {
  const { ledgerService } = new SuiGrpcClient({ network: "mainnet", baseUrl, format: "text", fetch: transport });
  async function fault(response: Response, signal: AbortSignal | undefined): Promise<string | null> {
    if (!response.ok) return `HTTP ${response.status}`;
    let chain = response.headers.get("x-sui-chain-id");
    const stated = response.headers.get("x-sui-timestamp");
    let time = stated === null ? NaN : Date.parse(stated);
    if (chain === null || stated === null) {
      try {
        const { response: info } = await ledgerService.getServiceInfo({}, { abort: signal });
        chain ??= info.chainId ?? null;
        if (stated === null && info.timestamp) time = Number(info.timestamp.seconds) * 1_000;
      } catch {
        // Not passed on: its code would be read as the answer to the request.
        return "no service info";
      }
    }
    if (chain !== MAINNET) return "another chain";
    return Math.abs(Date.now() - time) <= NODE_BEHIND_MS ? null : "behind";
  }
  return Object.assign(async (...[input, init]: Parameters<typeof globalThis.fetch>) => {
    const response = await transport(input, init);
    const reason = await fault(response, init?.signal ?? undefined);
    if (reason === null) return response;
    await response.body?.cancel();
    throw new Error(`Sui node cannot answer: ${reason}`);
  }, transport);
}

/** The process's mainnet node (`RuntimeConfig.suiNodeUrl`), then the public one. */
export function mainnetNodes({ clients, baseUrls, fetch, timeoutMs }: SuiNodeOptions): readonly ClientWithCoreApi[] {
  if (clients) return clients;
  // By their parsed form: the public node is also written without its port.
  const nodes = new Map((baseUrls ?? [runtimeConfig().suiNodeUrl, SUI_MAINNET_GRPC_URL]).map((baseUrl) => [new URL(baseUrl).href, baseUrl]));
  return [...nodes.values()].map((baseUrl) =>
    new SuiGrpcClient({ network: "mainnet", baseUrl, format: "text", timeout: timeoutMs, fetch: boundedFetch(timeoutMs, currentMainnet(baseUrl, fetch ?? globalThis.fetch)) }));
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
