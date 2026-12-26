import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { useUpdateWallet } from "@privy-io/react-auth";
import type { PrivyRuntime } from "#web/components/auth/privy-session.ts";
import { linkedAIAccount, type LinkStatus, telegramClient } from "./client.ts";
import { loadPrivyKey, type PrivyKey } from "#web/components/social/coins/load-privy-key.ts";
import { linkedAiWallet } from "./sign-ai-buy.ts";

export function autoOffer(status?: LinkStatus) {
  if (!status?.offlineAuto || "amount" in status.offlineAuto || "maxAmount" in status.offlineAuto) return;
  const { offlineAuto: offer, offlineAutoRemoved: empty, aiWallet } = status;
  if (offer.address === status.address.toLowerCase() || empty === null) return;
  if (aiWallet && aiWallet.address !== offer.address) return;
  if (empty && (empty.walletId !== offer.walletId || empty.address !== offer.address || offer.enabled)) return;
  if (!offer.enabled && !empty) return;
  if (offer.revokeOnly) return offer.enabled ? offer : undefined;
  if (linkedAIAccount(status)?.wallet?.address !== offer.address) return;
  return offer;
}

// Bind the actual button to the full reviewed grant, including private IDs, without putting those IDs in the DOM.
export function signerApproval(status?: LinkStatus) {
  if (!status?.offlineAuto) return;
  const { address, botUsername, grantId, telegramId, linked, aiWallet, offlineAuto } = status;
  const reviewed = [address, botUsername, grantId, telegramId, linked, aiWallet?.address, offlineAuto];
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(reviewed))));
}

type Offer = NonNullable<ReturnType<typeof autoOffer>>;
type SignerSdk = Readonly<{
  user(): PrivyRuntime["user"];
  refreshUser: NonNullable<PrivyRuntime["refreshUser"]>;
  getAccessToken: PrivyRuntime["getAccessToken"];
  updateWallet: ReturnType<typeof useUpdateWallet>["updateWallet"];
}>;

function sameAccount(previous: LinkStatus, next: LinkStatus) {
  return next.linked === previous.linked && next.grantId === previous.grantId && next.telegramId === previous.telegramId &&
    next.botUsername === previous.botUsername && next.address === previous.address;
}

function sameOffer(previous: Offer, next: Offer | undefined): next is Offer {
  return next?.walletId === previous.walletId && next.address === previous.address &&
    next.coinType === previous.coinType && next.signerId === previous.signerId && next.policyId === previous.policyId &&
    next.expiresAtMs === previous.expiresAtMs && next.terms?.repeat === previous.terms?.repeat &&
    next.terms?.maxAmount === previous.terms?.maxAmount &&
    next.terms?.maxFeeBps === previous.terms?.maxFeeBps && next.terms?.slippageBps === previous.terms?.slippageBps &&
    next.terms?.gasBudgetMist === previous.terms?.gasBudgetMist;
}

function verifyWallets(key: PrivyKey, user: PrivyRuntime["user"], userId: string, mainAddress: string, offer: Offer) {
  const wallet = linkedAiWallet(key, user, { userId, mainAddress, address: offer.address });
  const primary = user?.linkedAccounts.filter((item) => item.type === "wallet" && item.address === mainAddress);
  const main = primary?.[0];
  if (primary?.length !== 1 || main?.type !== "wallet" || !main.id || main.id === wallet.id ||
      main.delegated !== false || main.userCanSign !== true || wallet.id !== offer.walletId ||
      (!offer.enabled && wallet.delegated !== false)) {
    throw Error("Wallet changed");
  }
  return main.id;
}

/** The caller supplies only the displayed terms. Privy uses the server-verified target and policy. */
export async function changeSigner(status: LinkStatus, signal: AbortSignal, sdk: SignerSdk): Promise<LinkStatus> {
  const offer = autoOffer(status);
  const userId = sdk.user()?.id;
  if (!offer || !userId) throw Error("Session unavailable");
  const [key, user] = await Promise.all([loadPrivyKey(), sdk.refreshUser()]);
  const primaryId = verifyWallets(key, user, userId, status.address, offer);
  const api = telegramClient(sdk.getAccessToken, signal);

  // Privy replaces the entire signer list. This owner-only GET proves either
  // an empty list or a single exact signer with the reviewed policy.
  const before = await api.status();
  const fresh = autoOffer(before);
  signal.throwIfAborted();
  if (!fresh || signerApproval(status) !== signerApproval(before) ||
      verifyWallets(key, sdk.user(), userId, before.address, fresh) !== primaryId ||
      (!fresh.enabled && fresh.expiresAtMs !== null && Date.now() >= fresh.expiresAtMs)) throw Error("Approval changed");

  if (!fresh.enabled && fresh.supervised && window.location.origin !== "https://dev.blast.fun") {
    throw Error("Supervised setup requires Blast dev");
  }
  const signer = fresh.policyId === null
    ? { signer_id: fresh.signerId }
    : { signer_id: fresh.signerId, override_policy_ids: [fresh.policyId] };
  const signers = fresh.enabled ? [] : [signer];
  // Even a rejected SDK promise may have changed Privy. Never repeat the write.
  await sdk.updateWallet(fresh.walletId, { additional_signers: signers }).catch(() => undefined);
  signal.throwIfAborted();
  const after = await api.status();
  const observed = autoOffer(after);
  // After unlink or expiry there may be no offer. Absence is never proof of removal.
  const removed = offer.enabled && after.offlineAuto === undefined &&
    after.offlineAutoRemoved?.walletId === offer.walletId && after.offlineAutoRemoved.address === offer.address;
  const changed = observed && sameOffer(offer, observed) && observed.enabled !== offer.enabled && !observed.revokeOnly;
  if (sdk.user()?.id !== userId || !sameAccount(status, after) || !(removed || changed)) {
    throw Error("Signer change unconfirmed");
  }
  return after;
}
