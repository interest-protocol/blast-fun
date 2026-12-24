import { deploymentFingerprint, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";

import { observeMetric } from "@blast/core/lib/metrics.ts";

import type { SocialRequestContext } from "../route-kit/route.ts";
import { storedFence, type SupersededVerdict } from "./reconcile.ts";
import {
  adoptLandedPlan,
  claimSupersededPlans,
  saveSupersededFence,
  settleSupersededPlan,
  voidPublishedCreations,
  type Adoption,
  type DeploymentIdentity,
  type SupersededPlanRow,
  type SupersededSettlement,
} from "./store.ts";

type Write = Pick<SocialRequestContext, "transaction">;
export type ResolveSupersededPlan = (row: SupersededPlanRow, signal: AbortSignal) => Promise<SupersededVerdict>;

const CHECK_TIMEOUT_MS = 20_000;

/** The deployment as a superseded row records the one its bytes were built for. */
export const deploymentIdentity = (deployment: BlastDeployment): DeploymentIdentity => ({
  fingerprint: deploymentFingerprint(deployment),
  launchpadOriginalPackageId: deployment.packages.launchpad.originalPackageId,
  coreOriginalPackageId: deployment.packages.core.originalPackageId,
});

/**
 * Counts a settled digest. One that landed and could not be attached (a late
 * payment, a worker's bytes after their refund, a coin from a dropped step) is
 * also logged as an error: an operator settles it, nothing refunds it on its own.
 */
export function observeSuperseded(outcome: Adoption["outcome"] | SupersededSettlement, row: Pick<SupersededPlanRow, "digest" | "draftId" | "step" | "reason">): void {
  if (outcome === "unchanged" || outcome === "gone") return;
  observeMetric("social.launch", { operation: "superseded", outcome });
  if (outcome === "landed") {
    console.error(JSON.stringify({ error: "social.launch_superseded_landed", digest: row.digest, draft_id: row.draftId, step: row.step, reason: row.reason }));
  }
}

/**
 * One pass of the superseded-digest sweep: voids open creations of drafts that
 * are already published, then claims the due rows (`claimSupersededPlans`,
 * those just voided included) and settles each from the chain. A read that
 * fails leaves its row due again. One that landed is attached to its draft when
 * the draft can take it (`adoptLandedPlan`) and otherwise kept as `landed` for
 * an operator. Several backend processes may run it at once: the claim skips
 * rows another holds, and every settlement re-reads its row under lock.
 */
export async function sweepSupersededPlans(context: Write, resolve: ResolveSupersededPlan, deployment: DeploymentIdentity): Promise<void> {
  const voided = await context.transaction((social) => voidPublishedCreations(social), { label: "social.launch_superseded_published" });
  for (let index = 0; index < voided; index++) observeMetric("social.launch", { operation: "superseded", outcome: "void" });
  const rows = await context.transaction((social) => claimSupersededPlans(social), { label: "social.launch_superseded_claim" });
  await Promise.all(rows.map((row) => settleRow(context, row, resolve, deployment)));
}

async function settleRow(context: Write, claimed: SupersededPlanRow, resolve: ResolveSupersededPlan, deployment: DeploymentIdentity): Promise<void> {
  try {
    const row = await withFence(context, claimed);
    const verdict = await resolve(row, AbortSignal.timeout(CHECK_TIMEOUT_MS));
    const outcome = await context.transaction(async (social) => verdict.status === "landed"
      ? (await adoptLandedPlan(social, row.digest, verdict.landed, deployment)).outcome
      : settleSupersededPlan(social, row, verdict), { label: "social.launch_superseded_settle" });
    observeSuperseded(outcome, row);
  } catch {
    observeMetric("social.launch", { operation: "superseded", outcome: "retry" });
  }
}

/** A backfilled row has no fence: derive it once from the draft's stored bytes and keep it. */
async function withFence(context: Write, row: SupersededPlanRow): Promise<SupersededPlanRow> {
  if (row.fence || !row.transaction) return row;
  const fence = storedFence(row.transaction);
  if (!fence) return row;
  await context.transaction((social) => saveSupersededFence(social, row.digest, fence), { label: "social.launch_superseded_fence" });
  return { ...row, fence };
}
