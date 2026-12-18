import { observeMetric } from "@blast/core/lib/metrics.ts";

import type { SocialRequestContext } from "../route-kit/route.ts";
import { storedFence, type SupersededVerdict } from "./reconcile.ts";
import {
  claimSupersededPlans,
  saveSupersededFence,
  settleSupersededPlan,
  voidPublishedCreations,
  type SupersededPlanRow,
} from "./store.ts";

type Write = Pick<SocialRequestContext, "transaction">;
export type ResolveSupersededPlan = (row: SupersededPlanRow, signal: AbortSignal) => Promise<SupersededVerdict>;

const CHECK_TIMEOUT_MS = 20_000;

/**
 * One pass of the superseded-digest sweep (record-only): voids open creations
 * of drafts that are already published, then claims the due rows
 * (`claimSupersededPlans`, those just voided included) and settles each from the
 * chain as `landed`, `void` or still open. A read that fails leaves its row due
 * again. Nothing is attached to a draft here. Several backend
 * processes may run it at once: the claim skips rows another holds, and every
 * settlement is conditional on the outcome it read.
 */
export async function sweepSupersededPlans(context: Write, resolve: ResolveSupersededPlan): Promise<void> {
  const voided = await context.transaction((social) => voidPublishedCreations(social), { label: "social.launch_superseded_published" });
  for (let index = 0; index < voided; index++) observeMetric("social.launch", { operation: "superseded", outcome: "void" });
  const rows = await context.transaction((social) => claimSupersededPlans(social), { label: "social.launch_superseded_claim" });
  await Promise.all(rows.map((row) => settleRow(context, row, resolve)));
}

async function settleRow(context: Write, claimed: SupersededPlanRow, resolve: ResolveSupersededPlan): Promise<void> {
  try {
    const row = await withFence(context, claimed);
    const verdict = await resolve(row, AbortSignal.timeout(CHECK_TIMEOUT_MS));
    const outcome = await context.transaction((social) => settleSupersededPlan(social, row, verdict), { label: "social.launch_superseded_settle" });
    observeMetric("social.launch", { operation: "superseded", outcome });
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
