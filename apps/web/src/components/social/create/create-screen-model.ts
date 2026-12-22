import type { SocialMeAccount } from "@blast/core/web/contracts/me.ts";

/** The creator's publishing wallet: the Blast wallet first, then Slush, then any other. */
function publishingWallet(account: SocialMeAccount | null) {
  const wallets = account?.wallets ?? [];
  return wallets.find((wallet) => wallet.kind === "embedded") ?? wallets.find((wallet) => wallet.kind === "slush") ?? wallets[0] ?? null;
}

/** The creator's own wallet for the "You" row: the Blast wallet first, then Slush, then any other. */
export function selfAddressOf(account: SocialMeAccount | null): string | null {
  return publishingWallet(account)?.address ?? null;
}
