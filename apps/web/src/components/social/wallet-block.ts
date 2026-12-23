import type { ActionBlock } from "#web/components/blast-ui/kit/MainAction.tsx";

type SigningWallet = Readonly<{ wallet: string | null; walletLoading: boolean; walletError: boolean; retryWallet: () => Promise<unknown> }>;

/** What the main button says when the wallet that signs is not there. Null too while it is still being read. */
export function walletBlock({ wallet, walletLoading, walletError, retryWallet }: SigningWallet): ActionBlock | null {
  if (walletError) return { reason: "Your wallet didn’t load. Try again", fix: () => void retryWallet() };
  return wallet || walletLoading ? null : { reason: "Your Blast wallet isn’t ready yet", tone: "wrong" };
}
