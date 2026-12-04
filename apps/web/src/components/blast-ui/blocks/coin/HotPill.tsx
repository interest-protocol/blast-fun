import styles from "./HotPill.module.css";

/**
 * HOT: the coin is getting attention right now — the server's `hot` on the row (enough separate
 * buyers, dollars and trades in the last five minutes, at a pace past the coin's own hour). The
 * flame's three tongues flicker on transforms only, and keep moving under reduced motion
 * (Jose, 2026-12-02: the fire moves).
 */
export function HotPill() {
  return <span className={styles.hot} data-slot="hot-pill">
    <svg aria-hidden="true" className={styles.flame} viewBox="0 0 24 24">
      <path d="M12 2c.6 3.2-1.2 5-2.8 6.8C7.7 10.5 6 12.4 6 15.4A6 6 0 0 0 18 15.4c0-2-.8-3.6-1.8-4.9.1 1.5-.5 2.8-1.6 3.3.5-3.8-.8-7.4-2.6-11.8Z" fill="currentColor" />
      <path className={styles.middle} d="M12 9.5c.3 1.8-.7 2.8-1.6 3.8-.8.9-1.4 1.8-1.4 3.2a3 3 0 0 0 6 0c0-1.3-.5-2.3-1.1-3.1 0 .8-.3 1.4-.8 1.7.2-2-.4-3.8-1.1-5.6Z" fill="#ff8a3d" />
      <path className={styles.core} d="M12 14.2c-.9 1-1.6 1.7-1.6 2.7a1.6 1.6 0 0 0 3.2 0c0-1-.7-1.7-1.6-2.7Z" fill="#ffe08a" />
    </svg>
    HOT
  </span>;
}
