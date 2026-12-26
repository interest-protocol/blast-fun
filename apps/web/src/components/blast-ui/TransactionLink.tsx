"use client";

import { IconButtonLink } from "./kit/IconButton.tsx";
import { KitButtonLink } from "./kit/KitButton.tsx";
import { ExternalIcon } from "./Icons.tsx";
import { useExplorerUrl } from "./use-wallet-explorer.ts";

export function TransactionLink({ href, label = "View transaction" }: Readonly<{ href: string; label?: string }>) {
  return <IconButtonLink aria-label={label} href={href} rel="noopener noreferrer" size="lg" target="_blank" title={label}>
    <ExternalIcon />
  </IconButtonLink>;
}

/** Beside the main action once a transaction lands: opens it on the explorer the trader chose in Settings. */
export function TransactionButton({ digest, size = "xl" }: Readonly<{ digest: string | null; size?: "md" | "xl" }>) {
  const href = useExplorerUrl("tx", digest);
  return href ? <KitButtonLink href={href} rel="noopener noreferrer" size={size} target="_blank">View transaction<ExternalIcon /></KitButtonLink> : null;
}
