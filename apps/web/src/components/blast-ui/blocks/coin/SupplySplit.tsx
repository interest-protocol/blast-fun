import styles from "./SupplySplit.module.css";

export type SupplyPart = Readonly<{
  /** Percent of the supply. */
  percent: number;
  /** A group's hue, or what the part is. */
  tone: "1" | "2" | "3" | "4" | "rest" | "service" | "other" | "none";
}>;

/** A part above zero never disappears. */
const SLIVER = .35;

/** Each part's place on the line, cut off at its end. */
function placed(parts: readonly SupplyPart[]) {
  let at = 0;
  return parts.filter(({ percent }) => percent > 0).map(({ percent, tone }) => {
    const x = Math.min(at, 100);
    at += Math.max(SLIVER, percent);
    return { tone, x, width: Math.min(at, 100) - x };
  });
}

/** The whole supply on one line: who holds which part of it, in the map's own colours. */
export function SupplySplit({ parts }: Readonly<{ parts: readonly SupplyPart[] }>) {
  return <svg className={styles.split} viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
    {placed(parts).map(({ tone, x, width }) => <rect key={tone} x={x} width={width} height="4" className={styles.part} data-tone={tone} />)}
  </svg>;
}

/** A legend square: one part's colour, or the colours of the parts it counts together. */
export function SupplyKey({ tones }: Readonly<{ tones: readonly SupplyPart["tone"][] }>) {
  return <span className={styles.key} aria-hidden="true">
    {tones.map(tone => <span key={tone} className={styles.part} data-tone={tone} />)}
  </span>;
}
