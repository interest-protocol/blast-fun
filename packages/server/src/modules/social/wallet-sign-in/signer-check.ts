import type { Pool } from "pg";

import { errorLabel, observeMetric, recordMetric } from "@blast/core/lib/metrics.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { checkSessionSigner, type DueSignerCheck, type WalletSignerCheck } from "@blast/core/modules/social/wallet-sign-in/sessions.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { outlivingRequest } from "@blast/server/lib/request-work.ts";
import { askNodes, mainnetNodes, type SuiNodeOptions } from "@blast/server/lib/sui-nodes.ts";

const METRIC = "social.wallet_session_signer";

/** Below a claim (`SIGNER_CHECK_LASTS_MS`), and above what a node may take. */
const CHECK_MS = 10_000;
/** How long after a check that reached no node the nodes still count as down. */
const NODES_DOWN_MS = 60_000;

/** No node answered, as against nodes whose answers settle nothing. */
class SuiNodesDownError extends Error {
  override readonly name = "SuiNodesDownError";
  readonly code = "SUI_NODES_DOWN";
}

/** So one wrong node ends no session, also where the process has only one to ask. */
const REFUSALS_TO_END = 2;

/**
 * Whether the chain still lets the key `signer` sign for `address` (`0x2::address_alias`); rejects when the nodes don't say.
 * Every node is asked. A "no" ends a session, so it takes two, and none that says "yes". A "yes" counts
 * unless another node says "no"; a node that is down, or lacks the address's list of keys, says neither.
 */
export function createWalletSignerCheck(options: Partial<SuiNodeOptions> = {}): WalletSignerCheck {
  // For each node.
  const { nodes, timeoutMs } = mainnetNodes({ ...options, timeoutMs: options.timeoutMs ?? 4_000 });
  return async (signer, address) => {
    let down = 0;
    const answers = await Promise.allSettled(nodes.map(async (node, index) => {
      const { aliases, enabled } = await askNodes(
        { nodes: [node], timeoutMs },
        async (client) => (await client.core.getAddressAliases({ address })).addressAliases,
        (error) => { down++; recordMetric(METRIC, { error: errorLabel(error), outcome: "node_failed", node: index }); },
      );
      if (aliases.includes(signer)) return true;
      // A key other than the address's own opened the session, so the address has a list of keys. A node without it doesn't know.
      if (!enabled) throw new Error("A Sui node does not have a wallet's list of keys");
      return false;
    }));
    const said = answers.flatMap((answer) => answer.status === "fulfilled" ? [answer.value] : []);
    const allowed = said.includes(true);
    if (allowed && said.includes(false)) throw new Error("Sui nodes disagree about a wallet's keys");
    if (allowed) return true;
    if (said.length >= REFUSALS_TO_END) return false;
    const cause: unknown = answers.find((answer) => answer.status === "rejected")?.reason;
    if (down === nodes.length) throw new SuiNodesDownError("No Sui node can be reached", { cause });
    throw cause ?? new Error("One Sui node alone cannot end a wallet session");
  };
}

async function inTime<Answer>(answer: Promise<Answer>, ms: number): Promise<Answer> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      answer,
      new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new SuiNodesDownError("No Sui node answered in time")); }, ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks the keys of due sessions beside the requests that found them due, at most `limit` at a time. None waits in line:
 * past the limit a session stays due, and its next request tries again. Says whether the nodes are down, so that sessions
 * nobody has time to check are not refused for it.
 */
export function createSignerChecks(
  { limit, signerAllowed = createWalletSignerCheck(), checkMs = CHECK_MS }: Readonly<{ limit: number; signerAllowed?: WalletSignerCheck; checkMs?: number }>,
): (pool: Pool, due: DueSignerCheck) => Readonly<{ nodesDown: boolean }> {
  let active = 0;
  let downUntil = 0;
  const ask: WalletSignerCheck = async (signer, address) => {
    try {
      const allowed = await inTime(signerAllowed(signer, address), checkMs);
      downUntil = 0;
      return allowed;
    } catch (error) {
      downUntil = error instanceof SuiNodesDownError ? performance.now() + NODES_DOWN_MS : 0;
      throw error;
    }
  };
  return (pool, due) => {
    const nodesDown = performance.now() < downUntil;
    if (active >= limit) {
      observeMetric(METRIC, { outcome: "busy" }, { sampleRate: 0.01 });
      return { nodesDown };
    }
    active++;
    void outlivingRequest(() => checkSessionSigner(pool, due, ask))
      .catch((error: unknown) => recordMetric(METRIC, { outcome: "failed", error: errorLabel(error) }))
      .finally(() => { active--; });
    return { nodesDown };
  };
}

/** The process's checks, on its mainnet nodes. */
export const checkDueSigner = (pool: Pool, due: DueSignerCheck): Readonly<{ nodesDown: boolean }> =>
  processSingleton("social.wallet-signer-checks", () =>
    createSignerChecks({ limit: runtimeConfig().signerCheckConcurrency }))(pool, due);
