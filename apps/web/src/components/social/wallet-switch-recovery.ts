import { shortAddress } from "@blast/core/web/format.ts";
import type { SocialWalletKind } from "@blast/core/web/contracts/me.ts";
import type { ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import type { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { isWalletRejection } from "#web/lib/sui-signing.ts";
import { loadWalletSigner } from "./use-external-wallet-app";

/** Only a known account mismatch or missing provider merits offering unlink. */
export async function connectLinkedWallet(address: string, kind: SocialWalletKind | null) {
  const signer = await loadWalletSigner().catch(() => null);
  if (!signer) return "failed";
  try {
    await signer.suiSigningAccount(address, kind);
    return "ok";
  } catch (cause) {
    if (cause instanceof signer.WalletAccountError) return "unavailable";
    return isWalletRejection(cause) ? "rejected" : "failed";
  }
}

/** Both menus use the shell here so Unlink and Dismiss are separate controls. */
export function showUnavailableWallet(toast: ShowToast, address: string, sameViewer: () => boolean, run: ReturnType<typeof useShellActions>) {
  toast(`Can’t open ${shortAddress(address)} here. Reconnect or unlink it.`, {
    id: "account-switch",
    tone: "error",
    action: {
      label: "Unlink",
      onClick: () => {
        if (sameViewer()) run("openWalletUnlink", address);
      },
    },
  });
}
