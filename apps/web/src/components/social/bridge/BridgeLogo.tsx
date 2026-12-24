import styles from "./bridge.module.css";

/** A chain's, coin's or wallet's logo: decorative beside its name, and its box stays if the file fails to load. */
export function BridgeLogo({ src, size }: Readonly<{ src: string | null; size: 16 | 24 }>) {
  if (src === null) return <span aria-hidden="true" className={styles.logo} data-size={size} />;
  // Local brand marks, as DexIdentity draws them, and the icon a wallet reports.
  // eslint-disable-next-line @next/next/no-img-element
  return <img key={src} alt="" aria-hidden="true" className={styles.logo} data-size={size} draggable={false} height={size} onError={(event) => { event.currentTarget.style.visibility = "hidden"; }} src={src} width={size} />;
}
