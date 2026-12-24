import type { BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { isValidTransactionDigest, normalizeSuiAddress } from "@mysten/sui/utils";
import { runFreshPreflight, type LaunchpadChain } from "#web/components/launchpad/transaction/preflight.ts";
import type { LaunchpadSigner } from "#web/components/launchpad/transaction/signer.ts";
import { reconcileTransaction } from "#web/components/launchpad/transaction/execution.ts";
import { checkEdit, coinEditAdapter, editCompletion, type CoinEdit, type CoinFields, type EditTarget } from "./coin-edit.ts";
import { signFeeUpdate } from "./pool-fee-split.ts";

export type EditReceipt = Readonly<{ digest: string; after: CoinFields }>;

export function pendingEdit(key: string): EditReceipt | null {
  try {
    const { digest, after } = JSON.parse(window.sessionStorage.getItem(key) ?? "null") ?? {};
    if (typeof digest === "string" && isValidTransactionDigest(digest) &&
        typeof after?.name === "string" && typeof after.description === "string" && typeof after.iconUrl === "string") {
      return { digest, after };
    }
  } catch {
    // Storage is optional. The open form retains its own copy.
  }
  return null;
}

export function recordEdit(key: string, receipt: EditReceipt, settled = false) {
  try {
    if (!settled) window.sessionStorage.setItem(key, JSON.stringify(receipt));
    else if (pendingEdit(key)?.digest === receipt.digest) window.sessionStorage.removeItem(key);
  } catch {
    // The form can still reconcile the digest in memory.
  }
}

type Submission = {
  chain: LaunchpadChain;
  target: EditTarget;
  signer: LaunchpadSigner;
  input: CoinEdit;
  reviewId: string;
  readActive: () => Promise<{ address: string | null; signer: string | null }>;
  current: () => boolean;
  status: (text: string) => void;
  remember: (digest: string) => void;
};

export function confirmCoinEdit(chain: LaunchpadChain, deployment: BlastDeployment, target: EditTarget, { after, digest }: EditReceipt) {
  return reconcileTransaction({ client: chain.client, deployment, digest, completion: editCompletion(deployment, target, after) });
}

export async function submitCoinEdit({ chain, target, signer, input, reviewId, current, readActive, status, remember }: Submission) {
  const prepared = await runFreshPreflight({ chain, signer, input, reviewId, adapter: coinEditAdapter(target) });
  if (prepared.outcome.status === "blocked") return { error: prepared.outcome.block.message };
  const { deployment } = prepared;
  if (!deployment || !prepared.completion) return { error: "Couldn’t verify this deployment." };
  const active = await readActive();
  if (!current() || !active.address || normalizeSuiAddress(active.address) !== signer.address || active.signer !== signer.kind) {
    return { error: "Your active wallet changed. Open Edit again." };
  }
  status("Approve in your wallet");
  const expires = Date.now() + 120_000;
  const { client } = chain;
  const result = await signFeeUpdate({
    client, signer, review: prepared.outcome.review, canSubmit: current, readActive,
    async recheckAuthority() {
      status("Checking ownership");
      const unchanged = await checkEdit({ client, deployment }, target, input.before, signer.address);
      if (!current() || !unchanged || Date.now() >= expires) throw new Error("Coin edit expired");
    },
    onSigned(digest) {
      if (Date.now() >= expires) throw new Error("Coin edit expired");
      remember(digest);
    },
  });
  if (result.status === "rejected") return { error: "Wallet request cancelled. Your changes are still here." };
  if (result.status === "signature-failed") return { error: result.message };
  return { digest: result.digest };
}
