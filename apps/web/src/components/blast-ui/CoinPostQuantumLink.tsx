"use client";

import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";

import { IconButtonLink } from "./Button";
import { useDevicePrefs } from "./device-prefs.ts";
import { COIN_POST_QUANTUM_LABEL, CoinPostQuantumMark } from "./CoinPostQuantumMark.tsx";
import { RouteLink as Link } from "./NavigationLink.tsx";

/**
 * The purple atom beside a coin's name: it opens the publication transaction.
 *
 * Inline it is one of the row's glyph controls, so it takes the same box, hit area,
 * hover, press and focus as the copy button and the project links next to it
 * (`.coinPostQuantumLink` in blast-ui.css). `artwork` is the other place it appears:
 * a round badge on a coin's image, which keeps its own surface.
 */
export function CoinPostQuantumLink({ coinName, digest, size, artwork = false }: Readonly<{ coinName: string; digest: string; size?: "sm" | "md" | "lg"; artwork?: boolean }>) {
  const { explorer } = useDevicePrefs();
  const href = explorerTransactionUrl(explorer, digest);
  if (!href) return null;
  const action = `View ${coinName} publication transaction`;
  const label = `${COIN_POST_QUANTUM_LABEL}. ${action}`;
  const open = { "aria-label": label, className: "coinPostQuantumLink", href, prefetch: false, rel: "noopener noreferrer", target: "_blank", title: action } as const;
  if (artwork) {
    return (
      <IconButtonLink {...open} data-artwork="" size="xs" variant="ghost">
        <span><CoinPostQuantumMark size={size} decorative /></span>
      </IconButtonLink>
    );
  }
  return <Link {...open}><CoinPostQuantumMark size={size} decorative /></Link>;
}
