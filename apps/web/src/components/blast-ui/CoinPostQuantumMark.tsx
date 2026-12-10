export const COIN_POST_QUANTUM_LABEL = "Post-quantum publishing";

export function CoinPostQuantumMark({ size = "md", decorative = false }: Readonly<{ size?: "sm" | "md" | "lg"; decorative?: boolean }>) {
  return (
    <svg
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : COIN_POST_QUANTUM_LABEL}
      className={`coinVerified coinPostQuantum ${size}`}
      role={decorative ? undefined : "img"}
      viewBox="0 0 24 24"
    >
      {decorative ? null : <title>{COIN_POST_QUANTUM_LABEL}</title>}
      <g fill="none" stroke="var(--coin-post-quantum)" strokeWidth="1.85">
        <ellipse cx="12" cy="12" rx="10" ry="4.25" />
        <ellipse cx="12" cy="12" rx="10" ry="4.25" transform="rotate(60 12 12)" />
        <ellipse cx="12" cy="12" rx="10" ry="4.25" transform="rotate(-60 12 12)" />
      </g>
      <circle cx="12" cy="12" r="1.7" />
    </svg>
  );
}
