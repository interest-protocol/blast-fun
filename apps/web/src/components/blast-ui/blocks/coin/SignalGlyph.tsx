import styles from "./SignalGlyph.module.css";

export type SignalName = "Developer" | "Smart Money" | "Top Traders" | "Large trades";
type Side = "buy" | "sell";

const silhouettes = {
  "Smart Money": "M12 1 23 12 12 23 1 12Z",
  "Top Traders": "M5 2H19V4H23Q23 13 17 13Q16 15 14 16V19H18V22H6V19H10V16Q8 15 7 13Q1 13 1 4H5ZM5 7H4Q4 9 6 10ZM19 7H20Q20 9 18 10Z",
  "Large trades": "M12 2 23 21H1Z",
};

/** One key for the switch, its plotted fills and the inspection panel. */
export function SignalGlyph({ name, side }: Readonly<{ name: SignalName; side: Side }>) {
  const sell = side === "sell";
  if (name === "Developer") return <span aria-hidden="true" className={styles.dev} data-side={side}>Dev<b>{sell ? "↓" : "↑"}</b></span>;
  return <svg className={styles.glyph} data-side={side} aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"
    stroke="var(--card)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
    <path d={silhouettes[name]} fillRule="evenodd" transform={sell && name === "Large trades" ? "rotate(180 12 12)" : undefined} />
    {name !== "Large trades" && <path transform={name === "Top Traders" ? "translate(0 -4)" : undefined}
      d={sell ? "M9 10.5 12 14 15 10.5" : "M9 13.5 12 10 15 13.5"} fill="none" strokeWidth="2.25" />}
  </svg>;
}
