import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";
import type { PurchasePress } from "#web/components/blast-ui/blocks/coin/PurchaseAction.tsx";
import { diagnosticMessage, type ErrorDiagnostic } from "#web/lib/errors.ts";

/** Why Pay is off, in the button's words, and what has to change: the wallet's balance, the sale, or the name itself. */
export type PurchaseBlock = Readonly<{ reason: string; about: "balance" | "sale" | "name" }>;

/** What the button says after a failure: Pay again at the price shown, "Try again", "Check payment", or why Pay is off. */
export type AfterFailure = PurchasePress | PurchaseBlock;

/** Nothing was bought: one sentence with its code for the line above the button, and what the button says. */
export type PurchaseFailure = Readonly<{ error: string; next: AfterFailure }>;

export function purchaseFailure(message: string, diagnostic: ErrorDiagnostic, next: AfterFailure = "retry"): PurchaseFailure {
  return { error: diagnosticMessage(message, diagnostic), next };
}

/** A refusal's sentence, which never repeats the button, and what the button says. */
export type Refusal = Readonly<{ text: string; next: AfterFailure }>;

/** What Pay waits for after a refusal; null when a press can act. */
export function blockedBy(failure: PurchaseFailure | null): PurchaseBlock["about"] | null {
  return failure === null || typeof failure.next === "string" ? null : failure.next.about;
}

/** The form's button after a failure. `recheck` asks again whether Pay can work; a name to change is the form's own field. */
export function failedButton(failure: PurchaseFailure | null, recheck: () => void): Readonly<{ press: PurchasePress; block: ActionBlock | null }> {
  if (failure === null) return { press: "pay", block: null };
  const { next } = failure;
  if (typeof next === "string") return { press: next, block: null };
  return { press: "pay", block: { reason: next.reason, tone: "wrong", ...(next.about !== "name" && { goTo: recheck }) } };
}
