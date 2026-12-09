import brandPaths from "@blast/core/modules/mission-control/card-renderer/brand-paths.json" with { type: "json" };

import { HELMET_VIEW_BOX } from "./helmet-art.ts";

export const COIN_POST_QUANTUM_LABEL = "Post-quantum publishing";

export function CoinPostQuantumMark({ size = "md", decorative = false }: Readonly<{ size?: "sm" | "md" | "lg"; decorative?: boolean }>) {
  return (
    <svg
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : COIN_POST_QUANTUM_LABEL}
      className={`coinVerified coinPostQuantum ${size}`}
      role={decorative ? undefined : "img"}
      viewBox={HELMET_VIEW_BOX}
    >
      {decorative ? null : <title>{COIN_POST_QUANTUM_LABEL}</title>}
      <path d={brandPaths.helmet} fillRule="evenodd" />
    </svg>
  );
}
