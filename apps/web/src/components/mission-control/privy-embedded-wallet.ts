import { isValidSuiAddress, normalizeSuiAddress } from "@mysten/sui/utils";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/** Only public account metadata. Reading a wallet never loads signing code. */
type LinkedAccountLike = Readonly<{
  address?: string;
  chainType?: string;
  connectorType?: string;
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

// Only this pilot account needs the extra check. The public fingerprints select
// the rollout and the expected key. Blast independently verifies ownership.
const pin = process.env.NEXT_PUBLIC_PRIVY_PRIMARY_PIN?.split(".");
const fingerprint = (...values: string[]) => bytesToHex(sha256(utf8ToBytes(JSON.stringify(values))));

export function hasPinnedPrimary(user: UserWithLinkedAccounts | null) {
  return !!user?.id && !!pin && fingerprint("owner", user.id) === pin[0];
}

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

function verifiedAccount(
  user: UserWithLinkedAccounts | null,
  verifiedAddress: string,
) {
  if (!user?.id || pin?.length !== 2 || !isValidSuiAddress(verifiedAddress)) return null;
  const address = normalizeSuiAddress(verifiedAddress);
  const candidates = embeddedSuiAccounts(user);
  const matches = candidates.filter(
    (account) => account.address && normalizeSuiAddress(account.address) === address,
  );
  const [wallet] = matches;
  if (matches.length !== 1 || !wallet?.address || !wallet.id || wallet.recoveryMethod !== "privy-v2") {
    return null;
  }

  if (candidates.some((other) => other !== wallet && other.id === wallet.id)) return null;
  if (/^0x0{64}$/.test(address)) {
    return null;
  }

  if (wallet.externalId?.startsWith("blast_ai_") || wallet.userCanSign === false ||
      fingerprint("primary", user.id, wallet.id, address) !== pin[1]) {
    return null;
  }

  return { address, publicKey: wallet.publicKey ?? null };
}

export function findEmbeddedSuiWallet(
  user: UserWithLinkedAccounts | null,
  verifiedAddress?: string | null,
): EmbeddedSuiWallet | null {
  if (hasPinnedPrimary(user)) {
    return verifiedAddress ? verifiedAccount(user, verifiedAddress) : null;
  }

  const wallet = user?.linkedAccounts?.find(
    (account) =>
      account.type === "wallet" &&
      account.chainType === "sui" &&
      account.connectorType === "embedded" &&
      account.walletClientType === "privy" &&
      account.imported === false &&
      typeof account.id === "string" &&
      account.recoveryMethod === "privy-v2",
  );
  if (!wallet?.address) return null;

  return {
    address: normalizeSuiAddress(wallet.address),
    publicKey: wallet.publicKey ?? null,
  };
}
