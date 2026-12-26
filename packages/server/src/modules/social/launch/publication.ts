import { deploymentFingerprint, launchpadDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { readMemePublication } from "@interest-protocol/blast-sdk/launchpad";
import type { SuiClientTypes } from "@mysten/sui/client";

import type { LaunchPublishCoin } from "@blast/core/modules/social/contracts/launch.ts";
import { LaunchStepError } from "@blast/server/modules/social/launch/errors.ts";
import type { LaunchStepPlan } from "@blast/server/modules/social/launch/store.ts";

/** The first step's transaction, read with the effects and object types the coin is derived from. */
export type PublishedTransaction = SuiClientTypes.TransactionResult<{ effects: true; objectTypes: true }>;

/**
 * The coin a draft's first step published, derived from that transaction's
 * effects alone. Never client assertions: a later step's body is checked
 * against this.
 *
 * Separated from the node call so every refusal here is named and exercised
 * without one ([errors](../../../../../../docs/errors.md#backend-convention)).
 */
export function publicationCoinOf(input: Readonly<{
  /** The stored first step's transaction as the node answered it. */
  result: PublishedTransaction;
  /** The stored first step, for the deployment it was built against. */
  saved: LaunchStepPlan;
  /** The deployment the process builds on now. */
  deployment: BlastDeployment | null;
  /** The wallet the draft's publication is bound to. */
  creator: string;
}>): LaunchPublishCoin {
  const { result, saved, deployment, creator } = input;
  if (result.$kind !== "Transaction") throw new LaunchStepError("launch_publication_failed");
  if (!deployment || saved.plan.deployment_fingerprint !== deploymentFingerprint(deployment) ||
    saved.plan.launchpad_original_package_id !== deployment.packages.launchpad.originalPackageId ||
    saved.plan.core_original_package_id !== deployment.packages.core.originalPackageId) {
    throw new LaunchStepError("launch_publication_foreign_deployment");
  }
  const coin = readMemePublication(result.Transaction, launchpadDeployment(deployment));
  if (coin.ticket.owner !== creator) throw new LaunchStepError("launch_ticket_not_delivered");
  return {
    coin_type: coin.memeType,
    sealed_treasury_cap: { object_id: coin.sealedTreasuryCap.objectId, version: coin.sealedTreasuryCap.version, digest: coin.sealedTreasuryCap.digest },
    ticket: { object_id: coin.ticket.objectId, version: coin.ticket.version, digest: coin.ticket.digest },
    currency: { object_id: coin.pendingCurrency.objectId, version: coin.pendingCurrency.version, digest: coin.pendingCurrency.digest },
  };
}
