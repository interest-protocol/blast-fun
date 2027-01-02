import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import { TransactionError } from "@mysten/sui/client";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { AGENT_SIGN_REASONS as R } from "#web/components/blast-ui/blocks/agent/agent-sign-copy.ts";
import { SETTLE_DELAYS_MS } from "#web/components/social/poll-settlement.ts";
import { executeOnFullnode, signExactly, type TransactionSigner } from "#web/components/social/sponsored-transaction.ts";

import { readiness, type ChainView, type CheckedAction, type Readiness } from "./owner-action.ts";

export const READINESS: Record<Exclude<Readiness["kind"], "ready">, string> = {
  account: R.account,
  stale: R.stale,
  vault: R.vault,
  alias: R.alias,
};

/** What the review knows so far; each read is pending, failed or answered. */
export type ReviewInput = Readonly<{
  readFailed: boolean;
  aiFailed: boolean;
  main: string | null;
  walletPending: boolean;
  privyWallet: boolean;
  /** The account's AI wallet: undefined until read, null when it has none. */
  aiWallet: string | null | undefined;
  ready: Readiness | null;
}>;

/** The one thing that blocks the press, or null when nothing does. */
export function reviewReason(input: ReviewInput): string | null {
  if (input.readFailed) return R.read;
  if (!input.main) return input.walletPending ? R.wallet : R.noWallet;
  // A wallet session has no Blast account token, so its AI wallet read can only fail.
  if (!input.privyWallet) return R.privy;
  if (input.aiFailed) return R.aiRead;
  if (input.aiWallet === null) return R.noAi;
  if (!input.ready) return R.checking;
  return input.ready.kind === "ready" ? null : READINESS[input.ready.kind];
}

type Wallet = Pick<SocialWallet, "address" | "signer"> | null | undefined;

export type ApproveDeps = Readonly<{
  bytes: Uint8Array;
  checked: CheckedAction;
  /** Main as reviewed; the press goes ahead only if a fresh read still shows it. */
  main: string;
  /** Fresh reads of the active wallet, the AI wallet and the chain. */
  read: () => Promise<readonly [Wallet, string | null, ChainView]>;
  signer: (wallet: NonNullable<Wallet>) => TransactionSigner | null;
  client: () => SuiGrpcClient;
}>;

const CHANGED = "Your wallet changed. Nothing was sent.";
const NOT_READY = "Your Blast wallet is not ready. Reload and try again.";

/**
 * The press's end: an error to show, the send's result, or null when a fresh
 * read no longer allows it, so the review shows the reason from those reads.
 */
export type ApproveResult = Readonly<{ phase: "error"; message: string }> | Readonly<{ phase: "done"; executed: "success" | "failure" | "unknown" }> | null;

/**
 * Everything again at the press, since the active wallet, the AI wallet, the
 * alias set and the epoch may have changed since the review; then sign the
 * exact bytes and send them. Never throws.
 */
export async function approveOwnerAction(deps: ApproveDeps): Promise<ApproveResult> {
  const { bytes, checked, main } = deps;
  try {
    const [fresh, aiWallet, view] = await deps.read();
    const address = fresh?.address ? normalizeSuiAddress(fresh.address) : null;
    const now = address ? readiness(checked, view, address, aiWallet) : null;
    if (now && now.kind !== "ready") return null;
    if (!fresh || address !== main || fresh.signer !== "privy" || !now) return { phase: "error", message: CHANGED };
    const signer = deps.signer(fresh);
    if (!signer) return { phase: "error", message: NOT_READY };
    if (normalizeSuiAddress(signer.address) !== main) return { phase: "error", message: CHANGED };
    const signed = await signExactly(signer, bytes);
    if (signed.status !== "signed") {
      return { phase: "error", message: signed.reason === "rejected" ? "You cancelled. Nothing was sent." : "Your wallet didn’t sign. Nothing was sent." };
    }
    const client = deps.client();
    const sent = await executeOnFullnode(client, bytes, signed.signature);
    const executed = sent.executed === "unknown" ? await landed(client, checked.digest) : sent.executed;
    return { phase: "done", executed };
  } catch {
    return { phase: "error", message: "Couldn’t check your wallet and Sui. Nothing was sent." };
  }
}

/** After an unanswered send: reads the digest a few times, since a lost reply can still land. */
async function landed(client: SuiGrpcClient, digest: string): Promise<"success" | "failure" | "unknown"> {
  for (const delay of [0, ...SETTLE_DELAYS_MS]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const result = await client.core.getTransaction({ digest, include: { effects: true } });
      return result.$kind === "Transaction" ? "success" : "failure";
    } catch (error) {
      if (!(error instanceof TransactionError && error.reason === "notFound")) return "unknown";
    }
  }
  return "unknown";
}
