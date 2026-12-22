import { pnlFigure } from "./pnl-model.ts";
import styles from "./ProfileBoard.module.css";
import { utc } from "./wallet-research.ts";

const DAY = 86_400_000;

/** PnL day by day over the chosen range, around a line at zero. A day with no value leaves a gap. */
export function RecordChart({ daily, start }: Readonly<{ daily: readonly (string | null)[]; start: number }>) {
  const known = daily.flatMap(value => value === null ? [] : [Number(value)]);
  if (known.length < 2) return null;
  const high = Math.max(0, ...known);
  const low = Math.min(0, ...known);
  const x = (index: number) => index * 300 / (daily.length - 1);
  const y = (value: number) => high === low ? 32 : 4 + 56 * (high - value) / (high - low);
  const path = daily.map((value, i) => value === null ? "" : (daily[i - 1] == null ? "M" : "L") + x(i) + " " + y(Number(value))).join(" ");
  const last = daily.at(-1);
  const day = (value: string, index: number) => utc(start + index * DAY).slice(0, 10) + " · " + pnlFigure(value).text;
  return <><svg className={styles.chart} data-tone={last == null ? undefined : pnlFigure(last).tone ?? undefined}
    role="img" aria-label="PnL by day in USD" viewBox="0 0 300 64" preserveAspectRatio="none">
    <path className={styles.chartZero} d={`M0 ${y(0)} H300`} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
    <path d={path} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    {daily.map((value, i) => value === null ? null :
      <rect className={styles.chartDay} key={start + i * DAY} x={Math.max(0, x(i) - 150 / daily.length)} y="0" width={300 / daily.length} height="64">
        <title>{day(value, i)}</title>
      </rect>)}
  </svg>
    <ul aria-label="PnL each day" className="sr-only">{daily.map((value, i) => value === null ? null : <li key={start + i * DAY}>{day(value, i)}</li>)}</ul>
  </>;
}
