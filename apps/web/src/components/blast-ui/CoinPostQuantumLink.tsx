"use client";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";

import { useDevicePrefs } from "./device-prefs.ts";
import { COIN_POST_QUANTUM_LABEL, CoinPostQuantumMark } from "./CoinPostQuantumMark.tsx";

export function CoinPostQuantumLink({ digest, size }: Readonly<{ digest: string; size?: "sm" | "md" | "lg" }>) {
  const { explorer } = useDevicePrefs();
  const href = explorerTransactionUrl(explorer, digest);
  if (!href) return null;
  const label = `${COIN_POST_QUANTUM_LABEL}. View coin publication transaction`;
  return (
    <a aria-label={label} className="coinPostQuantumLink" href={href} rel="noopener noreferrer" target="_blank" title={label}>
      <CoinPostQuantumMark size={size} decorative />
    </a>
  );
}
