import { errorLabel, recordMetric } from "@blast/core/lib/metrics.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import type { WalletSignerCheck } from "@blast/core/modules/social/wallet-sign-in/sessions.ts";
import { askNodes, mainnetNodes, type SuiNodeOptions } from "@blast/server/lib/sui-nodes.ts";

/** Whether the chain still lets the key `signer` sign for `address` (`0x2::address_alias`); rejects when no node can say. */
export function createWalletSignerCheck(options: Partial<SuiNodeOptions> = {}): WalletSignerCheck {
  // A request waits for this once a day: 4 seconds at most.
  const nodes = mainnetNodes({ ...options, timeoutMs: options.timeoutMs ?? 2_000 });
  return (signer, address) =>
    askNodes(
      nodes,
      async (node) => (await node.core.getAddressAliases({ address })).addressAliases.aliases.includes(signer),
      (error, node) => recordMetric("social.wallet_session_signer", { error: errorLabel(error), outcome: "node_failed", node }),
    );
}

/** The process's check, on its mainnet nodes. */
export const walletSignerCheck: WalletSignerCheck = (signer, address) =>
  processSingleton("social.wallet-signer-check", () => createWalletSignerCheck())(signer, address);
