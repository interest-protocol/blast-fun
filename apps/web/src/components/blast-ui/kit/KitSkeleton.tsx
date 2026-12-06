/*
 * The one way Home says "this is coming".
 *
 * Nothing on Home prints the word "Loading". A word has to be read, and then read a second time
 * when the figure the reader actually wanted replaces it. Worse, a line of text is a different
 * height from the rows that replace it, so the page jumps at the moment the reader starts to scan
 * it. A skeleton in the row's own shape asks for no reading, holds the row's height, and shows how
 * much is on its way.
 *
 * The bars are drawn out of `.k-row` itself, so they stand at a real row's height and the rows that
 * arrive land exactly where the skeletons stood.
 */

import type { Ref } from "react";

export type SkeletonRowsProps = Readonly<{
  /** What is being read, for assistive tech: "Trending coins". The bars themselves are decorative. */
  label: string;
  /** How many rows to stand in for: the list's usual screenful, never its maximum. */
  count?: number;
  /** Reaches the block, for a list that reads its next page when the skeleton scrolls into view. */
  ref?: Ref<HTMLDivElement>;
}>;

/** Rows that have not arrived, in the shape of the rows that will replace them. */
export function SkeletonRows({ label, count = 6, ref }: SkeletonRowsProps) {
  return (
    <div aria-busy="true" aria-label={label} className="k-sk-list" ref={ref} role="status">
      <div aria-hidden="true" className="k-sk-visual">
        {Array.from({ length: count }, (_, index) => (
          <div className="k-row" key={index}>
            <span className="k-sk k-sk-tile" />
            <span className="k-row-main">
              <span className="k-sk k-sk-l1" />
              <span className="k-sk k-sk-l2" />
            </span>
            <span className="k-sk k-sk-fig" />
          </div>
        ))}
      </div>
    </div>
  );
}
