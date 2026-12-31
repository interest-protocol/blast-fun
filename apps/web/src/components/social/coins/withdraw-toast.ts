import { toast as sonner } from "sonner";

import { whenViewerLeaves } from "../viewer-left.ts";

/** One toast per withdrawal, by its digest. It names the amount and links to the transaction, so it goes with the viewer whose it is. */
export function withdrawToastId(digest: string): string {
  const id = `withdraw:${digest}`;
  whenViewerLeaves(id, () => sonner.dismiss(id));
  return id;
}

let starts = 0;

/**
 * Every form calls this as a withdrawal starts, or a check of one. A new one takes away what the last one said that sent
 * nothing. The answer is null until another has started since: then it is this one's number, and its end comes late.
 */
export function withdrawalStarts(isCheck: boolean): () => number | null {
  if (!isCheck) {
    starts += 1;
    sonner.dismiss(withdrawToastId("not-sent"));
  }
  const mine = starts;
  return () => starts === mine ? null : mine;
}

type NotThrough = Readonly<{ status: "failed" | "pending"; message: string; digest?: string | null; cancelled?: boolean }>;

/**
 * The toast of a withdrawal that did not go through, on every form. It can outlive its form, so it never says to press again:
 * by then the button may send another one. `neverSent`: the digest of one that never got there. An `overtaken` one
 * (`withdrawalStarts`) names itself as an earlier one, and leaves what any other one said alone.
 */
export function failedWithdrawal({ status, message, digest, cancelled }: NotThrough, amount: string, neverSent: string | null, overtaken: number | null) {
  const about = overtaken === null ? amount : `Your earlier ${amount}`;
  // It is no longer on its way.
  if (neverSent) sonner.dismiss(withdrawToastId(neverSent));
  const id = digest ?? (overtaken === null ? "not-sent" : neverSent ?? `earlier-${overtaken}`);
  const how = status === "pending" ? "is not confirmed" : "did not go through";
  const [title, sub] = neverSent ? [`${about} was not sent`, "Your coins did not move."] : overtaken === null ? [message] : [`${about} ${how}`, message];
  return [title, {
    id: withdrawToastId(id),
    sub,
    tone: cancelled ? "neutral" as const : "error" as const,
    transaction: digest ? { digest, status: "confirmed" as const } : undefined,
  }] as const;
}
