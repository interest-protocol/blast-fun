import type { QueryClient, QueryKey } from "@tanstack/react-query";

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

/** The failure's line. While the sale is closed, only what became of a payment is worth saying: "Press Pay again" would be wrong. */
export function failureText(failure: PurchaseFailure | null, closed: boolean): string {
  if (failure === null) return "";
  const aboutPaying = failure.next === "pay" || blockedBy(failure) === "balance" || blockedBy(failure) === "sale";
  return closed && aboutPaying ? "" : failure.error;
}

/** Reads a sale again. False when no answer came, as when offline: what stood in the way still does. */
export async function readAgain(queries: QueryClient, queryKey: QueryKey): Promise<boolean> {
  await queries.invalidateQueries({ queryKey, exact: true });
  return queries.getQueryState(queryKey)?.isInvalidated === false;
}

/** The form's button after a failure. `recheck` asks again whether Pay can work; a name to change is the form's own field. */
export function failedButton(failure: PurchaseFailure | null, recheck: () => void): Readonly<{ press: PurchasePress; block: ActionBlock | null }> {
  if (failure === null) return { press: "pay", block: null };
  const { next } = failure;
  if (typeof next === "string") return { press: next, block: null };
  return { press: "pay", block: { reason: next.reason, tone: "wrong", ...(next.about !== "name" && { goTo: recheck }) } };
}
