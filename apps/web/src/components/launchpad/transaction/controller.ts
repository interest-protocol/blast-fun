import { beforeTransaction } from "#web/components/social/transaction-delay.ts";
import { accountSwitchSignal } from "#web/components/social/account-selection.ts";
import { inStep, inTurn, NotSent, pressPrice, type TurnNews } from "#web/components/social/trade/trade-turns.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { defineBlastDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";

import {
  initialActionState,
  reduceAction,
  type ActionEvent,
  type ActionPhase,
  type ActionState,
  type FreshReview,
  type PreflightBlockCode,
  type ReconciliationOutcome,
  type SignerKind,
  type SignerSummary,
} from "./action-machine.ts";
import { describeError } from "./errors.ts";
import { reconcileTransaction, signAndSubmitOnce, type ActionLimits } from "./execution.ts";
import { runFreshPreflight, type CompletionExpectation, type LaunchpadActionAdapter, type LaunchpadChain } from "./preflight.ts";
import type { LaunchpadSigner } from "./signer.ts";

/**
 * Where signers come from. `current` must not prompt or initialize anything;
 * only `connect`, called after the user submits and picks a signer, may.
 */
export type SignerSource = Readonly<{
  kinds: readonly SignerKind[];
  current(): LaunchpadSigner | null;
  connect(kind: SignerKind): Promise<LaunchpadSigner>;
}>;

export type ActionController<Input> = Readonly<{
  getState(): ActionState<Input>;
  subscribe(listener: () => void): () => void;
  edit(input: Input): void;
  /** Confirm in the wallet after fresh simulation, or stop at an in-app review by default. */
  submit(options?: Readonly<{ confirmInWallet?: boolean }>): void;
  chooseSigner(kind: SignerKind): void;
  cancel(): void;
  approve(reviewId: string): void;
  recheck(): void;
  acknowledge(): void;
  /**
   * Listens for the read keys to refresh after a transaction completes, with the checkpoint
   * of a successful one (null when it failed).
   */
  onInvalidate(listener: (keys: readonly string[], checkpoint: number | null) => void): () => void;
}>;

type ActionReceipt = Readonly<{
  digest: string;
  status: "confirmed" | "pending" | "failed";
  explorerUrl: string | null;
}>;

export type CaptureReceipt = (signer: LaunchpadSigner) => ((receipt: ActionReceipt) => void) | undefined;

const LEFT = "Your wallet changed. Nothing was sent.";
/** The least time a read of a sent transaction gets, however late it is. */
const READ_MS = 3_000;
const NOT_PREPARED = "Blast could not prepare this transaction. Nothing was sent. Try again.";

/** The phases in which an action uses the wallet's coins, from its build until Sui says how it ended. */
const USING_COINS: ReadonlySet<ActionPhase> = new Set(["preflighting", "signing", "reconciling"]);

function showReceipt(notify: ReturnType<CaptureReceipt>, receipt: ActionReceipt) {
  try {
    notify?.(receipt);
  } catch {
    // Confirmation and invalidations still run if feedback fails.
  }
}

function summary(signer: LaunchpadSigner | null): SignerSummary | null {
  return signer && { kind: signer.kind, address: signer.address, chain: signer.chain };
}

/**
 * Runs one action through the shared machine: connect on action, fresh
 * preflight, review and reconfirmation, one signature per approval, one
 * submission, reconciliation by digest, and read invalidation. Wallet-confirmed
 * submissions sign the freshly simulated bytes without an extra in-app review.
 */
export function createActionController<Input, Fresh>({
  adapter,
  canSubmit,
  chain,
  signers,
  input,
  newReviewId = () => crypto.randomUUID(),
  checkOpen,
  onSigned,
  captureReceipt,
  restart,
  limits,
}: Readonly<{
  adapter: LaunchpadActionAdapter<Input, Fresh>;
  canSubmit?: () => boolean;
  chain: LaunchpadChain;
  signers: SignerSource;
  input: Input;
  newReviewId?: () => string;
  /** Optional: a last check, its turn come and the transaction ready. `NotSent` ends the action with its words. */
  checkOpen?: (address: string, input: Input) => Promise<void>;
  /**
   * Optional: told the signed transaction's digest, its review and the input it was
   * reviewed for, once per signature, after the wallet returns a valid
   * signature and before the transaction is submitted. It is not awaited and
   * a throw is ignored, so it never delays or changes the submission.
   */
  onSigned?: (signed: Readonly<{ digest: string; input: Input; review: FreshReview }>) => void;
  /** Captures feedback at signing, so a receipt can appear after a view unsubscribes. */
  captureReceipt?: CaptureReceipt;
  /**
   * Optional: the input a new action starts from once an action succeeds, so
   * a finished amount is never left in the box or typed into again. Without it
   * the last input stays. Failures and rejections always keep the input.
   */
  restart?: (input: Input) => Input;
  /** Optional: without it, an action waits for as long as its wallet and Sui take. */
  limits?: ActionLimits;
}>): ActionController<Input> {
  const account = accountSwitchSignal;
  let state = initialActionState(input);
  let signer: LaunchpadSigner | null = null;
  let connectedForAttempt: number | null = null;
  let deployment: BlastDeployment | null = null;
  let notifyReceipt: ReturnType<CaptureReceipt>;
  let signedAt = 0;
  // The evidence the last ready review's transaction must show to succeed.
  let completion: CompletionExpectation = adapter.completion;
  const listeners = new Set<() => void>();
  const invalidationListeners = new Set<(keys: readonly string[], checkpoint: number | null) => void>();
  // One entry per started step and attempt; a signature request is never repeated.
  const started = new Set<string>();

  function dispatch(event: ActionEvent<Input>) {
    let next = reduceAction(state, event);
    if (next === state) return;
    if (restart && next.phase === "succeeded" && state.phase !== "succeeded") next = { ...next, input: restart(next.input) };
    state = next;
    for (const listener of listeners) listener();
    run(next);
  }

  function once(step: string, attempt: number): boolean {
    const key = `${step}:${attempt}`;
    if (started.has(key)) return false;
    started.add(key);
    return true;
  }

  async function connect(kind: SignerKind, attempt: number) {
    try {
      signer = await inStep(() => signers.connect(kind), limits?.signMs ?? Infinity);
      connectedForAttempt = attempt + 1;
      dispatch({ type: "signer-connected", attempt, signer: summary(signer)! });
    } catch (error) {
      dispatch({ type: "signer-unavailable", attempt, message: `The signer did not connect: ${describeError(error)}` });
    }
  }

  async function preflight(current: Extract<ActionState<Input>, { phase: "preflighting" }>) {
    // A wallet connection may resolve before React publishes the bridge's current
    // account. Its return value is valid for this first, unsigned review only.
    if (connectedForAttempt !== current.attempt) signer = signers.current();
    connectedForAttempt = null;
    if (!signer) return block(current.attempt, "signer-unavailable", "Connect a wallet, then review again.");
    // A preview alone never waits in line or starts a countdown.
    if (current.purpose === "review") return resolvePreflight(current, signer);
    try {
      await signInTurn(current, signer);
    } catch (error) {
      block(current.attempt, "ineligible", error instanceof NotSent ? error.message : NOT_PREPARED);
    }
  }

  function block(attempt: number, code: PreflightBlockCode, message: string) {
    dispatch({ type: "preflight-resolved", attempt, outcome: { status: "blocked", block: { stage: "signer", code, message: diagnosticMessage(message, { code }), details: [] } } });
  }

  /** Prepares an action once the wallet's trades before it are over, and keeps its place in line until it is over too. */
  async function signInTurn(current: Extract<ActionState<Input>, { phase: "preflighting" }>, signing: LaunchpadSigner) {
    let held: Promise<Input> | undefined;
    const unpriced = new AbortController();
    const hold = async (input: Input) => adapter.hold?.({ client: chain.client, deployment: defineBlastDeployment(chain.manifest), signer: signing, input }) ?? input;
    const tell = (now: TurnNews) => {
      if (now !== "waiting") return;
      held = pressPrice(() => hold(current.input));
      // Without the price of its press it is never sent, so it does not wait either.
      held.catch((error: unknown) => unpriced.abort(error));
    };
    // After a wait the wallet may be another one.
    const stillHere = () => {
      if (held && (account.aborted || canSubmit?.() === false)) throw new NotSent(LEFT);
    };
    await inTurn(signing.address, adapter.spends?.(current.input, signing) ?? null, async () => {
      stillHere();
      // Reprice and simulate after the optional pause.
      const permission = beforeTransaction("Transaction", account);
      if (permission !== true && !await permission) {
        dispatch({ type: "delay-cancelled", attempt: current.attempt });
        return;
      }
      const input = await held ?? current.input;
      // Reading a price takes a moment too, and what follows takes a place at the sponsor.
      stillHere();
      await resolvePreflight({ ...current, input }, signing);
      await doneWithCoins();
    }, tell, unpriced.signal);
  }

  /** Resolves once the action has landed, failed or been given up. */
  function doneWithCoins(): Promise<void> {
    return new Promise((resolve) => {
      const look = () => {
        if (USING_COINS.has(state.phase)) return;
        listeners.delete(look);
        resolve();
      };
      listeners.add(look);
      look();
    });
  }

  async function resolvePreflight(current: Extract<ActionState<Input>, { phase: "preflighting" }>, signer: LaunchpadSigner) {
    const result = await inStep(() => runFreshPreflight({ chain, signer, adapter, input: current.input, reviewId: newReviewId() }), limits?.prepareMs ?? Infinity);
    if (result.outcome.status === "ready") {
      deployment = result.deployment;
      completion = result.completion ?? adapter.completion;
    }
    dispatch({ type: "preflight-resolved", attempt: current.attempt, outcome: result.outcome });
  }

  async function sign(current: Extract<ActionState<Input>, { phase: "signing" }>) {
    const { attempt, review } = current;
    if (checkOpen) {
      try {
        await checkOpen(review.signer.address, current.input);
      } catch (error) {
        dispatch({ type: "signature-failed", attempt, message: error instanceof NotSent ? error.message : NOT_PREPARED });
        return;
      }
    }
    signer = signers.current();
    if (!signer || signer.address !== review.signer.address || signer.chain !== review.signer.chain || signer.kind !== review.signer.kind) {
      dispatch({ type: "signature-failed", attempt, message: "The signing wallet changed. Review the transaction again." });
      return;
    }
    if (review.expiresAtMs !== null && review.expiresAtMs !== undefined && review.expiresAtMs <= Date.now()) {
      dispatch({ type: "signature-failed", attempt, message: "The quote expired. Refresh it and review the transaction again. Nothing was signed." });
      return;
    }
    try {
      notifyReceipt = captureReceipt?.(signer);
    } catch {
      notifyReceipt = undefined;
    }
    const result = await signAndSubmitOnce({
      canSubmit: () => !account.aborted && canSubmit?.() !== false,
      client: chain.client,
      signer,
      review,
      limits,
      onSigned: async (digest) => {
        // Another tab can have sent one while the wallet was open.
        await checkOpen?.(review.signer.address, current.input);
        signedAt = Date.now();
        adapter.sending?.();
        try {
          onSigned?.({ digest, input: current.input, review });
        } catch {
          // The hook is optional; the submission goes ahead.
        }
      },
    });
    switch (result.status) {
      case "rejected":
        return dispatch({ type: "signature-rejected", attempt });
      case "signature-failed":
        return dispatch({ type: "signature-failed", attempt, message: result.message });
      case "submitted":
        return dispatch({ type: "submitted", attempt, digest: result.digest });
      case "unknown":
        dispatch({ type: "submission-unknown", attempt, digest: result.digest, message: result.message });
        return showReceipt(notifyReceipt, { digest: result.digest, status: "pending", explorerUrl: null });
    }
  }

  async function reconcile(current: Extract<ActionState<Input>, { phase: "reconciling" }>) {
    // Reconciling always follows a ready preflight, which records the deployment.
    // Should that ever fail, say so rather than leave the action reconciling.
    const outcome: ReconciliationOutcome = deployment
      ? await reconcileTransaction({ client: chain.client, deployment, digest: current.digest, completion, timeoutMs: limits && Math.max(READ_MS, signedAt + limits.knownMs - Date.now()) })
      : {
          status: "pending",
          reason: "confirmation-pending",
          message: `Blast lost the deployment for transaction ${current.digest}. Check it on Sui before signing again.`,
        };
    const notify = notifyReceipt;
    if (outcome.status !== "pending") notifyReceipt = undefined;
    dispatch({ type: "reconciled", attempt: current.attempt, outcome });
    if (outcome.status === "pending") {
      showReceipt(notify, { digest: current.digest, status: "pending", explorerUrl: null });
      return;
    }
    showReceipt(notify, { digest: current.digest, status: outcome.status === "succeeded" ? "confirmed" : "failed", explorerUrl: outcome.explorerUrl });
    const keys = adapter.affectedReads(current.input);
    const checkpoint = outcome.status === "succeeded" ? outcome.checkpoint : null;
    for (const listener of invalidationListeners) listener(keys, checkpoint);
  }

  function run(current: ActionState<Input>) {
    switch (current.phase) {
      case "connecting":
        if (once("connect", current.attempt)) void connect(current.signerKind, current.attempt);
        return;
      case "preflighting":
        if (once("preflight", current.attempt)) void preflight(current);
        return;
      case "signing":
        if (once("sign", current.attempt)) void sign(current);
        return;
      case "reconciling":
        if (once("reconcile", current.attempt)) void reconcile(current);
        return;
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    edit: (next) => dispatch({ type: "edit", input: next }),
    submit: (options) => dispatch({ type: "submit", signer: summary(signers.current()), confirmInWallet: options?.confirmInWallet }),
    chooseSigner: (kind) => dispatch({ type: "choose-signer", kind }),
    cancel: () => dispatch({ type: "cancel" }),
    approve: (reviewId) => dispatch({ type: "approve", reviewId }),
    recheck: () => dispatch({ type: "recheck" }),
    acknowledge: () => dispatch({ type: "acknowledge" }),
    onInvalidate(listener) {
      invalidationListeners.add(listener);
      return () => invalidationListeners.delete(listener);
    },
  };
}
