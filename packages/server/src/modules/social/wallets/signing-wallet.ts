import type { SocialCaller } from "../route-kit/route.ts";

type ListedWallet = Readonly<{ address: string; kind: string }>;

/**
 * The account's main wallet: its one Blast wallet, or, for an account without one, the wallet it signs in with
 * (`social_accounts.sui_address`, `accountAddress` here). Null when the account has neither.
 */
export function mainWallet(wallets: readonly ListedWallet[], accountAddress: string | null): string | null {
  const embedded = wallets.filter((wallet) => wallet.kind === "embedded");
  if (embedded.length > 0) return embedded.length === 1 ? embedded[0]!.address : null;
  return accountAddress && wallets.some((wallet) => wallet.address === accountAddress) ? accountAddress : null;
}

/**
 * The wallet that signs this session's account changes (an unlink with signer `session`). Only the main wallet
 * signs (Jose, 2026-12-17): the Blast wallet for an X or Google (Privy) sign-in, or a wallet session's own wallet
 * when that wallet is the main one. Null when this session did not sign in with the main wallet. A Privy sign-in is
 * trusted with the account's one Blast wallet; were it not the DID that holds it, its signature simply fails.
 */
export function signingWallet(caller: SocialCaller, wallets: readonly ListedWallet[], accountAddress: string | null): string | null {
  const main = mainWallet(wallets, accountAddress);
  if (!main) return null;
  if (caller.kind === "wallet") return caller.address === main ? main : null;
  return wallets.some((wallet) => wallet.address === main && wallet.kind === "embedded") ? main : null;
}
