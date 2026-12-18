"use client";

import clsx from "clsx";
import { useEffect, useState, type MouseEvent } from "react";

import { IconButton, IconButtonLink } from "../../kit/IconButton.tsx";
import { ExternalIcon, FlagIcon, LinkIcon, TrashIcon } from "../../Icons.tsx";
import styles from "./ThesisActions.module.css";

/** How long a first tap on the bin waits for the second that deletes. */
const ARMED_MS = 4000;

/** Report: a signed-in viewer's tap reports at once; a visitor's is a link to sign-in. */
export type ThesisReport =
  | Readonly<{ onReport: () => void }>
  | Readonly<{ signInHref: string; onSignIn: (event: MouseEvent<HTMLAnchorElement>) => void }>;

/**
 * A thesis's own actions, one quiet icon each, for its last line beside the
 * rocket (Jose, 2026-12-18: no "..." menu, it only adds a step). Copy link,
 * View transaction (opens the explorer) when there is one, then Report on
 * someone else's thesis or Delete on one's own. Delete takes a second tap:
 * the first turns the bin red and renames it; a blur or four seconds cancel.
 */
export function ThesisActions({ onCopyLink, txHref, report, onDelete }: Readonly<{
  onCopyLink: () => void;
  txHref?: string | null;
  report?: ThesisReport;
  onDelete?: () => void;
}>) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), ARMED_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  return (
    <span className={styles.actions}>
      <IconButton aria-label="Copy link to thesis" title="Copy link to thesis" tone="muted" className={styles.icon} onClick={onCopyLink}>
        <LinkIcon />
      </IconButton>
      {txHref ? (
        <IconButtonLink aria-label="View transaction" title="View transaction" tone="muted" className={styles.icon} href={txHref} rel="noopener noreferrer" target="_blank">
          <ExternalIcon />
        </IconButtonLink>
      ) : null}
      {report && "onReport" in report ? (
        <IconButton aria-label="Report thesis" title="Report thesis" tone="muted" className={styles.icon} onClick={report.onReport}>
          <FlagIcon />
        </IconButton>
      ) : null}
      {report && "signInHref" in report ? (
        <IconButtonLink aria-label="Report thesis. Sign in first" title="Report thesis" tone="muted" className={styles.icon} data-gated="sign-in" href={report.signInHref} prefetch={false} onClick={report.onSignIn}>
          <FlagIcon />
        </IconButtonLink>
      ) : null}
      {onDelete ? (
        <IconButton
          aria-label={armed ? "Tap again to delete this thesis" : "Delete this thesis"}
          title={armed ? "Tap again to delete" : "Delete this thesis"}
          tone="muted"
          className={clsx(styles.icon, armed && styles.armed)}
          data-armed={armed || undefined}
          onBlur={() => setArmed(false)}
          onClick={() => {
            setArmed(!armed);
            if (armed) onDelete();
          }}
        >
          <TrashIcon />
        </IconButton>
      ) : null}
    </span>
  );
}
