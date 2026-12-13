import clsx from "clsx";
export const COIN_POST_QUANTUM_LABEL = "Post-quantum publishing";

const BADGE_SIZE_PX = { sm: 12, md: 15, lg: 20 };
const BADGE_COLOR = "var(--coin-post-quantum, var(--lp-coin-post-quantum, #6d35c5))";

export function CoinPostQuantumMark({ size = "md", decorative = false }: Readonly<{ size?: "sm" | "md" | "lg"; decorative?: boolean }>) {
  return (
    <svg
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : COIN_POST_QUANTUM_LABEL}
      className={clsx("coinVerified coinPostQuantum", size)}
      fill={BADGE_COLOR}
      height={BADGE_SIZE_PX[size]}
      role={decorative ? undefined : "img"}
      viewBox="0 0 24 24"
      width={BADGE_SIZE_PX[size]}
    >
      {decorative ? null : <title>{COIN_POST_QUANTUM_LABEL}</title>}
      <g fill="none" stroke={BADGE_COLOR} strokeWidth="1.85">
        <ellipse cx="12" cy="12" rx="10" ry="4.25" />
        <ellipse cx="12" cy="12" rx="10" ry="4.25" transform="rotate(60 12 12)" />
        <ellipse cx="12" cy="12" rx="10" ry="4.25" transform="rotate(-60 12 12)" />
      </g>
      <circle cx="12" cy="12" r="1.7" />
    </svg>
  );
}
