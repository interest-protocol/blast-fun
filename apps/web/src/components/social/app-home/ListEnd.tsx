import { useRankingPaused } from "#web/components/blast-ui/blocks/home/RankingPause.tsx";
import { MoreButton } from "#web/components/blast-ui/kit/MoreButton.tsx";
import { SpinnerRow } from "#web/components/blast-ui/kit/Spinner.tsx";

import styles from "#web/components/blast-ui/blocks/home/HomeRetry.module.css";
import { useEndReached } from "./use-end-reached.ts";

export type ListEndProps = Readonly<{
  /** There are rows under the ones on screen. Nothing is drawn when there are not. */
  more: boolean;
  /** The current page size, which re-arms the reach even when a fetched page has no matching rows. */
  shown: number;
  /** What the hidden status says while the next rows are on their way ("Loading more coins"). */
  label: string;
  /** Keep displaying the loading row without requesting another page. */
  pending?: boolean;
  /** Retry the current read without spending another pagination step. */
  retry?: () => void;
  /** Keep Retry focusable without making a request during a server-directed cooldown. */
  waiting?: boolean;
  onMore: () => void;
}>;

/**
 * The foot of a list that has more rows under it: the ring row, and the rows after it as the reader
 * reaches it (Jose, 2026-12-04: infinite scrolling instead of "Show more", phones first).
 *
 * The button is gone from the ordinary path. It was a thing to find and press at the end of every
 * list, on a screen held in one hand, for rows the page could fetch itself; and it was the only way
 * down, so a reader who did not see it took the first ten coins for the whole list. The ring stays:
 * at the foot of a list it reads as "there is more below", which is the question the button used to
 * answer. It comes back, as "Try again", for the one case the page cannot serve by itself - a read
 * that failed - because a list that quietly stops growing gives the reader nothing to do.
 */
export function ListEnd({ more, shown, label, pending = false, retry, waiting = false, onMore }: ListEndProps) {
  const blocked = pending || waiting;
  const end = useEndReached(more && !blocked && !retry ? onMore : null, shown);
  if (retry) {
    return <MoreButton aria-disabled={blocked || undefined} aria-label={waiting ? "Try again (waiting)" : undefined}
      busy={pending && !waiting} className={styles.delayedSpinner} label="Try again" onClick={blocked ? undefined : retry} />;
  }
  if (!more) return null;
  return <SpinnerRow label={label} ref={end} />;
}

/** A paused Trending list has a fixed length. Re-arm pagination on resume, keeping retry available. */
export function TrendingListEnd(props: ListEndProps) {
  const paused = useRankingPaused();
  return paused && !props.retry ? null : <ListEnd {...props} />;
}
