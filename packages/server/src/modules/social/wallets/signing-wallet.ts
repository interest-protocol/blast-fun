import type { SocialCaller } from "../route-kit/route.ts";

type ListedWallet = Readonly<{ address: string; kind: string }>;

/**
 * The wallet that signs this session's account changes (an unlink with signer `session`): the wallet a wallet
 * session signed in with, or the account's one Blast wallet for an X or Google (Privy) sign-in. Either has already
 * proven it belongs to the account. Null when there is none. To let only the primary wallet sign, narrow it here.
 */
export function signingWallet(caller: SocialCaller, wallets: readonly ListedWallet[]): string | null {
  if (caller.kind === "wallet") return wallets.some((wallet) => wallet.address === caller.address) ? caller.address : null;
  const embedded = wallets.filter((wallet) => wallet.kind === "embedded");
  return embedded.length === 1 ? embedded[0]!.address : null;
}
