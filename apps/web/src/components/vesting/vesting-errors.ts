/** The review's outcomes, apart from the send path so screens can match them without loading the node client. */

/** Execution stopped before submission; a fresh review can safely replace these bytes. */
export class VestingReviewRequiredError extends Error {}

/** Submission may have reached the network. Only reconcile the original digest. */
export class VestingSubmissionPendingError extends Error {}

/**
 * The trader said no in the wallet: nothing was signed or sent, it is no
 * failure, and the same review may be signed again. Screens check it first
 * and show its calm line as a status, not an alert.
 */
export class WalletRejectedError extends Error {
  constructor(options?: ErrorOptions) {
    super("You rejected it in your wallet. Nothing was sent. Try again when you’re ready.", options);
    this.name = "WalletRejectedError";
  }
}
