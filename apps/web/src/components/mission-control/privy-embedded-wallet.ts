import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { isAiWalletId } from "@blast/core/lib/privy-adapter/wallet-role.ts";

/** Only public account metadata. Reading a wallet never loads signing code. */
type LinkedAccountLike = Readonly<{
  address?: string;
  chainType?: string;
  connectorType?: string;
  delegated?: boolean;
  externalId?: string | null;
  id?: string | null;
  imported?: boolean;
  publicKey?: string;
  recoveryMethod?: string;
  type?: string;
  userCanSign?: boolean;
  walletClientType?: string;
}>;

type UserWithLinkedAccounts = Readonly<{
  id?: string;
  linkedAccounts?: readonly LinkedAccountLike[];
}>;

export type EmbeddedSuiWallet = Readonly<{
  address: string;
  publicKey: string | null;
}>;

function embeddedSuiAccounts(user: UserWithLinkedAccounts | null) {
  return user?.linkedAccounts?.filter((account) =>
    account.type === "wallet" && account.chainType === "sui" &&
    account.connectorType === "embedded" && account.walletClientType === "privy" &&
    account.imported === false,
  ) ?? [];
}

/** An ambiguous or still-loading wallet is never a reason to provision a new one. */
export function hasEmbeddedSuiWallet(user: UserWithLinkedAccounts | null) {
  return embeddedSuiAccounts(user).length > 0;
}

function verifiedAccount(
  user: UserWithLinkedAccounts | null,
  verifiedAddress: string,
) {
  if (!verifiedAddress || !isValidSuiAddress(verifiedAddress)) return null;
  const candidates = embeddedSuiAccounts(user);
  const matches = candidates.filter(
    (account) => account.address && normalizeSuiAddress(account.address) === normalizeSuiAddress(verifiedAddress),
  );
  const [wallet] = matches;
  if (matches.length !== 1 || !wallet?.address || !wallet.id || wallet.recoveryMethod !== "privy-v2") {
    return null;
  }

  if (candidates.some((other) => other !== wallet && other.id === wallet.id)) return null;
  const address = normalizeSuiAddress(wallet.address);
  if (/^0x0{64}$/.test(address)) {
    return null;
  }

  return { wallet, address };
}

/** Normal account flows require the primary address verified by Blast, even for one wallet. */
export function findEmbeddedSuiWallet(
  user: UserWithLinkedAccounts | null,
  verifiedAddress: string,
): EmbeddedSuiWallet | null {
  const account = verifiedAccount(user, verifiedAddress);
  if (!account || isAiWalletId(account.wallet.externalId) || account.wallet.userCanSign === false) return null;
  return { address: account.address, publicKey: account.wallet.publicKey ?? null };
}

export type SuiRecoveryTarget = Readonly<{
  userId: string;
  mainAddress: string;
  walletId: string;
  address: string;
}>;

/** Check the current SDK session again at the point where Privy would open its own UI. */
function verifiedRecoveryAddress(
  user: (UserWithLinkedAccounts & { id: string }) | null,
  target: SuiRecoveryTarget,
): string | null {
  if (!user || user.id !== target.userId || !isValidSuiAddress(target.mainAddress) ||
      target.address === normalizeSuiAddress(target.mainAddress)) {
    return null;
  }
  // Only an explicit recovery request supplies the AI wallet ID checked by the server.
  const wallet = verifiedAccount(user, target.address)?.wallet;
  if (!wallet || wallet.id !== target.walletId || wallet.address !== target.address ||
      wallet.userCanSign !== true || wallet.delegated !== false ||
      (wallet.externalId != null && !isAiWalletId(wallet.externalId))) {
    return null;
  }

  return wallet.address;
}

type RecoverySdk = Readonly<{
  activeUserId(): string | undefined;
  refreshUser(): Promise<UserWithLinkedAccounts & { id: string }>;
  exportWallet(options: { address: string; uiOptions: { hideWalletAddress: false } }): Promise<void>;
}>;

/** REST wallet creation can leave the SDK snapshot one wallet behind until this refresh. */
export async function openVerifiedSuiRecovery(target: SuiRecoveryTarget, signal: AbortSignal, sdk: RecoverySdk) {
  signal.throwIfAborted();
  if (sdk.activeUserId() !== target.userId) {
    throw new Error("Session changed");
  }

  const user = await sdk.refreshUser();
  signal.throwIfAborted();
  const address = verifiedRecoveryAddress(user, target);
  if (!address || sdk.activeUserId() !== target.userId) {
    throw new Error("Wallet unavailable");
  }

  await sdk.exportWallet({ address, uiOptions: { hideWalletAddress: false } });
}
