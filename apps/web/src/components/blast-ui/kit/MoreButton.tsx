import clsx from "clsx";
import type { ComponentPropsWithRef } from "react";

import { ChevronDownIcon } from "./icons.tsx";
import { Spinner } from "./Spinner.tsx";

export type MoreButtonProps = Omit<ComponentPropsWithRef<"button">, "children" | "type"> & Readonly<{
  /** The next rows are loading: the chevron turns into the thin ring and the button says so (`aria-busy`). */
  busy?: boolean;
  /** The label, "More" by default. */
  label?: string;
}>;

/**
 * The board's full-width "More" under a list (`.k-more`): a quiet 44 px row with a down chevron,
 * which shows the next rows. While they load it shows the thin ring instead of the chevron.
 */
export function MoreButton({ busy = false, label = "More", className, ...rest }: MoreButtonProps) {
  return (
    <button {...rest} aria-busy={busy || undefined} className={clsx("k-more", className)} type="button">
      {label}
      <ChevronDownIcon />
      <Spinner weight="thin" />
    </button>
  );
}
