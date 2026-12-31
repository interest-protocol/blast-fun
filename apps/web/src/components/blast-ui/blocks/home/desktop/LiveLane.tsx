"use client";

import { EmptyState } from "../../../EmptyState.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { HomeEmpty } from "../BlastGirlDance.tsx";
import { RankMotion } from "../RankMotion.tsx";
import { TradeLine, type TradeLineModel } from "../TradeLine.tsx";
import { whileRead } from "../while-read.ts";
import { DesktopLane, type ColumnPick } from "./DesktopLane.tsx";
import styles from "./LiveLane.module.css";

/** Trades as they land, in a column of the desktop Home: everyone's, or only those of the people and coins the reader follows. */
export function LiveLane({ pick, rows, following, onFollowing, onRetry, onHold }: Readonly<{
  pick?: ColumnPick;
  /** Null while they load. */
  rows: readonly TradeLineModel[] | null;
  following: boolean;
  onFollowing: (following: boolean) => void;
  /** The read failed and there is nothing to show. */
  onRetry?: () => void;
  /** The list stays as it is while the reader is on it. */
  onHold: (held: boolean) => void;
}>) {
  return <DesktopLane figures={null} lane="live" loading={rows === null && !onRetry} pick={pick}
    empty={onRetry
      ? <EmptyState action={<KitButton onClick={onRetry} size="sm">Retry</KitButton>} compact role="alert" title="Trades did not load" />
      : <HomeEmpty title={following ? "No trades yet from who you follow" : "No trades yet"} />}
    filters={<Seg aria-label="Trades by" className={styles.by} items={[{ value: "all", label: "All" }, { value: "following", label: "Following" }]}
      onValueChange={(value) => onFollowing(value === "following")} size="sm" tight value={following ? "following" : "all"} />}>
    {rows?.length ? <div {...whileRead(onHold)}>
      <RankMotion as="ul" className={styles.trades} group={following ? "following" : "all"} order={rows.map(({ id }) => id).join()}>
        {rows.map((trade) => <li data-list-row={trade.id} key={trade.id}><TradeLine trade={trade} variant="side" /></li>)}
      </RankMotion>
    </div> : null}
  </DesktopLane>;
}
