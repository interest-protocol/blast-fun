import { Button } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { diagnosticMessage, PublicError } from "#web/lib/errors.ts";
import type { useActiveWallet } from "./use-active-wallet";

export function PublishingWalletStatus({ identity }: Readonly<{ identity: ReturnType<typeof useActiveWallet> }>) {
  if (identity.isPending || (identity.wallet?.address && !identity.isError)) return null;
  const message = diagnosticMessage("Your publishing wallet couldn’t be verified.", identity.error instanceof PublicError ? identity.error : { code: "wallet_missing" });
  return <p role="status"><DiagnosticText message={message} /> <Button type="button" size="sm" onClick={() => void identity.refetch()}>Retry wallet</Button></p>;
}
