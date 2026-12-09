import { rememberedWalletName } from "#web/components/sign-in/wallet-sign-in-client.ts";
import type { SocialAccountWallet } from "@blast/core/web/contracts/me.ts";

type WalletAppInput = Pick<SocialAccountWallet, "address" | "kind" | "app">;

/** The app on the account record, else Slush for a Slush wallet. Safe on the server. */
export function recordedWalletApp(wallet: WalletAppInput): string | null {
  return wallet.app ?? (wallet.kind === "slush" ? "Slush" : null);
}

/** The app a wallet was linked with: recorded on the account, else remembered at sign-in, else Slush for a Slush wallet. */
export function walletApp(wallet: WalletAppInput): string | null {
  return wallet.app ?? rememberedWalletName(wallet.address) ?? recordedWalletApp(wallet);
}
