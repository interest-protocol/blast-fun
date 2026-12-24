import styles from "./Leaderboard.module.css";

/** The class for a gain, a loss or an amount nobody knows. */
export function tone(value: string | null) {
  if (value === null) return styles.unknown;
  const n = Number(value);
  return n > 0 ? styles.gain : n < 0 ? styles.loss : undefined;
}
