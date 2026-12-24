import type { PrivyRuntime } from "#web/components/auth/privy-session.ts";
import { loadPrivyKey } from "#web/components/social/coins/load-privy-key.ts";
import type { BuyView } from "#web/components/blast-ui/TelegramPanel.tsx";
import { linkedAIAccount, type LinkStatus, type ReviewedAiBuy, type telegramClient } from "#web/components/telegram/client.ts";
import { linkedSigner, signReviewedAiBuy } from "#web/components/telegram/sign-ai-buy.ts";

type Client = ReturnType<typeof telegramClient>;
export type OwnerBuy =
  | { phase: "review" | "signing"; review: ReviewedAiBuy; expiresLabel: string }
  | Exclude<BuyView, { quote: unknown }>;

// Only project the visible quote into the shared panel. Keep transaction bytes
// and private wallet identifiers out of presentation props.
export function buyView(buy: OwnerBuy): BuyView {
  if (!("review" in buy)) return buy;
  const { quote, address } = buy.review;
  return { phase: buy.phase, quote, address, expiresLabel: buy.expiresLabel };
}

// A review or receipt requires a fresh verification of the same wallet and grant.
// The server rotates its short-lived projection on this GET, so always await it.
async function refreshOwner(api: Client, status: LinkStatus, receiptOnly = false) {
  const current = await api.status();
  const link = linkedAIAccount(current);
  const authorized = (current.ownerBuyEnabled && current.ownerRecoveryEnabled) ||
    (receiptOnly && current.offlineAuto?.enabled && current.offlineAuto.address === link?.wallet?.address);
  return !!(authorized && link?.wallet &&
    link.grantId === status.grantId && link.telegramId === status.telegramId &&
    current.address === status.address && link.wallet.address === status.aiWallet?.address);
}

export async function readBuyReceipt(api: Client, status: LinkStatus, digest: string) {
  if (!(await refreshOwner(api, status, true))) return null;
  const result = await api.ownerBuyReceipt(digest);
  return result.digest === digest ? result.status : null;
}

// A new server-created wallet may not yet be present in the SDK. Verify both
// the refreshed user and the active session before consuming the single review.
export async function reviewBuy(
  api: Client,
  status: LinkStatus,
  userId: string,
  currentRuntime: () => PrivyRuntime | null,
): Promise<OwnerBuy> {
  const runtime = currentRuntime();
  if (!status.aiWallet || !runtime?.authenticated || runtime.user?.id !== userId || !runtime.refreshUser) {
    return { phase: "stale" };
  }
  const target = { userId, address: status.aiWallet.address, mainAddress: status.address };
  let walletId: string;
  try {
    const key = await loadPrivyKey();
    const wallet = linkedSigner(key, await runtime.refreshUser(), target);
    walletId = wallet.id;
    // Validate the public key locally without granting this preflight a signing callback.
    const signer = key.privySuiSigner(wallet, () => { throw Error("Read only"); });
    if (signer.toSuiAddress() !== target.address) return { phase: "stale" };
    if (!(await refreshOwner(api, status))) return { phase: "unavailable" };
    const active = currentRuntime();
    if (!active?.authenticated) return { phase: "stale" };
    const linked = linkedSigner(key, active.user, target);
    if (linked.id !== walletId || linked.publicKey !== wallet.publicKey) return { phase: "stale" };
  } catch {
    return { phase: "stale" };
  }
  try {
    const review = await api.reviewOwnerBuy();
    if (review.userId !== userId || review.walletId !== walletId || review.mainAddress !== status.address ||
        review.grantId !== status.grantId || review.telegramId !== status.telegramId ||
        review.address !== status.aiWallet?.address) return { phase: "unavailable" };
    if (Date.now() >= review.expiresAtMs) return { phase: "expired" };
    return { phase: "review", review, expiresLabel: new Date(review.expiresAtMs).toLocaleTimeString() };
  } catch {
    return { phase: "unavailable" };
  }
}

export async function approveBuy(
  click: MouseEvent,
  review: ReviewedAiBuy,
  api: Client,
  signal: AbortSignal,
  currentRuntime: () => PrivyRuntime | null,
  submitting: () => void,
): Promise<OwnerBuy> {
  const { id, digest, expiresAtMs } = review;
  let signature: string;
  try {
    const signed = await signReviewedAiBuy(click, review, { signal, currentRuntime });
    if (signal.aborted || signed.digest !== digest || currentRuntime()?.user?.id !== review.userId) {
      return { phase: "refused" };
    }
    signature = signed.signature;
  } catch {
    return { phase: Date.now() >= expiresAtMs ? "expired" : "refused" };
  }

  if (Date.now() >= expiresAtMs) return { phase: "expired" };
  submitting();
  try {
    const result = await api.submitOwnerBuy(id, digest, signature);
    if (result.digest === digest) return { phase: result.status, digest };
  } catch {
    // The server may have broadcast. Never resubmit or replace the reviewed digest.
  }
  return { phase: "unknown", digest };
}
