import { ZodError } from "@blast/core/lib/zod.ts";

import { WalletRejectedError } from "./vesting-errors.ts";

/**
 * Keep asynchronous wallet failures in the review that initiated them. A no in
 * the wallet goes to `onCancelled` when given: a calm status, not an error.
 */
export async function reportVestingAction(
  work: () => Promise<void>,
  onError: (message: string) => void,
  onSettled?: () => void,
  onCancelled?: (message: string) => void,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (error instanceof WalletRejectedError && onCancelled) onCancelled(error.message);
    else if (error instanceof ZodError) {
      const issue = error.issues[0];
      onError(
        `Check ${issue?.path.join(" ") || "the schedule"}: ${issue?.message || "invalid value"}`,
      );
    } else
      onError(
        error instanceof Error
          ? error.message
          : "Unable to complete the vesting transaction.",
      );
  } finally {
    onSettled?.();
  }
}
