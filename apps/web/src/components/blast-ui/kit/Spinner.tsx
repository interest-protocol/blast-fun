import type { Ref } from "react";

/**
 * The one loading ring (`.k-spin`): 16 px, open on a quarter, in the text colour, turning every 0.7 s. A `k-btn`, `k-ib` or
 * `k-more` shows it only while `aria-busy="true"`. It is decorative: the control around it, `LoadingIndicator` or
 * `SpinnerRow` carries the status for assistive tech.
 */
export function Spinner() {
  return (
    <svg
      aria-hidden="true"
      className="k-spin"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth={3}
      viewBox="0 0 24 24"
      width={16}
      height={16}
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
