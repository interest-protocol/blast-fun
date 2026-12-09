"use client";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";

import { IconButtonLink } from "./Button";
import { useDevicePrefs } from "./device-prefs.ts";
import { COIN_POST_QUANTUM_LABEL, CoinPostQuantumMark } from "./CoinPostQuantumMark.tsx";

export function CoinPostQuantumLink({ coinName, digest, size }: Readonly<{ coinName?: string; digest: string; size?: "sm" | "md" | "lg" }>) {
  const { explorer } = useDevicePrefs();
  const href = explorerTransactionUrl(explorer, digest);
  if (!href) return null;
  const action = coinName ? `View ${coinName} publication transaction` : "View coin publication transaction";
  const label = `${COIN_POST_QUANTUM_LABEL}. ${action}`;
  return (
    <IconButtonLink
      aria-label={label}
      className="coinPostQuantumLink"
      href={href}
      prefetch={false}
      rel="noopener noreferrer"
      size="xs"
      target="_blank"
      title={action}
      variant="secondary"
    >
      <span><CoinPostQuantumMark size={size} decorative /></span>
    </IconButtonLink>
  );
}
