import type { ClientWithCoreApi } from "@mysten/sui/client";
import { GrpcWebFetchTransport, SuiGrpcClient, type GrpcTypes, type RpcTransport } from "@mysten/sui/grpc";
import { isValidTransactionDigest } from "@mysten/sui/utils";
import { z } from "zod";
import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";

import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { boundedFetch } from "@blast/server/lib/bounded-fetch.ts";

export type SuiNodeOptions = Readonly<{
  /** Stand in for the node clients; the settings below are then unused. */
  clients?: readonly ClientWithCoreApi[];
  baseUrls?: readonly string[];
  fetch?: typeof globalThis.fetch;
  /** For one question, whichever nodes it goes to. */
  timeoutMs: number;
}>;

/** A node's client whose calls end after the given milliseconds. */
type SuiNode = (timeoutMs: number) => ClientWithCoreApi;
export type SuiNodes = Readonly<{ nodes: readonly SuiNode[]; timeoutMs: number }>;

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
/** A node writes one time in two headers; a provider may cut one to the second. */
const TIMES_APART_MS = 1_000;

/**
 * The chain a node is on and the time of its newest checkpoint; null for what
 * it did not say in a form that can be read, NaN for a time it states twice
 * and differently.
 */
type NodeState = Readonly<{ chain: string | null; atMs: number | null }>;

/** Sui's own headers, which its nodes put on every answer. */
function stateInHeaders(headers: Readonly<Record<string, unknown>>): NodeState {
  const chain = headers["x-sui-chain-id"];
  const time = z.iso.datetime({ offset: true }).safeParse(headers["x-sui-timestamp"]);
  const timeMs = z.string().regex(/^\d{13}$/).safeParse(headers["x-sui-timestamp-ms"]);
  const times = [...(time.success ? [Date.parse(time.data)] : []), ...(timeMs.success ? [Number(timeMs.data)] : [])];
  return {
    chain: typeof chain === "string" && isValidTransactionDigest(chain) ? chain : null,
    atMs: Math.max(...times) - Math.min(...times) >= TIMES_APART_MS ? Number.NaN : times[0] ?? null,
  };
}

function stateInInfo({ chainId, timestamp }: GrpcTypes.GetServiceInfoResponse): NodeState {
  return { chain: chainId ?? null, atMs: timestamp ? Number(timestamp.seconds) * 1_000 + timestamp.nanos / 1e6 : null };
}

/** What in a stated value rules the node out. */
function unfit({ chain, atMs }: NodeState): string | null {
  if (chain !== null && chain !== MAINNET) return "another chain";
  if (Number.isNaN(atMs)) return "two times";
  return atMs !== null && Math.abs(Date.now() - atMs) > NODE_BEHIND_MS ? "behind" : null;
}

const complete = ({ chain, atMs }: NodeState) => chain !== null && atMs !== null;

/**
 * Lets through only what a node on mainnet, at its latest checkpoint, says.
 * Anything else is a node that cannot answer.
 *
 * - A node's answer or refusal counts when Sui's own headers come with it. An
 *   error without them may be a gateway's, and the SDK reads one that says
 *   "invalid argument" as "not a valid signature".
 * - An answer without them counts once the node, asked about itself within the
 *   same deadline, says both. A header that did come may not say otherwise.
 * - An HTTP error is never the node's: it refuses with HTTP 200 and a gRPC status.
 */
function mainnetTransport(baseUrl: string, timeoutMs: number, transport: typeof globalThis.fetch): RpcTransport {
  const bounded = boundedFetch(timeoutMs, transport);
  const node = new GrpcWebFetchTransport({
    baseUrl, format: "text", timeout: timeoutMs,
    fetch: Object.assign(async (...request: Parameters<typeof globalThis.fetch>) => {
      const response = await bounded(...request);
      if (response.ok) return response;
      await response.body?.cancel();
      throw new Error(`Sui node cannot answer: HTTP ${response.status}`);
    }, transport),
  });
  const { ledgerService } = new SuiGrpcClient({ network: "mainnet", transport: node });

  async function judge(headers: Promise<Readonly<Record<string, unknown>>>, outcome: Promise<unknown>, abort: AbortSignal): Promise<void> {
    const failure: unknown = await outcome.then(() => null, (error: unknown) => error);
    const state = stateInHeaders(await headers);
    let fault = unfit(state);
    if (fault === null && !complete(state)) {
      if (failure !== null) fault = "an error without Sui's headers";
      else {
        const info = await ledgerService.getServiceInfo({}, { abort }).then(({ response }) => stateInInfo(response), () => null);
        fault = info === null || !complete(info) ? "no service info" : unfit(info);
      }
    }
    // Never the original error, whose code would be read as the node's refusal.
    if (fault !== null) throw new Error(`Sui node cannot answer: ${fault}`);
    if (failure !== null) throw failure;
  }

  return {
    mergeOptions: (options) => node.mergeOptions(options),
    unary(method, input, options) {
      const deadline = AbortSignal.timeout(timeoutMs);
      const abort = options.abort ? AbortSignal.any([options.abort, deadline]) : deadline;
      const call = node.unary(method, input, { ...options, abort });
      const { headers, response, status, trailers } = call;
      const judged = judge(headers, Promise.all([response, status]), abort);
      const after = <Part>(part: Promise<Part>): Promise<Part> => {
        const waiting = judged.then(() => part);
        waiting.catch(() => {});
        return waiting;
      };
      return Object.assign(call, { headers: after(headers), response: after(response), status: after(status), trailers: after(trailers) });
    },
    serverStreaming: (method, input, options) => node.serverStreaming(method, input, options),
    clientStreaming: (method) => node.clientStreaming(method),
    duplex: (method) => node.duplex(method),
  };
}

/** The process's mainnet node (`RuntimeConfig.suiNodeUrl`), then the public one. */
export function mainnetNodes({ clients, baseUrls, fetch, timeoutMs }: SuiNodeOptions): SuiNodes {
  if (clients) return { nodes: clients.map((client) => () => client), timeoutMs };
  // By their parsed form: the public node is also written without its port.
  const nodes = new Map((baseUrls ?? [runtimeConfig().suiNodeUrl, SUI_MAINNET_GRPC_URL]).map((baseUrl) => [new URL(baseUrl).href, baseUrl]));
  return {
    nodes: [...nodes.values()].map((baseUrl) => (nodeMs) =>
      new SuiGrpcClient({ network: "mainnet", transport: mainnetTransport(baseUrl, nodeMs, fetch ?? globalThis.fetch) })),
    timeoutMs,
  };
}

/** How many separate nodes a signature check can ask in this process: 1 when its own node is the public one. */
export const signatureNodeCount = (): number => mainnetNodes({ timeoutMs: 0 }).nodes.length;

/**
 * Asks the next node only when one cannot answer: the first answer counts.
 * All of them share the time: a node may use what is left, less an equal part
 * for each after it, so a sole node has all of it.
 * `onFailure` hears of each that could not, so that a first node that stays
 * down is seen behind the second. Rejects with the first failure when none can.
 */
export async function askNodes<Answer>(
  { nodes, timeoutMs }: SuiNodes,
  ask: (node: ClientWithCoreApi) => Promise<Answer>,
  onFailure: (error: unknown, node: number) => void,
): Promise<Answer> {
  const endsAt = performance.now() + timeoutMs;
  let failure: unknown;
  for (const [index, node] of nodes.entries()) {
    const leftMs = Math.max(1, Math.floor((endsAt - performance.now()) / (nodes.length - index)));
    try {
      return await ask(node(leftMs));
    } catch (error) {
      if (nodeRefusedInput(error)) throw error;
      onFailure(error, index);
      failure ??= error;
    }
  }
  throw failure;
}
