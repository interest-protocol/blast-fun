import { MoreButton } from "#web/components/blast-ui/kit/MoreButton.tsx";
import { SpinnerRow } from "#web/components/blast-ui/kit/Spinner.tsx";

import { useEndReached } from "./use-end-reached.ts";

export type ListEndProps = Readonly<{
  /** There are rows under the ones on screen. Nothing is drawn when there are not. */
  more: boolean;
  /** How many rows are on screen now: what re-arms the reach, and the one growth each value gets. */
  shown: number;
  /** What the hidden status says while the next rows are on their way ("Loading more coins"). */
  label: string;
  /** The last ask did not arrive, so the reader gets a button rather than a list that stops. */
  failed?: boolean;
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
export function ListEnd({ more, shown, label, failed = false, onMore }: ListEndProps) {
  const end = useEndReached(more && !failed ? onMore : null, shown);
  if (!more) return null;
  if (failed) return <MoreButton label="Try again" onClick={onMore} />;
  return <SpinnerRow label={label} ref={end} />;
}
