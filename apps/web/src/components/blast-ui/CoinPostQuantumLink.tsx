"use client";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";

import { useDevicePrefs } from "./device-prefs.ts";
import { COIN_POST_QUANTUM_LABEL, CoinPostQuantumMark } from "./CoinPostQuantumMark.tsx";
import { RouteLink as Link } from "./NavigationLink.tsx";

/**
 * The helmet beside a coin's name: it opens the publication transaction. It is one of the
 * row's inline glyph controls, so it takes the same box, hit area, hover, press and focus
 * as the copy button and the project links next to it (`.coinPostQuantumLink` in blast-ui.css).
 */
export function CoinPostQuantumLink({ coinName, digest, size }: Readonly<{ coinName: string; digest: string; size?: "sm" | "md" | "lg" }>) {
  const { explorer } = useDevicePrefs();
  const href = explorerTransactionUrl(explorer, digest);
  if (!href) return null;
  const action = `View ${coinName} publication transaction`;
  const label = `${COIN_POST_QUANTUM_LABEL}. ${action}`;
  return (
    <Link
      aria-label={label}
      className="coinPostQuantumLink"
      href={href}
      prefetch={false}
      rel="noopener noreferrer"
      target="_blank"
      title={action}
    >
      <CoinPostQuantumMark size={size} decorative />
    </Link>
  );
}
