import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";

/** Only public account metadata. Reading a wallet never loads signing code. */
type LinkedAccountLike = Readonly<{
  address?: string;
  chainType?: string;
  connectorType?: string;
  delegated?: boolean;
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

/** Never infer the main wallet from linked-account order or a nullable HD index. */
export function findEmbeddedSuiWallet(
  user: UserWithLinkedAccounts | null,
  verifiedAddress?: string,
): EmbeddedSuiWallet | null {
  const candidates = embeddedSuiAccounts(user);
  const matches = verifiedAddress === undefined ? candidates : candidates.filter(
    (account) => account.address && normalizeSuiAddress(account.address) === normalizeSuiAddress(verifiedAddress),
  );
  const [wallet] = matches;
  if (matches.length !== 1 || !wallet?.address || !wallet.id || wallet.recoveryMethod !== "privy-v2") {
    return null;
  }

  const address = normalizeSuiAddress(wallet.address);
  if (!isValidSuiAddress(address) || /^0x0{64}$/.test(address)) {
    return null;
  }

  return { address, publicKey: wallet.publicKey ?? null };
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
  if (!user || user.id !== target.userId || target.address === target.mainAddress.toLowerCase()) {
    return null;
  }
  const wallet = findEmbeddedSuiWallet(user, target.address);
  if (wallet?.address !== target.address) {
    return null;
  }

  const matches = embeddedSuiAccounts(user).filter((account) => account.id === target.walletId);
  const [owner] = matches;
  if (matches.length !== 1 || owner?.address !== target.address || owner.userCanSign !== true || owner.delegated !== false) {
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
