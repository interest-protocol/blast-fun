import { NO_VALUE } from "@blast/core/web/format.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { CopyControl } from "#web/components/blast-ui/kit/CopyControl.tsx";
import { Delta } from "#web/components/blast-ui/kit/Delta.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";

import styles from "./profile-board.module.css";
import { columnCount, type PositionColumns, type PositionRow } from "./profile-positions";

/**
 * The Positions tab: what the trader holds, largest first.
 *
 * Presentational and hook-free, so a fixture renders it to static markup at every width and data
 * case. The rows and the column set come from `profile-positions.ts`; this file only draws them.
 *
 * **The coin type is shortened on screen and copied in full**, through the shared copy control, which
 * is one button over its icon, label and value with shared hover, focus and feedback.
 */
export function ProfilePositions({
  rows,
  columns,
  shown,
  onShowMore,
}: Readonly<{
  rows: readonly PositionRow[];
  columns: PositionColumns;
  /** How many rows to draw; the rest wait behind "Show more". */
  shown?: number;
  onShowMore?: () => void;
}>) {
  if (rows.length === 0) {
    return (
      <div className={styles.panel}>
        <EmptyState title="No positions yet">Coins you buy show up here, with what you paid and what they are worth.</EmptyState>
      </div>
    );
  }
  const limit = shown ?? rows.length;
  const visible = rows.slice(0, limit);
  const cols = columnCount(columns);
  return (
    <div className={styles.panel}>
      <div aria-hidden="true" className={styles.head} data-cols={cols}>
        <span className={styles.mark} />
        <span className={styles.who}>Coin</span>
        {columns.value ? <span className={styles.value}>Value</span> : null}
        {columns.quantity ? <span>Holding</span> : null}
        {columns.cost ? <span>Cost</span> : null}
        {columns.profit ? <span>P&amp;L</span> : null}
      </div>
      <div className={styles.rows}>
        {visible.map((row) => (
          <PositionLine columns={columns} cols={cols} key={row.key} row={row} />
        ))}
      </div>
      {limit < rows.length && onShowMore ? (
        <div className={styles.more}>
          <button className="k-btn sm" onClick={onShowMore} type="button">
            Show {rows.length - limit} more
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * One position.
 *
 * A figure this row is missing while others have it shows a dash: that is the honest mark for "we do
 * not know this one". A figure no row has does not reach here at all — its column was never drawn
 * (`positionColumns`), so a table of dashes under a heading can never happen.
 */
function PositionLine({ row, columns, cols }: Readonly<{ row: PositionRow; columns: PositionColumns; cols: number }>) {
  return (
    <Link className={styles.row} data-cols={cols} href={row.path}>
      <span className={styles.mark}>
        <CoinMark coin={{ key: row.coinType, coinType: row.coinType, iconUrl: row.iconUrl }} size={28} />
      </span>
      <span className={styles.who}>
        <b className={styles.symbol}>{row.symbol}</b>
        {row.verified ? <CoinVerifiedMark /> : null}
        {row.name ? <span className={styles.name}>{row.name}</span> : null}
        <CopyControl aria-label={`Copy the ${row.symbol} coin type`} done="Coin type copied" value={row.coinType} />
      </span>
      {columns.value ? (
        <span className={styles.value}>{row.value ?? <span aria-label="No value" role="img">{NO_VALUE}</span>}</span>
      ) : null}
      <span className={styles.figures}>
        {columns.quantity ? (
          <span className={styles.figure}>
            <span className={styles.figLabel} data-figure-label="">Holding</span>
            <b className="num">{row.quantity ?? NO_VALUE}</b>
          </span>
        ) : null}
        {columns.cost ? (
          <span className={styles.figure}>
            <span className={styles.figLabel} data-figure-label="">Cost</span>
            <b className="num">{row.cost ?? NO_VALUE}</b>
          </span>
        ) : null}
        {columns.profit ? (
          <span className={styles.figure}>
            <span className={styles.figLabel} data-figure-label="">P&amp;L</span>
            {row.profit ? (
              <Delta dir={row.profit.direction} label={`${row.profit.text} on what they paid`} num text={row.profit.text} />
            ) : (
              <b className="num">{NO_VALUE}</b>
            )}
          </span>
        ) : null}
      </span>
    </Link>
  );
}
