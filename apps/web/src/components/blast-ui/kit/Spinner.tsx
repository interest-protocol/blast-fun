import type { Ref } from "react";

/**
 * The board's pending ring (`.k-spin`): an 18 px quarter-open arc in the text colour, turning every 0.7 s.
 *
 * `regular` (2.2 stroke) stands alone, as in a loading row or a quick-buy
 * button; `thin` (1.8 stroke) sits inside a `k-btn`, `k-ib` or `k-more`,
 * which show it only while `aria-busy="true"`. It is decorative: the
 * surrounding control or `SpinnerRow` carries the status for assistive tech.
 */
export function Spinner({ weight = "regular" }: Readonly<{ weight?: "regular" | "thin" }>) {
  return (
    <svg
      aria-hidden="true"
      className="k-spin"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth={weight === "thin" ? 1.8 : 2.2}
      viewBox="0 0 24 24"
    >
      <path d="M12 3a9 9 0 1 0 9 9" />
    </svg>
  );
}

/**
 * The board's "loading more" row (`.k-spinrow`): a centred 52 px band with the ring and a hidden status label.
 * `ref` reaches the row, for a list that reads its next page when the row scrolls into view.
 */
export function SpinnerRow({ label, ref }: Readonly<{ label: string; ref?: Ref<HTMLDivElement> }>) {
  return (
    <div className="k-spinrow" ref={ref} role="status">
      <Spinner />
      <span className="vh">{label}</span>
    </div>
  );
}
