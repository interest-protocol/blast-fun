import clsx from "clsx";
import type { ReactNode } from "react";

import { DiagnosticText } from "./DiagnosticText.tsx";
import { ListIcon } from "./Icons.tsx";
import styles from "./EmptyState.module.css";

function defaultIcon(role?: "alert" | "status", timing?: "pending" | "settled", page?: boolean, row?: boolean) {
  if (role === "alert" || timing === "pending" || page || row) return null;
  return <ListIcon />;
}

/**
 * The one empty, not-found and read-failure message (System board): a short
 * title, an optional sentence and the next useful action, centred in a quiet
 * tonal box. `framed` puts it on its own card when nothing else frames it.
 * `page` is the same message at page size, for a screen that is nothing but
 * this message. A slot's action is one `size="sm"` Button; a page may offer
 * two, since a reader who landed nowhere has more than one useful move. Show
 * it only after a successful read confirms there is nothing (or the read
 * failed), never while loading.
 */
export function EmptyState({
  title,
  children,
  action,
  illustration,
  icon,
  framed = false,
  page = false,
  row = false,
  role,
  heading,
  listEmpty = false,
  className,
  timing,
}: Readonly<{
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  /** Optional decorative artwork above the title. */
  illustration?: ReactNode;
  /** A small subject cue for a list, picker or panel. */
  icon?: ReactNode;
  framed?: boolean;
  /** The message is the whole screen (a 404, a failed load), not a slot inside one. */
  page?: boolean;
  /** One line beside other rows (a short list, a panel, a form): the words, then the action at the end. */
  row?: boolean;
  /** @deprecated Every message has this size now. Leaves once the trade and presale pages stop passing it. */
  compact?: boolean;
  /** `alert` for a failure the person did not ask about; `status` for a result they did. */
  role?: "alert" | "status";
  /** Render the title as this heading level when the message is the page's (or a section's) heading, e.g. a not-found page. */
  heading?: 1 | 2 | 3;
  /** It stands in for a list's rows (empty or failed): the list drops its toolbar, and Home hides the section while lists are late. */
  listEmpty?: boolean;
  className?: string;
  timing?: "pending" | "settled";
}>) {
  const Title = heading ? (`h${heading}` as const) : "p";
  const cue = icon === undefined ? defaultIcon(role, timing, page, row) : icon;
  return (
    <div className={clsx(styles.empty, row && styles.row, page && styles.page, framed && "card", className)} data-empty-state="" data-list-empty={listEmpty ? "" : undefined} data-timing-state={timing} role={role}>
      {illustration ?? (cue ? <span aria-hidden="true" className={styles.icon}>{cue}</span> : null)}
      <Title className={styles.title}>{typeof title === "string" ? <DiagnosticText message={title} /> : title}</Title>
      {children ? <p className={styles.body}>{typeof children === "string" ? <DiagnosticText message={children} /> : children}</p> : null}
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
