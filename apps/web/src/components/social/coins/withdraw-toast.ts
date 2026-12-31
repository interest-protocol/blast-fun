import { toast as sonner } from "sonner";

import { whenViewerLeaves } from "../viewer-left.ts";

/** One toast per withdrawal, by its digest. It names the amount and links to the transaction, so it goes with the viewer whose it is. */
export function withdrawToastId(digest: string): string {
  const id = `withdraw:${digest}`;
  whenViewerLeaves(id, () => sonner.dismiss(id));
  return id;
}

/** The one of a withdrawal that never left, on every form. It says to press again, so it is over once the next one starts. */
export const notSentToastId = (): string => withdrawToastId("not-sent");
