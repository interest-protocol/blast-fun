import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, PublicError } from "#web/lib/errors.ts";
import type { useActiveWallet } from "./use-active-wallet";

export function PublishingWalletStatus({ identity }: Readonly<{ identity: ReturnType<typeof useActiveWallet> }>) {
  if (identity.isPending || (identity.wallet?.address && !identity.isError)) return null;
  const message = diagnosticMessage("Your publishing wallet couldn’t be verified.", identity.error instanceof PublicError ? identity.error : { code: "wallet_missing" });
  return <p role="status"><DiagnosticText message={message} /> <KitButton size="xs" onClick={() => void identity.refetch()}>Retry wallet</KitButton></p>;
}
