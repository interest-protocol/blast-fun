import clsx from "clsx";

import { MOVE_ARROW, MOVE_SIGN } from "#web/components/blast-ui/blocks/figure/move.ts";
import { Delta } from "#web/components/blast-ui/kit/Delta.tsx";
import { FigurePlaceholder } from "#web/components/blast-ui/kit/Figures.tsx";

import styles from "./profile-board.module.css";
import type { MoneyPill as Pill } from "./profile-pill";

/**
 * The money pill: the figure a trader came to see (Jose, 2026-11-28).
 *
 * Presentational and hook-free, so a fixture can render it to static markup at every width and data
 * case. Its figures come from `moneyPill`, which derives them from the portfolio read the shell has
 * already made and from the lifetime P&L read.
 *
 * **Nothing here collapses.** The total's line and the row of change figures both keep their height
 * whether or not a figure landed, so the tabs below do not move when the read answers (Jose,
 * 2026-12-13: reserve unconditionally, an empty band is fine). A figure still on its way is the kit's
 * same-size placeholder; a figure known to be missing is absent, because a bar that never fills reads
 * as forever loading.
 *
 * Each move carries its arrow and its sign, from the same tables the portfolio bar reads: a trader
 * who cannot tell the up colour from the down colour still reads the direction.
 */
export function MoneyPill({
  pill,
  label = "Portfolio",
  pending = false,
}: Readonly<{
  pill: Pill;
  /** What the figure is, above it. "Portfolio" on one's own profile, the trader's name on another's. */
  label?: string;
  /** The read has not answered yet: the total shows its placeholder rather than nothing. */
  pending?: boolean;
}>) {
  const { total, today, todayUsd, lifetime, empty } = pill;
  return (
    <section aria-label={label} className={clsx("card", styles.pill)}>
      <span className={styles.label}>{label}</span>
      <span className={styles.total}>
        {total === null ? (pending ? <FigurePlaceholder /> : null) : total}
      </span>
      <span className={styles.moves}>
        {today ? (
          <span className={styles.figure}>
            <Delta
              className="num"
              dir={today.dir}
              label={`${today.dir === "flat" ? "flat" : today.dir} ${todayUsd ? `${todayUsd}, ` : ""}${today.text} over 24 hours`}
              text={`${MOVE_ARROW[today.dir]} ${todayUsd ? `${MOVE_SIGN[today.dir]}${todayUsd} · ` : ""}${today.text}`.trimStart()}
            />
            <span className={styles.moveLabel}>24h</span>
          </span>
        ) : null}
        {lifetime ? (
          <span className={styles.figure}>
            <Delta className="num" dir={lifetime.dir} label={`${lifetime.text} on every Blast trade`} text={`${MOVE_ARROW[lifetime.dir]} ${lifetime.text}`.trimStart()} />
            <span className={styles.moveLabel}>All time</span>
          </span>
        ) : null}
        {empty && !today && !lifetime ? <span className={styles.moveLabel}>Nothing here yet</span> : null}
      </span>
    </section>
  );
}
