import styles from "./SignalGlyph.module.css";

export type SignalName = "Developer" | "Smart Money" | "Top Traders" | "Large trades";
type Side = "buy" | "sell" | "both";

/** Category hue and silhouette stay constant. Only the corner arrow changes with the trade. */
function Emblem({ name }: Readonly<{ name: SignalName }>) {
  switch (name) {
    case "Developer":
      return <path d="M5 15h1a8 8 0 0 1 5-7.4V12h1.7V6.8a1 1 0 0 1 1-1h.6a1 1 0 0 1 1 1V12H17V7.6a8 8 0 0 1 5 7.4h1v2a43 43 0 0 1-18 0Z" />;
    case "Smart Money":
      return <path fillRule="evenodd" d="M5 11 9 6h10l4 5-9 10Zm3.3-.7h2.5L12 7.6h-2Zm7.7-2.7 1.2 2.7h2.5L18 7.6Zm-3.5 2.7h3L14 7.4Zm-4 1.5 3.6 4.5-1.4-4.5Zm4 0 1.5 5.3 1.5-5.3Zm4.8 0-1.4 4.5 3.6-4.5Z" />;
    case "Top Traders":
      return <path d="M5 8.5 10 12l4-6.5 4 6.5 5-3.5-2.4 8h-13Zm3 9.7h12v1.9H8Z" />;
    case "Large trades":
      return <path d="M14 12C16 8 19 7 24 7c-1 6-4 8-8 9v4h-4v-4c-4-1-7-3-8-9 5 0 8 1 10 5Z" />;
  }
}

function Arrow({ sell }: Readonly<{ sell?: boolean }>) {
  return <g transform={sell ? "translate(24 23) rotate(180)" : "translate(24 9)"}>
    <circle r="7" fill="var(--card)" />
    <path d="M0 4V-4M-3.5-.5 0-4l3.5 3.5" stroke={sell ? "var(--coin-chart-down)" : "var(--coin-chart-up)"}
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </g>;
}

export function SignalGlyph({ name, side, others }: Readonly<{ name: SignalName; side: Side; others?: readonly SignalName[] }>) {
  return <svg className={styles.glyph} data-signal={name} aria-hidden="true" viewBox="0 0 32 32">
    <circle cx="13" cy="16" r="12" fill="currentColor" stroke="var(--card)" strokeWidth="1.75" />
    <g fill="var(--card)" transform="translate(-.6 4) scale(.91)"><Emblem name={name} /></g>
    {others?.map((group, i) => <circle key={group} className={styles.extra} data-signal={group}
      cx={6 + i * 9} cy="26" r="5" fill="currentColor" stroke="var(--card)" strokeWidth="1.5" />)}
    {side !== "sell" && <Arrow />}
    {side !== "buy" && <Arrow sell />}
  </svg>;
}
