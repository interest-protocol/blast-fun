"use client";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";

import { IconButtonLink } from "./Button";
import { useDevicePrefs } from "./device-prefs.ts";
import { COIN_POST_QUANTUM_LABEL, CoinPostQuantumMark } from "./CoinPostQuantumMark.tsx";

export function CoinPostQuantumLink({ coinName, digest, size, artwork = false }: Readonly<{ coinName: string; digest: string; size?: "sm" | "md" | "lg"; artwork?: boolean }>) {
  const { explorer } = useDevicePrefs();
  const href = explorerTransactionUrl(explorer, digest);
  if (!href) return null;
  const action = `View ${coinName} publication transaction`;
  const label = `${COIN_POST_QUANTUM_LABEL}. ${action}`;
  return (
    <IconButtonLink
      aria-label={label}
      className="coinPostQuantumLink"
      data-artwork={artwork || undefined}
      href={href}
      prefetch={false}
      rel="noopener noreferrer"
      size="xs"
      target="_blank"
      title={action}
      variant={artwork ? "ghost" : "secondary"}
    >
      <span><CoinPostQuantumMark size={size} decorative /></span>
    </IconButtonLink>
  );
}
