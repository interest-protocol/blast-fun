import clsx from "clsx";

export type KeyChipProps = Readonly<{
  /** The key as printed: "L", "/", "?". */
  children: string;
  /**
   * `inline` sits in a row (a tab, a field, a button). `above` and `below`
   * float over an icon button or a segmented control (`.kt-b`, `.kt-b.dn`) and
   * show only on hover after a beat or on keyboard focus.
   */
  placement?: "inline" | "above" | "below";
  /** `.on-action`: white on a pink action (the kit also does this by itself inside a primary `k-btn`). */
  onAction?: boolean;
  /** Layout only (margins). */
  className?: string;
}>;

/**
 * The board's keyboard hint (`.k-key`), desktop only: the kit hides it under
 * 761 px. It is decorative; the control states its shortcut with
 * `aria-keyshortcuts`.
 */
export function KeyChip({
  children,
  placement = "inline",
  onAction = false,
  className,
}: KeyChipProps) {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        "k-key",
        placement !== "inline" && "kt-b",
        placement === "below" && "dn",
        onAction && "on-action",
        className,
      )}
    >
      {children}
    </span>
  );
}
