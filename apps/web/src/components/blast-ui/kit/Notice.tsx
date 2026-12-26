import clsx from "clsx";
import type { ReactNode } from "react";

import { AlertCircleIcon, CheckIcon } from "../Icons.tsx";
import styles from "./Notice.module.css";

export type NoticeTone = "warn" | "down" | "up";

/**
 * The one line that warns, says what failed or says it worked: the icon and the colour together, then one short
 * sentence. It stands only where someone could lose money, can't undo a choice or gets stuck without it. An
 * outcome that needs no place on the page is a toast; detail is a `KitPopover`.
 */
export function Notice({ tone = "warn", id, role = "note", htmlFor, className, children }: Readonly<{
  tone?: NoticeTone;
  id?: string;
  /** `status` for a line that changes while the reader is on the page, `alert` for a failure they did not cause. */
  role?: "note" | "status" | "alert";
  /** The field it is about: a press on the line puts the cursor there. */
  htmlFor?: string;
  /** Layout only. */
  className?: string;
  children: ReactNode;
}>) {
  const shared = { id, role, className: clsx(styles.notice, className), "data-tone": tone };
  const body = <>{tone === "up" ? <CheckIcon /> : <AlertCircleIcon />}<span>{children}</span></>;
  return htmlFor ? <label {...shared} htmlFor={htmlFor}>{body}</label> : <p {...shared}>{body}</p>;
}
