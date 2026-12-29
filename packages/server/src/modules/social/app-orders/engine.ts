import { observeMetric } from "@blast/core/lib/metrics.ts";
import type { AppApproval, AppSide } from "@blast/core/modules/social/contracts/app-orders.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import type { SocialRequestContext } from "../route-kit/route.ts";
import { DOLLAR_ASSETS, type BuildResult, type BuiltTransaction, type MovePort, type Ports } from "./chains.ts";
import type { PerpEnd } from "./perps/actions.ts";
import { currentSteps, hasEnded, nextStep, orderStatus, stepNow, type StepEvent } from "./machine.ts";
import {
  claimOrder, heldAtoms, insertOrder, insertPerpAccount, insertPerpStop, insertStep, lockAccount, lockOrder, openPerpOrders, payAssetOf, readOrder, rivalsOf, saveOpen, saveStep,
  type Accepted, type OrderRow, type OrderTerms, type PerpAccountRow, type PerpStop, type StepAsk, type StepRow,
} from "./store.ts";

/** How long the phone has to sign, from the first transaction it was given for a step. */
export const SIGN_WINDOW_MS = 120_000;
/** Longer than a look may take, so a server that stopped halfway gives its turn back. */
const LOOK_MS = 15_000;
const LOOK_TIMEOUT_MS = 12_000;
/** Between two looks at one order, by the age of its approval. */
const AGAIN_MS = 1_000;
const AGAIN_LATER_MS = 30_000;
const QUICK_FOR_MS = 180_000;
/** An approved transaction with no result after this shows as `checking`. */
const CHECKING_AFTER_MS = 10_000;

export type EngineDependencies = Readonly<{
  /** A transaction on the primary, as `blast_web`. */
  transaction: SocialRequestContext["transaction"];
  ports: () => Ports;
  now?: () => number;
}>;

export type NewOrder = Readonly<{
  orderId: string;
  accountId: string;
  side: AppSide;
  assetId: string;
  requestDigest: Buffer;
  terms: OrderTerms;
  asks: readonly StepAsk[];
  /** What the wallets hold of every coin the order takes, read just now: two orders never spend the same coins. */
  balances: ReadonlyMap<string, bigint>;
  /** The values of a stop that this order puts on Sui as a hash. */
  stop?: PerpStop | null;
  /** A way out of a venue. An account that waits to be deleted still has it. */
  exit?: boolean;
}>;

const currentStep = (order: OrderRow): StepRow | null => stepNow(order.steps);
/** After this long without an account in a transaction that should have made one, the order goes on without its proof. A stop's account is still looked for (`findAccount`). */
const ACCOUNT_WAIT_MS = 60_000;
/** A take-back waits no longer than this for its venue's word. */
const VENUE_WAIT_MS = 4_000;

/**
 * Orders in motion. The database decides: every change holds the order's row and goes through `nextStep`, so a late,
 * repeated or parallel call changes nothing. Chains are asked outside a transaction, and what they answer counts only if
 * the step is still where it was.
 */
export function createOrderEngine(dependencies: EngineDependencies) {
  const { transaction, ports } = dependencies;
  const now = dependencies.now ?? Date.now;

  type More = Readonly<{ /** An account at a venue that this step made. */ account?: PerpAccountRow | null; allowed?: (social: Social) => Promise<boolean> }>;
  /** Applies one event, and gives a later step the money that arrived. Null when it no longer applies, or `allowed` says no. */
  async function apply(orderId: string, seen: StepRow, event: StepEvent, change: Partial<StepRow> = {}, lookAgainMs = LOOK_MS, { account = null, allowed }: More = {}): Promise<OrderRow | null> {
    return transaction(async (social) => {
      if (allowed && !(await allowed(social))) return null;
      const order = await lockOrder(social, orderId);
      const step = order && currentStep(order);
      if (!order || !step || step.step !== seen.step || step.attempt !== seen.attempt || step.builds !== seen.builds) return null;
      const next = nextStep(step, event);
      if (!next) return null;
      let saved = await saveStep(social, order, { ...next, ...change }, lookAgainMs);
      if (account) await insertPerpAccount(social, order.accountId, account);
      const following = next.state === "done" && next.kind === "move" ? currentStep(saved) : null;
      if (following && change.receivedAtoms != null) {
        saved = await saveStep(social, saved, { ...following, payAtoms: BigInt(following.ask.ownAtoms) + least(change.receivedAtoms, next.payAtoms) }, lookAgainMs);
      }
      if (!saved.open) observeMetric("social.app_order", { outcome: orderStatus(saved.side, saved.steps).state, chain: next.chain });
      return saved;
    }, { label: "social.app_order_step" });
  }

  async function build(order: OrderRow, step: StepRow, signal: AbortSignal): Promise<BuildResult> {
    const { ask } = step;
    const off = { refused: "chain_off" } as const;
    if (ask.kind === "move") {
      const move = moveOf(ports().moves, step);
      return move ? move.build({ sender: ask.sender, recipient: ask.recipient, sendAtoms: step.payAtoms, minArriveAtoms: BigInt(ask.minArriveAtoms) }, signal) : off;
    }
    if (ask.kind === "send") {
      return ports().sends[ask.chain]?.build({ sender: ask.sender, recipient: ask.recipient, assetId: ask.payAssetId, atoms: step.payAtoms }, signal) ?? off;
    }
    if (ask.kind === "perp_trade" || ask.kind === "perp_return" || ask.kind === "perp_take_back") {
      return ports().perps?.build(ask, { orderId: order.orderId, tradeDigest: step.kind === "perp_trade" ? null : order.steps[0]!.transactionId }, signal) ?? off;
    }
    const trade = ask as Extract<StepAsk, { kind: "buy" | "sell" }>;
    return ports().trades[ask.chain]?.build({
      side: trade.kind, assetId: trade.assetId, payAtoms: step.payAtoms, slippageBps: trade.slippageBps, feeBps: trade.feeBps, contractsVersion: trade.contractsVersion,
      sender: trade.sender, minReceiveAtoms: BigInt(trade.minReceiveAtoms),
    }, signal) ?? off;
  }

  /** What the person's other orders do with the coins of this step, since its bytes were built. A step that takes none has no rivals. */
  const rivals = async (social: Social, order: OrderRow, step: StepRow) => step.payAtoms === 0n ? { sending: false, moved: false } : rivalsOf(social, {
    accountId: order.accountId, orderId: order.orderId, payAssetId: step.payAssetId, sinceMs: step.built?.builtAtMs ?? now(), sendingSinceMs: now() - CHECKING_AFTER_MS,
  });

  /** Gives back what unsigned bytes reserved. It ends by itself too, only later. */
  async function release(step: StepRow, built: BuiltTransaction | null = step.built): Promise<void> {
    if (!built) return;
    await ports().chains[step.chain]?.release?.(built).catch(() => observeMetric("social.app_order", { outcome: "release_failed", chain: step.chain }));
  }

  /** Ends a step that nobody signed. */
  async function endUnsigned(order: OrderRow, step: StepRow, event: Extract<StepEvent, { type: "unsigned" | "cancelled" }>, lookAgainMs?: number): Promise<OrderRow | null> {
    const ended = await apply(order.orderId, step, event, {}, lookAgainMs);
    if (ended) await release(step);
    return ended;
  }

  /** Builds the transaction for a step that waits for one, or ends a step nobody signed in time. */
  async function prepare(order: OrderRow, step: StepRow, signal: AbortSignal): Promise<OrderRow | null> {
    // Counted from the moment this step could start, also when no transaction could be built.
    const until = step.signUntilMs ?? order.updatedAtMs + SIGN_WINDOW_MS;
    const builtAtMs = now();
    if (builtAtMs >= until) return endUnsigned(order, step, { type: "unsigned" });
    const { sending, moved } = await transaction((social) => rivals(social, order, step), { label: "social.app_order_rivals" });
    if (step.state === "approve") {
      if (!moved && builtAtMs < step.approveByMs!) return null;
      // First the step lets go of its bytes, so no approval can still use what is given back.
      const waiting = await apply(order.orderId, step, { type: "outdated" });
      if (waiting) await release(step);
      return waiting;
    }
    if (sending) return null;
    const built = await build(order, step, signal);
    if ("refused" in built) return apply(order.orderId, step, { type: "refused", reason: built.refused });
    if (!fits(step, built)) {
      await release(step, built);
      observeMetric("social.app_order", { outcome: "build_mismatch", chain: step.chain });
      return apply(order.orderId, step, { type: "refused", reason: "no_route" });
    }
    const ready = await apply(order.orderId, step, { type: "built" }, {
      built: { ...built, builtAtMs }, builds: step.builds + 1, approveByMs: Math.min(built.approveByMs, until), signUntilMs: until,
    });
    if (!ready) await release(step, built);
    return ready;
  }

  /** Asks the chain what became of an approved transaction. */
  async function settle(order: OrderRow, step: StepRow, signal: AbortSignal): Promise<OrderRow | null> {
    const chain = ports().chains[step.chain];
    if (!chain) return null;
    const outcome = await chain.outcome(step.signed!, step.built!, signal);
    switch (outcome.status) {
      case "landed": {
        const { transactionId } = outcome;
        const perp = step.ask.kind === "perp_trade" ? await landedPerp(order, step, transactionId, signal) : null;
        const later = step.kind === "move" || perp?.result != null;
        return apply(order.orderId, step, { type: "landed", later }, { transactionId, receivedAtoms: later ? null : outcome.receivedAtoms, result: perp?.result ?? null }, LOOK_MS, { account: perp?.account ?? null });
      }
      case "failed": return apply(order.orderId, step, { type: "rejected", reason: "failed_on_chain" }, { transactionId: outcome.transactionId });
      case "never": return apply(order.orderId, step, { type: "rejected", reason: "expired" });
      case "unknown": {
        // It may never have been sent: we could have stopped between writing it down and sending it.
        await chain.send(step.signed!).catch(() => undefined);
        const arrived = step.kind === "move" ? await follow(order, step, signal) : null;
        return arrived ?? (now() - step.approvedAtMs! < CHECKING_AFTER_MS ? null : apply(order.orderId, step, { type: "unknown" }));
      }
    }
  }

  /** The account that this trade's transaction made. */
  async function accountMade(orderId: string, { ask, signed }: StepRow, transactionId: string, signal: AbortSignal): Promise<PerpAccountRow | null> {
    if (ask.kind !== "perp_trade") return null;
    const made = await ports().perps?.made(ask.venue, ask.sender, transactionId, signal);
    return made ? { ...made, venue: ask.venue, orderId, transactionId, ...accountProof(signed!) } : null;
  }

  /** What only the chain knows about a perps trade that landed: the account it made, and from when a request may be taken back. */
  async function landedPerp(order: OrderRow, step: StepRow, transactionId: string, signal: AbortSignal) {
    const perps = ports().perps;
    const { ask, built, approvedAtMs } = step;
    if (!perps || ask.kind !== "perp_trade") throw new Error("A perps trade without a venue.");
    const { venue, action } = ask;
    const needed = order.terms.perp?.setup_needed === true;
    const account = needed ? await accountMade(order.orderId, step, transactionId, signal) : null;
    if (needed && !account) {
      if (now() - approvedAtMs! < ACCOUNT_WAIT_MS) throw new Error("The new account can't be read yet.");
      observeMetric("social.app_order", { outcome: "perp_account_missing", chain: built!.pay.assetId.split(":")[0]! });
    }
    if (!perps.isRequest(venue, action)) return { account, result: null };
    const fromMs = await perps.takeBackFromMs(venue, transactionId, signal);
    if (fromMs === null) throw new Error("The request can't be read yet.");
    return { account, result: { take_back_from_ms: fromMs } };
  }

  /** Looks if the venue ended a request, and ends what the person was doing beside it. */
  async function followRequest(order: OrderRow, signal: AbortSignal): Promise<OrderRow | null> {
    const [trade, ...others] = currentSteps(order.steps);
    if (trade?.ask.kind !== "perp_trade" || trade.state !== "moving") return null;
    const { venue } = trade.ask;
    const takenBack = others.find(({ kind, state }) => kind === "perp_take_back" && state === "done")?.transactionId ?? null;
    const end = await ports().perps?.end(venue, trade.transactionId!, takenBack, signal);
    const ended = end ? await endRequest(order.orderId, end) : null;
    const beside = others.find(({ kind, state }) => kind === "perp_take_back" && state === "approve");
    if (ended && beside) await release(beside);
    return ended;
  }

  const endRequest = (orderId: string, end: PerpEnd) => transaction(async (social) => {
    const order = await lockOrder(social, orderId);
    const [trade, ...others] = currentSteps(order?.steps ?? []);
    if (!order || trade?.ask.kind !== "perp_trade") return null;
    const next = nextStep(trade, end.end === "filled" ? { type: "filled" } : { type: "unfilled", reason: end.end === "taken_back" ? "taken_back" : "venue_expired" });
    if (!next) return null;
    const result = {
      ...trade.result, ...(end.positionId !== null && { position_id: end.positionId }), returned_usd: end.returnedUsd,
      ...(end.closing && order.terms.perp?.closing && { closing: { ...order.terms.perp.closing, ...end.closing } }),
    };
    let saved = await saveStep(social, order, { ...next, result }, 0);
    const beside = others.find((step) => step.kind === "perp_take_back" && !hasEnded(step));
    // The request has ended, so this one can't change anything any more, whatever its transaction does.
    if (beside) saved = await saveStep(social, saved, beside.signed ? { ...beside, state: "failed", reason: "already_filled" } : { ...beside, state: "cancelled" }, 0);
    if (order.side === "perp_close" && end.end === "filled" && end.closing && end.closing.returns_usd !== "0.00") {
      await insertStep(social, orderId, Math.max(...saved.steps.map(({ step }) => step)) + 1, 1, besideOf(trade, "perp_return"));
      saved = await saveOpen(social, (await lockOrder(social, orderId))!, 0);
    }
    if (!saved.open) observeMetric("social.app_order", { outcome: orderStatus(saved.side, saved.steps).state, chain: trade.chain });
    return saved;
  }, { label: "social.app_order_request_end" });

  /** One look at a step on its chain. The order after it, or null when nothing changed. */
  async function look(order: OrderRow, step: StepRow, signal: AbortSignal): Promise<OrderRow | null> {
    if (step.kind === "perp_trade" && step.state === "moving") return followRequest(order, signal);
    if (step.kind === "perp_take_back") return lookAtTakeBack(order, step, signal);
    if (step.state === "waiting" || step.state === "approve") return prepare(order, step, signal);
    return step.state === "moving" ? follow(order, step, signal) : settle(order, step, signal);
  }

  /**
   * The person's own way out asks only its chain. Whether the venue ended the request meanwhile is worth knowing, but a
   * venue that doesn't answer must not hold it up.
   */
  async function lookAtTakeBack(order: OrderRow, step: StepRow, signal: AbortSignal): Promise<OrderRow | null> {
    const own = step.signed ? await settle(order, step, signal) : null;
    if (own && currentSteps(own.steps).find(({ kind }) => kind === "perp_take_back")?.state !== "checking") return own;
    const ended = await answerWithin(followRequest(order, signal), VENUE_WAIT_MS);
    return ended ?? own ?? (step.signed ? null : prepare(order, step, signal));
  }

  async function follow(order: OrderRow, step: StepRow, signal: AbortSignal): Promise<OrderRow | null> {
    const progress = await moveOf(ports().moves, step)?.progress(step.signed!, step.built!, signal);
    if (progress?.status === "arrived") return apply(order.orderId, step, { type: "arrived" }, { receivedAtoms: progress.atoms });
    if (progress?.status === "refunded") return apply(order.orderId, step, { type: "refunded" }, { receivedAtoms: progress.atoms });
    return null;
  }

  /** A few looks in a row, because a result can start the next step. A chain that fails to answer changes nothing. */
  async function run(claimed: OrderRow): Promise<void> {
    const signal = AbortSignal.timeout(LOOK_TIMEOUT_MS);
    let order: OrderRow | null = claimed;
    try {
      for (let looks = 0; looks < 3 && order?.open; looks++) {
        const step: StepRow = currentStep(order)!;
        // Nobody knows yet. Asking again at once cannot help.
        if (looks > 0 && step.state === "checking") break;
        order = await look(order, step, signal);
      }
    } catch {
      observeMetric("social.app_order", { outcome: "look_failed", side: claimed.side });
    }
  }

  /** Brings an order as far as its chains allow now. One caller at a time looks; the others get the order as it stands. */
  async function advance(orderId: string, accountId?: string): Promise<OrderRow | null> {
    const order = await transaction((social) => claimOrder(social, orderId, LOOK_MS, accountId), { label: "social.app_order_claim" });
    if (order) {
      await run(order);
      await rest(orderId);
    }
    return transaction((social) => readOrder(social, orderId, accountId), { label: "social.app_order_read" });
  }

  /** Lets the next look at an order wait as long as its step needs. */
  async function rest(orderId: string): Promise<void> {
    await transaction(async (social) => {
      const order = await lockOrder(social, orderId);
      const step = order?.open ? currentStep(order) : null;
      if (order && step) await saveNextLook(social, order, againMs(step, now()));
    }, { label: "social.app_order_rest" });
  }

  return Object.freeze({
    advance,

    /** Looks again for the account of an order that ended before it could be read. */
    async findAccount(orderId: string): Promise<void> {
      const order = await transaction((social) => readOrder(social, orderId), { label: "social.app_order_read" });
      const [step] = currentSteps(order?.steps ?? []);
      if (!order || !step?.transactionId || !step.signed) return;
      const account = await accountMade(orderId, step, step.transactionId, AbortSignal.timeout(LOOK_TIMEOUT_MS));
      if (account) await transaction((social) => insertPerpAccount(social, order.accountId, account), { label: "social.app_order_account" });
    },

    /** Makes the order, or finds the one this id already made. */
    async create(input: NewOrder): Promise<Readonly<{ order: OrderRow; created: boolean }>> {
      const { created, gave } = await transaction(async (social) => {
        // One at a time for each person: two orders at once would both see the same free dollars.
        if (!(await lockAccount(social, input.accountId))) throw new SocialRouteError("account_deleting");
        const existing = await lockOrder(social, input.orderId);
        if (existing) return { created: sameOrder(existing, input), gave: [] };
        const { rows: [waiting] } = await social.read("SELECT 1 FROM social_account_deletion_waits WHERE account_id = $1", [input.accountId]);
        if (waiting && !input.exit) throw new SocialRouteError("account_deleting");
        const gave = await clearPerpMarket(social, input);
        for (const ask of input.asks) await claimFree(social, input.accountId, ask, input.balances);
        // False when this price already made another order, or another account made this id a moment ago.
        if (!(await insertOrder(social, input))) throw new SocialRouteError("order_conflict");
        for (const [index, ask] of input.asks.entries()) await insertStep(social, input.orderId, index + 1, 1, ask);
        if (input.stop) await insertPerpStop(social, input.orderId, input.accountId, input.stop);
        return { created: true, gave };
      }, { label: "social.app_order_create" });
      await Promise.all(gave.map((step) => release(step)));
      return { order: (await advance(input.orderId, input.accountId))!, created };
    },

    /**
     * Takes the person's approval of one built transaction. It is written down before it is sent, so from here on only the
     * chain ends the step. Repeating it, with a fresh proof too, answers the order as it is.
     */
    async approve(input: Readonly<{ orderId: string; accountId: string; step: number; attempt: number; approval: AppApproval }>): Promise<OrderRow> {
      const order = await transaction((social) => readOrder(social, input.orderId, input.accountId), { label: "social.app_order_read" });
      if (!order) throw new SocialRouteError("not_found");
      const step = order.steps.find((candidate) => candidate.step === input.step && candidate.attempt === input.attempt);
      if (step?.signed) return (await advance(input.orderId, input.accountId))!;
      if (!step || step !== currentStep(order) || step.state !== "approve") throw new SocialRouteError("order_changed");
      if (now() >= step.approveByMs!) {
        await advance(input.orderId, input.accountId);
        throw new SocialRouteError("order_changed");
      }
      const chain = ports().chains[step.chain];
      if (!chain) throw new SocialRouteError("service_unavailable");
      if (input.approval.type !== step.built!.payload.type) throw new SocialRouteError("approval_refused");
      const signed = await chain.sign({
        built: step.built!, approval: input.approval, key: `${input.orderId}:${input.step}:${input.attempt}`,
        wallet: { walletId: step.ask.walletId, address: step.ask.sender },
      });
      if (!signed) throw new SocialRouteError("approval_refused");
      const recorded = await apply(input.orderId, step, { type: "approved" }, { signed, approvedAtMs: now() }, 0, { allowed: async (social) => {
        // Another order may have spent these coins since the bytes were built, or be about to.
        await lockAccount(social, input.accountId);
        const { sending, moved } = await rivals(social, order, step);
        return !sending && !moved;
      } });
      if (recorded) await chain.send(signed).catch(() => observeMetric("social.app_order", { outcome: "send_unanswered", chain: step.chain }));
      else {
        // The same approval twice at once is fine. A step that ended or was built again meanwhile is not.
        const current = await transaction((social) => readOrder(social, input.orderId, input.accountId), { label: "social.app_order_read" });
        if (!current!.steps.some((other) => other.step === step.step && other.attempt === step.attempt && other.signed)) throw new SocialRouteError("order_changed");
      }
      return (await advance(input.orderId, input.accountId))!;
    },

    async cancel(orderId: string, accountId: string): Promise<OrderRow> {
      const order = await transaction((social) => readOrder(social, orderId, accountId), { label: "social.app_order_read" });
      if (!order) throw new SocialRouteError("not_found");
      const step = order.open ? currentStep(order) : null;
      // Cancelled already, or over: the answer says which.
      if (!step) return order;
      const cancelled = await endUnsigned(order, step, { type: "cancelled" }, 0);
      if (cancelled) return cancelled;
      const current = (await transaction((social) => readOrder(social, orderId, accountId), { label: "social.app_order_read" }))!;
      if (!current.open) return current;
      throw new SocialRouteError(currentStep(current)?.signed ? "order_sent" : "order_changed");
    },

    /** Starts the person's own way out of a request that nobody filled. Asked again, it is the same one. */
    async takeBack(orderId: string, accountId: string): Promise<OrderRow> {
      const seen = await advance(orderId, accountId);
      if (!seen) throw new SocialRouteError("not_found");
      await transaction(async (social) => {
        const order = (await lockOrder(social, orderId))!;
        const steps = currentSteps(order.steps);
        const trade = steps[0]!;
        const fromMs = trade.result?.take_back_from_ms;
        if (hasEnded(trade) || !order.open || trade.ask.kind !== "perp_trade") throw new SocialRouteError("order_ended");
        if (trade.state !== "moving" || fromMs === undefined || now() < fromMs) throw new SocialRouteError("take_back_too_early", { extra: { from_ms: fromMs ?? null } });
        const before = steps.find(({ kind }) => kind === "perp_take_back");
        // One that landed has ended the request, and the next look will see it.
        if (before && (!hasEnded(before) || before.state === "done")) return;
        await insertStep(social, orderId, before?.step ?? 2, (before?.attempt ?? 0) + 1, besideOf(trade, "perp_take_back"));
        await saveOpen(social, (await lockOrder(social, orderId))!, 0);
      }, { label: "social.app_order_take_back" });
      return (await advance(orderId, accountId))!;
    },

    /** Buys again with the dollars that arrived. Moves no money. */
    async retry(input: Readonly<{ orderId: string; accountId: string; attempt: number; requestDigest: Buffer; accepted: Accepted; ask: StepAsk & { kind: "buy" }; balanceAtoms: bigint }>): Promise<OrderRow> {
      await transaction(async (social) => {
        if (!(await lockAccount(social, input.accountId))) throw new SocialRouteError("account_deleting");
        const order = await lockOrder(social, input.orderId);
        if (!order || order.accountId !== input.accountId) throw new SocialRouteError("not_found");
        const last = currentSteps(order.steps).at(-1)!;
        if (last.attempt === input.attempt && last.requestDigest?.equals(input.requestDigest)) return;
        if (order.open) throw new SocialRouteError("order_checking");
        if (!orderStatus(order.side, order.steps).canRetry || input.attempt !== last.attempt + 1) throw new SocialRouteError("order_changed");
        const held = await heldAtoms(social, input.accountId, input.ask.payAssetId);
        if (held.atoms + BigInt(input.ask.ownAtoms) > input.balanceAtoms) throw new SocialRouteError("dollars_used");
        await insertStep(social, input.orderId, last.step, input.attempt, input.ask, { accepted: input.accepted, requestDigest: input.requestDigest });
        await saveOpen(social, (await lockOrder(social, input.orderId))!, 0);
      }, { label: "social.app_order_retry" });
      return (await advance(input.orderId, input.accountId))!;
    },
  });
}

export type OrderEngine = ReturnType<typeof createOrderEngine>;

async function saveNextLook(social: Social, order: OrderRow, waitMs: number): Promise<void> {
  await social.write("social_app_orders", "UPDATE social_app_orders SET next_look_at = now() + $2 * interval '1 millisecond' WHERE order_id = $1 AND open", [order.orderId, waitMs]);
}

/** Quick while a person waits for it, slow for what can take hours. */
function againMs(step: StepRow, at: number): number {
  return step.approvedAtMs !== null && at - step.approvedAtMs > QUICK_FOR_MS ? AGAIN_LATER_MS : AGAIN_MS;
}

/** A step that the person takes beside a request or after it: nothing leaves the wallet, and what comes is what the venue has. */
function besideOf({ ask }: StepRow, kind: "perp_return" | "perp_take_back"): StepAsk {
  if (ask.kind !== "perp_trade") throw new Error("Only a perps trade has a step beside it.");
  return { ...ask, kind, plan: {}, ownAtoms: "0", minReceiveAtoms: "0" };
}

/** The bytes and the signature as they were sent. */
function accountProof({ sendable }: NonNullable<StepRow["signed"]>): Pick<PerpAccountRow, "bytes" | "signature"> {
  const { bytes, signature } = JSON.parse(Buffer.from(sendable).toString("utf8")) as { bytes: string; signature: string };
  return { bytes: Buffer.from(bytes, "base64"), signature: Buffer.from(signature, "base64") };
}

function moveOf(moves: readonly MovePort[], step: StepRow): MovePort | undefined {
  return moves.find((move) => move.from === step.chain && move.to === step.toChain);
}

/** More can arrive than left. The person agreed to spend what left. */
const least = (one: bigint, other: bigint) => (one < other ? one : other);

/** A port builds what was asked, or nothing: the last check before the phone sees it. */
function fits(step: StepRow, built: Exclude<BuildResult, { refused: unknown }>): boolean {
  const { ask } = step;
  const minimum = ask.kind === "move" ? BigInt(ask.minArriveAtoms) : ask.kind === "send" ? step.payAtoms : BigInt(ask.minReceiveAtoms);
  const receives = ask.kind === "move" ? DOLLAR_ASSETS[ask.toChain] : ask.kind === "send" ? ask.payAssetId : ask.kind === "buy" ? ask.assetId : DOLLAR_ASSETS[ask.chain];
  return built.pay.assetId === step.payAssetId && built.pay.atoms <= step.payAtoms
    && built.receive.assetId === receives && built.receive.minAtoms >= minimum
    && built.receive.to === (ask.kind === "move" || ask.kind === "send" ? ask.recipient : ask.sender);
}

type Social = Parameters<typeof saveOpen>[0];

/** Refuses when open orders and this step together take more than the wallet holds. */
async function claimFree(social: Social, accountId: string, ask: StepAsk, balances: ReadonlyMap<string, bigint>): Promise<void> {
  const own = BigInt(ask.ownAtoms);
  if (own === 0n) return;
  const assetId = payAssetOf(ask);
  const held = await heldAtoms(social, accountId, assetId);
  if (held.atoms + own <= (balances.get(assetId) ?? 0n)) return;
  throw held.orderId ? new SocialRouteError("order_open", { extra: { order_id: held.orderId } }) : new SocialRouteError("invalid_amount");
}

type PerpTerms = NonNullable<OrderTerms["perp"]>;
const bringsStop = ({ stop_expires_at_ms: until }: PerpTerms) => until !== null;
/** Aftermath takes the approval of Blast's fee once. Parchment takes it with every trade that opens. */
const allowsFeeOnce = ({ venue, allows_fee_bps: allows }: PerpTerms) => venue === "aftermath" && allows !== null;
/** What ends a whole position, or guards it with a stop, also a trade that brings its own. An order that opens one later must not slip in beside it. */
const isEnding = (perp: PerpTerms) => bringsStop(perp) || perp.closing?.share_bps === 10_000;

/**
 * Two orders that each looked right alone: a limit order that opens, placed while a close is on its way, would open the
 * position again later. Two stops, priced before either stood on Sui, would both stay there. And two first trades would
 * make two accounts, or allow Blast's fee twice. An order that nobody signed yet gives way to the new one, and one that is on its way has to end
 * first. Answers the steps that gave way.
 */
async function clearPerpMarket(social: Social, { accountId, terms: { perp }, asks: [ask] }: NewOrder): Promise<readonly StepRow[]> {
  const gave: StepRow[] = [];
  if (!perp || ask?.kind !== "perp_trade") return gave;
  for (const other of await openPerpOrders(social, accountId, perp.venue)) {
    const [trade] = currentSteps(other.steps);
    const before = other.terms.perp;
    if (!before || trade?.ask.kind !== "perp_trade" || hasEnded(trade)) continue;
    const opensLater = (ask.action === "limit_open" && isEnding(before)) || (trade.ask.action === "limit_open" && isEnding(perp));
    const clash = opensLater || (bringsStop(before) && bringsStop(perp));
    if (!(clash && before.market_id === perp.market_id) && !(perp.setup_needed && before.setup_needed) && !(allowsFeeOnce(before) && allowsFeeOnce(perp))) continue;
    if (trade.signed) throw new SocialRouteError("order_open", { extra: { order_id: other.orderId } });
    await saveStep(social, other, nextStep(trade, { type: "cancelled" })!, 0);
    gave.push(trade);
  }
  return gave;
}

/** Null when it fails or takes longer. */
async function answerWithin<Answer>(work: Promise<Answer>, ms: number): Promise<Answer | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([work.catch(() => null), late]).finally(() => clearTimeout(timer));
}

/** The same id with the same request is the same order. Anything else is somebody's mistake. */
function sameOrder(existing: OrderRow, input: NewOrder): false {
  if (existing.accountId !== input.accountId || !existing.requestDigest.equals(input.requestDigest)) throw new SocialRouteError("order_conflict");
  return false;
}
