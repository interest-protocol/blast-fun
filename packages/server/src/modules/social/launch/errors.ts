/**
 * The launch publishing path's own failures, each with a stable `code` so a
 * log line names the step that refused instead of `"Error"`
 * ([errors](../../../../../../docs/errors.md#backend-convention)).
 *
 * None of these is a published route code: they are server-side guards on a
 * draft, a stored plan or the process's configuration, so the route boundary
 * still answers `service_unavailable`. The `code` is what makes the occurrence
 * traceable; `errorLabel` reports it in place of the class name.
 */
export const LAUNCH_STEP_FAILURES = {
  /** The process has no Sui node, so no step can be built or read. */
  launch_node_unconfigured: "The creation node is not configured.",
  /** The launchpad's deployment or node is missing, so its reads are off. */
  launch_launchpad_unreachable: "The launchpad is not reachable.",
  /** A later step ran against a draft whose stored publication has no first step. */
  launch_publication_missing: "The coin publication is unavailable.",
  /** The stored first step is on chain and failed, so it published no coin. */
  launch_publication_failed: "The coin publication did not succeed.",
  /** The stored first step was built against another launchpad deployment. */
  launch_publication_foreign_deployment: "The coin publication belongs to another deployment.",
  /** The publication's effects gave the launch ticket to someone other than the creator. */
  launch_ticket_not_delivered: "The publication did not deliver the launch ticket to the creator.",
  /** A step after the first was asked for without the coin the first one published. */
  launch_step_coin_missing: "The step needs the published coin.",
  /** Registration needs the `Currency` as the publish's effects named it. */
  launch_step_currency_ref_missing: "Registration needs the currency's receiving reference.",
  /** Creation needs the ticket, the sealed cap and the shared `Currency`. */
  launch_step_creation_refs_missing: "Creation needs the ticket and the shared currency.",
  /** The first step was asked for without a creator fee recipient. */
  launch_step_recipient_missing: "Publication needs a creator fee recipient.",
  /** A routed creation was asked for with settings the hand-built sequence does not copy (an opening round, a partner, a post-quantum fee). */
  launch_step_routing_unsupported: "A routed creation supports only the server's own launch settings.",
} as const satisfies Record<string, string>;

export type LaunchStepFailure = keyof typeof LAUNCH_STEP_FAILURES;

/** A launch publishing failure, named by its `code`. Messages never leave the server. */
export class LaunchStepError extends Error {
  override readonly name = "LaunchStepError";
  readonly code: LaunchStepFailure;

  constructor(code: LaunchStepFailure) {
    super(LAUNCH_STEP_FAILURES[code]);
    this.code = code;
  }
}
