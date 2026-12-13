"use client";

import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";

import { IconButtonLink } from "./Button";
import { useDevicePrefs } from "./device-prefs.ts";
import { COIN_POST_QUANTUM_LABEL, CoinPostQuantumMark } from "./CoinPostQuantumMark.tsx";

export function CoinPostQuantumLink({ digest, size }: Readonly<{ digest: string; size?: "sm" | "md" | "lg" }>) {
  const { explorer } = useDevicePrefs();
  const href = explorerTransactionUrl(explorer, digest);
  if (!href) return null;
  const label = `${COIN_POST_QUANTUM_LABEL}. View coin publication transaction`;
  return (
    <IconButtonLink
      aria-label={label}
      className={uiSlots.coinPostQuantumLink}
      href={href}
      prefetch={false}
      rel="noopener noreferrer"
      size="xs"
      target="_blank"
      title="View coin publication transaction"
      variant="secondary"
    >
      <span><CoinPostQuantumMark size={size} decorative /></span>
    </IconButtonLink>
  );
}
