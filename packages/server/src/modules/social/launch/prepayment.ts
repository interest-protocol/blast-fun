import { deploymentFingerprint, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { observeMetric } from "@blast/core/lib/metrics.ts";
import { randomBytes } from "node:crypto";
import { Transaction } from "@mysten/sui/transactions";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { launchPostQuantumDeliverySchema, type LaunchPostQuantumTerms } from "@blast/core/modules/social/contracts/launch.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { LaunchVenue } from "@blast/core/modules/social/launch/model.ts";
import { buildAfterStep } from "../route-kit/after-step.ts";
import type { SocialRequestContext } from "../route-kit/route.ts";
import { afterFailedHandoff, HANDOFF_GAS_BUDGET, readWorkerHandoff, readPinnedPublication, treasuryShare, workerHandoffTransaction, type EffectsTransaction, type PostQuantumPublisher, type PublisherTransaction } from "./post-quantum.ts";
import {
  postQuantumQuotaDay,
  recordSupersededPlan,
  reservePostQuantumPublication,
  saveWorkerDelivery,
  saveWorkerHandoff,
  unwindRefundedPublication,
  type LaunchPublication,
  type RefundedWorker,
  type SupersededPlan,
} from "./store.ts";

export type Prepayment = Readonly<{
  payment: PublisherTransaction;
  state: "waiting" | "paid" | "refunding" | "refunded";
  refund?: PublisherTransaction;
  /** The UTC day the payment took a post-quantum slot on, so a refund gives that day's slot back. Absent on payments confirmed before it was kept. */
  quota_day?: string;
}>;

export function paymentTransaction(sender: string, recipient: string, amount: string, useGasCoin = true) {
  const tx = new Transaction();
  tx.setSender(sender);
  // Two drafts from the same wallet can select identical gas inputs. Bind each
  // transfer to its own random challenge, including across delete/recreate.
  tx.moveCall({ target: "0x1::hash::sha3_256", arguments: [tx.pure.vector("u8", randomBytes(32))] });
  tx.moveCall({
    target: "0x2::coin::send_funds", typeArguments: [SUI_COIN_TYPE],
    arguments: [tx.coin({ balance: BigInt(amount), useGasCoin }), tx.pure.address(recipient)],
  });
  return tx;
}

type Write = Pick<SocialRequestContext, "transaction">;
export type PrepaidDraft = Readonly<{ accountId: string; draftId: string; publication: LaunchPublication }>;

// Persist a single winner before handing any transaction to a signer. A
// concurrent request or background pass must reread after a lost race.
//
// A refund is confirmed on chain before any caller asks for the refunded
// state, so the publication is unwound instead of storing it
// (`unwindRefundedPublication`); `worker` says what became of the worker's
// bytes. A payment confirmed paid keeps the UTC day its slot is charged to.
async function replace(context: Write, draft: PrepaidDraft, before: Prepayment, next: Prepayment, refreshed?: PublisherTransaction, superseded: readonly SupersededPlan[] = [], worker: RefundedWorker = "unknown"): Promise<Prepayment> {
  const saved = draft.publication.steps.publish_coin;
  if (!saved) throw new SocialRouteError("draft_incomplete");
  const plan = refreshed ? { digest: refreshed.digest, plan: { ...saved.plan,
    steps: [{ ...saved.plan.steps[0], transaction: refreshed.transaction }] } } : saved;
  return context.transaction(async (social) => {
    if (next.state === "refunded") {
      await unwindRefundedPublication(social, { accountId: draft.accountId, draftId: draft.draftId, publication: draft.publication, before, refunded: next, worker });
      return next;
    }
    const charged = before.state === "waiting" && next.state === "paid";
    const stored: Prepayment = charged ? { ...next, quota_day: await postQuantumQuotaDay(social) } : next;
    const result = await social.write("social_launch_drafts", `
    UPDATE social_launch_drafts
    SET publication = jsonb_set(jsonb_set(publication, '{postQuantum,prepayment}', $4::jsonb),
      '{steps,publish_coin}', $6::jsonb) - 'nextCheck', updated_at = clock_timestamp()
    WHERE draft_id = $1 AND account_id = $2 AND publication #> '{postQuantum,prepayment}' = $3::jsonb
      AND publication #>> '{steps,publish_coin,digest}' = $5 AND published_launch_id IS NULL
      AND NOT (publication->'postQuantum' ? 'delivery')`,
    [draft.draftId, draft.accountId, JSON.stringify(before), JSON.stringify(stored), saved.digest, JSON.stringify(plan)]);
    if (result.rowCount !== 1) throw new SocialRouteError("draft_conflict");
    for (const plan of superseded) await recordSupersededPlan(social, plan);
    if (charged) await reservePostQuantumPublication(social, draft.accountId);
    return stored;
  }, { label: "social.launch_prepayment" });
}

// An unpaid worker plan was never signed. Renew its window atomically with
// the payment so a returning creator cannot pay into an expired publication.
export async function renewPayment(context: Write, draft: PrepaidDraft, payment: PublisherTransaction,
  publisher: PostQuantumPublisher, signal: AbortSignal) {
  const prior = draft.publication.postQuantum?.prepayment;
  const saved = draft.publication.steps.publish_coin;
  if (prior?.state !== "waiting" || !saved) throw new SocialRouteError("draft_conflict");
  const tx = Transaction.from(saved.plan.steps[0].transaction);
  const fresh = await publisher.prepare(Transaction.fromKind(await tx.build({ onlyTransactionKind: true })), signal);
  return replace(context, draft, prior, { state: "waiting", payment }, fresh, renewedDigests(draft, prior.payment, payment, saved, fresh));
}

/**
 * What a renewal lets go of, both void: the old payment, which the caller has
 * seen fail or expire unexecuted (kept when it is reused), and the old worker
 * bytes, which no worker signs before the payment is confirmed.
 */
function renewedDigests(draft: PrepaidDraft, prior: PublisherTransaction, payment: PublisherTransaction, saved: NonNullable<LaunchPublication["steps"]["publish_coin"]>, fresh: PublisherTransaction): SupersededPlan[] {
  const base = { draftId: draft.draftId, accountId: draft.accountId, creator: draft.publication.creator, reason: "payment_renewed", plan: saved.plan, open: false } as const;
  return [
    ...(prior.digest === payment.digest ? [] : [{ ...base, step: "payment", fee: "wallet", executed: prior } as const]),
    ...(fresh.digest === saved.digest ? [] : [{ ...base, step: "publish_coin", fee: "worker", executed: { digest: saved.digest, transaction: saved.plan.steps[0].transaction } } as const]),
  ];
}

async function settleRefund(context: Write, draft: PrepaidDraft, current: Prepayment, terms: LaunchPostQuantumTerms,
  publisher: PostQuantumPublisher, signal: AbortSignal, worker: RefundedWorker = "unknown") {
  const prior = current.refund;
  const result = prior && await publisher.read(prior.digest, signal);
  if (result?.$kind === "Transaction" && result.Transaction.digest === prior?.digest) {
    await replace(context, draft, current, { ...current, state: "refunded" }, undefined, [], worker);
    return { refunded: true } as const;
  }
  let pinned = current;
  if (!prior || result?.$kind === "FailedTransaction" || (!result && await publisher.expiredWithoutExecution(prior, signal))) {
    const tx = paymentTransaction(terms.worker, draft.publication.creator, terms.fee_mist, false);
    const refund = await publisher.prepare(tx, signal, HANDOFF_GAS_BUDGET);
    pinned = await replace(context, draft, current, { ...current, state: "refunding", refund });
  }
  if (!pinned.refund) throw new SocialRouteError("publish_unavailable");
  const receipt = await publisher.execute(pinned.refund, signal);
  if (receipt.digest !== pinned.refund.digest) throw new SocialRouteError("publish_unavailable");
  await replace(context, draft, pinned, { ...pinned, state: "refunded" }, undefined, [], worker);
  return { refunded: true } as const;
}

async function confirmPayment(context: Write, draft: PrepaidDraft, current: Prepayment, publisher: PostQuantumPublisher, signal: AbortSignal): Promise<Prepayment | { unpaid: true } | { full: true }> {
  const receipt = await publisher.read(current.payment.digest, signal);
  if (!receipt || receipt.$kind === "FailedTransaction") return { unpaid: true } as const;
  if (receipt.Transaction.digest !== current.payment.digest) throw new SocialRouteError("publish_unavailable");
  try {
    return await replace(context, draft, current, { ...current, state: "paid" });
  } catch (error) {
    // The last slot may have gone to another payment while the wallet was open.
    if (error instanceof SocialRouteError && error.code === "rate_limited") return { full: true } as const;
    throw error;
  }
}

/** Only a failure the node reported rules the worker's bytes out; an expired gas reference proves nothing about them. */
const workerAtRefund = (receipt: object | null): RefundedWorker => (receipt ? "failed" : "unknown");

/** Only server-built, persisted digests are accepted. A timeout is never proof
 * that money moved or permission to replace a transaction. */
export async function settlePrepayment(context: Write, draft: PrepaidDraft, publisher: PostQuantumPublisher, signal: AbortSignal, canPublish?: () => Promise<boolean>) {
  const terms = draft.publication.postQuantum;
  const saved = draft.publication.steps.publish_coin;
  let current = terms?.prepayment;
  if (!current || !saved || !terms) throw new SocialRouteError("publish_unavailable");
  // Refunded before the unwind existed: unwind it now, so the draft is editable
  // again. Nothing is signed, so any worker's refund will do.
  if (current.state === "refunded") {
    await replace(context, draft, current, current);
    return { refunded: true } as const;
  }
  if (publisher.terms.worker !== terms.worker) throw new SocialRouteError("publish_unavailable");
  if (current.state === "refunding") return settleRefund(context, draft, current, terms, publisher, signal);
  if (current.state === "waiting") {
    const outcome = await confirmPayment(context, draft, current, publisher, signal);
    if ("unpaid" in outcome) return outcome;
    if ("full" in outcome) return settleRefund(context, draft, current, terms, publisher, signal);
    current = outcome;
  }
  const publication = { digest: saved.digest, transaction: saved.plan.steps[0].transaction };
  const existing = await publisher.read(publication.digest, signal);
  if (existing?.$kind === "FailedTransaction" || (!existing && await publisher.expiredWithoutExecution(publication, signal))) {
    return settleRefund(context, draft, current, terms, publisher, signal, workerAtRefund(existing));
  }
  if (!existing && canPublish && !await canPublish()) throw new SocialRouteError("publish_unavailable");
  const published = existing?.$kind === "Transaction" ? existing.Transaction : await publisher.execute(publication, signal);
  if (published.digest !== publication.digest) throw new SocialRouteError("publish_unavailable");
  return { published };
}

export async function deliverPostQuantum(context: Write, signal: AbortSignal, draft: PrepaidDraft, input: Readonly<{
  publisher: PostQuantumPublisher;
  publication: ReturnType<typeof readPinnedPublication>;
  published: EffectsTransaction;
  creator: string;
  digest: string;
}>) {
  const { publisher, publication, published, creator, digest } = input;
  const terms = draft.publication.postQuantum;
  if (terms?.delivery) return launchPostQuantumDeliverySchema.parse(terms.delivery);
  const prior = terms?.handoff;
  const result = prior ? await publisher.read(prior.digest, signal) : null;
  const expired = prior && result === null && await publisher.expiredWithoutExecution(prior, signal);
  const handoff = prior && result?.$kind !== "FailedTransaction" && !expired ? prior :
    await (async () => {
      const moved = result?.$kind === "FailedTransaction" ? afterFailedHandoff(prior?.moved ?? publication.coin, result.FailedTransaction) : prior?.moved;
      // Once a handoff has failed the next one only delivers and the worker keeps the fee: a payment must never keep a paid coin from its creator.
      const share = terms && !moved ? treasuryShare(terms.fee_mist, published) : 0n;
      const payment = publisher.treasury && terms?.prepayment ? { treasury: publisher.treasury, amountMist: share } : null;
      await publisher.shown(digest, signal);
      const built = await buildAfterStep({ flow: "launch", step: "handoff", signal }, () =>
        publisher.prepare(workerHandoffTransaction(moved ?? publication.coin, creator, payment), signal, HANDOFF_GAS_BUDGET));
      const proposed = { ...built, ...(moved ? { moved } : {}), ...(terms?.prepayment ? {} : { treasuryMist: share.toString() }) };
      return context.transaction((social) => saveWorkerHandoff(social, {
        accountId: draft.accountId, draftId: draft.draftId, publicationDigest: digest, proposed, replaces: prior?.digest ?? null,
      }), { label: "social.launch_post_quantum_handoff" });
    })();
  const effects = result?.$kind === "Transaction" ? result.Transaction : await publisher.execute(handoff, signal);
  const delivery = readWorkerHandoff(publication, handoff, effects, creator);
  return context.transaction((social) => saveWorkerDelivery(social, {
    accountId: draft.accountId, draftId: draft.draftId, publicationDigest: digest, handoffDigest: handoff.digest, delivery,
  }), { label: "social.launch_post_quantum_delivery" });
}

// Sweep only unsettled drafts. Multiple API processes can drain concurrently.
// The lease bounds polling, the pinned digests make re-submission idempotent.
// A draft refunded before the unwind existed is swept once more and unwound,
// also one whose worker has since been replaced.
export async function recoverPrepayments(context: Write, publisher: PostQuantumPublisher, deployment: BlastDeployment, canPublish: (deployment: BlastDeployment, venue: LaunchVenue) => Promise<boolean>) {
  const { rows } = await context.transaction((social) => social.write<PrepaidDraft & { venue: LaunchVenue }>("social_launch_drafts", `
    UPDATE social_launch_drafts d SET publication = jsonb_set(d.publication, '{nextCheck}',
      to_jsonb(now() + CASE WHEN d.updated_at < now() - interval '3 days' THEN interval '1 day' ELSE interval '1 minute' END))
    WHERE d.draft_id IN (
      SELECT draft_id FROM social_launch_drafts
      WHERE published_launch_id IS NULL
        AND ((publication #>> '{postQuantum,worker}' = $1 AND publication #>> '{postQuantum,prepayment,state}' IN ('waiting','paid','refunding'))
          OR publication #>> '{postQuantum,prepayment,state}' = 'refunded')
        AND NOT (publication->'postQuantum' ? 'delivery')
        AND COALESCE((publication->>'nextCheck')::timestamptz, updated_at + interval '1 minute') < now()
      ORDER BY COALESCE((publication->>'nextCheck')::timestamptz, updated_at)
      LIMIT 5 FOR UPDATE SKIP LOCKED
    )
    RETURNING d.account_id AS "accountId", d.draft_id AS "draftId", d.publication, d.body->>'venue' AS venue`, [publisher.terms.worker]),
  { label: "social.launch_prepayment_recovery" });

  for (const draft of rows) {
    try {
      const plan = draft.publication.steps.publish_coin;
      const terms = draft.publication.postQuantum;
      if (!plan || !terms) throw new SocialRouteError("draft_incomplete");
      const signal = AbortSignal.timeout(20_000);
      const fingerprint = plan.plan.deployment_fingerprint;
      const compatible = fingerprint === deploymentFingerprint(deployment);
      const result = await settlePrepayment(context, draft, publisher, signal, async () =>
        compatible && await canPublish(deployment, draft.venue));
      if ("unpaid" in result || "refunded" in result) continue;
      const publication = readPinnedPublication(result.published, terms,
        plan.plan.launchpad_original_package_id, plan.plan.core_original_package_id);
      await deliverPostQuantum(context, signal, draft, { publisher, publication, published: result.published, creator: draft.publication.creator, digest: plan.digest });
    } catch {
      observeMetric("social.launch", { operation: "prepayment_recovery", outcome: "retry" });
    }
  }
}
