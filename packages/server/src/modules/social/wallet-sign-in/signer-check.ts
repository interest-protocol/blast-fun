import type { Pool } from "pg";

import { errorLabel, observeMetric, recordMetric } from "@blast/core/lib/metrics.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { checkSessionSigner, type DueSignerCheck, type WalletSignerCheck } from "@blast/core/modules/social/wallet-sign-in/sessions.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { outlivingRequest } from "@blast/server/lib/request-work.ts";
import { askNodes, mainnetNodes, type SuiNodeOptions } from "@blast/server/lib/sui-nodes.ts";

const METRIC = "social.wallet_session_signer";

/**
 * Whether the chain still lets the key `signer` sign for `address` (`0x2::address_alias`); rejects when no node can say.
 * A "no" ends a session, so the other node is asked too: when it says otherwise one of them is behind, and nobody can say yet.
 */
export function createWalletSignerCheck(options: Partial<SuiNodeOptions> = {}): WalletSignerCheck {
  // For each node.
  const { nodes, timeoutMs } = mainnetNodes({ ...options, timeoutMs: options.timeoutMs ?? 4_000 });
  return async (signer, address) => {
    let refused = false;
    let failure: unknown;
    for (const [index, node] of nodes.entries()) {
      let allowed: boolean;
      try {
        allowed = await askNodes(
          { nodes: [node], timeoutMs },
          async (client) => (await client.core.getAddressAliases({ address })).addressAliases.aliases.includes(signer),
          (error) => recordMetric(METRIC, { error: errorLabel(error), outcome: "node_failed", node: index }),
        );
      } catch (error) {
        failure ??= error;
        continue;
      }
      if (allowed && refused) throw new Error("Sui nodes disagree about a wallet's keys");
      if (allowed) return true;
      refused = true;
    }
    if (refused) return false;
    throw failure;
  };
}

/**
 * Checks the keys of due sessions beside the requests that found them due, at most `limit` at a time. None waits in line:
 * past the limit a session stays due, and its next request tries again.
 */
export function createSignerChecks(
  { limit, signerAllowed = createWalletSignerCheck(), clock = () => new Date() }: Readonly<{ limit: number; signerAllowed?: WalletSignerCheck; clock?: () => Date }>,
): (pool: Pool, due: DueSignerCheck) => void {
  let active = 0;
  return (pool, due) => {
    if (active >= limit) {
      observeMetric(METRIC, { outcome: "busy" }, { sampleRate: 0.01 });
      return;
    }
    active++;
    void outlivingRequest(() => checkSessionSigner(pool, due, clock, signerAllowed))
      .catch((error: unknown) => recordMetric(METRIC, { outcome: "failed", error: errorLabel(error) }))
      .finally(() => { active--; });
  };
}

/** The process's checks, on its mainnet nodes. */
export const checkDueSigner = (pool: Pool, due: DueSignerCheck): void =>
  processSingleton("social.wallet-signer-checks", () =>
    createSignerChecks({ limit: runtimeConfig().signerCheckConcurrency }))(pool, due);
