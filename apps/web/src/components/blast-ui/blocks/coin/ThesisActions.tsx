"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";

import { HoverTip } from "../../kit/HoverTip.tsx";
import { IconButton, IconButtonLink } from "../../kit/IconButton.tsx";
import { ExternalIcon, FlagIcon, LinkIcon, TrashIcon } from "../../Icons.tsx";
import styles from "./ThesisActions.module.css";

/** How long a first tap on the bin waits for the second that deletes. */
const ARMED_MS = 4000;
/** A second tap sooner than this is a double-tap, not a decision, so it does not delete. */
const SETTLE_MS = 400;

/** Report: a signed-in viewer's tap reports at once; a visitor's is a link to sign-in. */
export type ThesisReport =
  | Readonly<{ onReport: () => void }>
  | Readonly<{ signInHref: string; onSignIn: (event: MouseEvent<HTMLAnchorElement>) => void }>;

/** Report: a signed-in viewer's press reports at once; a visitor's goes to sign-in first. */
function ReportAction({ report }: Readonly<{ report: ThesisReport }>) {
  if ("onReport" in report) {
    return (
      <HoverTip say="Report thesis">
        <IconButton aria-label="Report thesis" size="sm" tone="muted" onClick={report.onReport}>
          <FlagIcon />
        </IconButton>
      </HoverTip>
    );
  }
  return (
    <HoverTip say="Report thesis">
      <IconButtonLink aria-label="Report thesis. Sign in first" size="sm" tone="muted" data-gated="sign-in" href={report.signInHref} prefetch={false} onClick={report.onSignIn}>
        <FlagIcon />
      </IconButtonLink>
    </HoverTip>
  );
}

/** Delete: the first press arms the bin (red, renamed, announced); a later second press deletes. */
function DeleteAction({ onDelete }: Readonly<{ onDelete: () => void }>) {
  const [armed, setArmed] = useState(false);
  const armedAt = useRef(0);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), ARMED_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  const press = () => {
    if (!armed) {
      armedAt.current = Date.now();
      setArmed(true);
      return;
    }
    if (Date.now() - armedAt.current < SETTLE_MS) return;
    setArmed(false);
    onDelete();
  };

  return (
    <>
      <HoverTip say={armed ? "Press again to delete" : "Delete this thesis"}>
        <IconButton
          aria-label={armed ? "Press again to delete this thesis" : "Delete this thesis"}
          size="sm"
          tone="muted"
          data-armed={armed || undefined}
          onBlur={() => setArmed(false)}
          onClick={press}
        >
          <TrashIcon className={armed ? styles.armed : undefined} />
        </IconButton>
      </HoverTip>
      <span className="sr-only" role="status">{armed ? "Press again to delete this thesis." : ""}</span>
    </>
  );
}

/**
 * A thesis's own actions, one quiet icon each, for its last line beside the
 * rocket (Jose, 2026-12-18: no "..." menu, it only adds a step). Copy link,
 * View transaction (opens the explorer) when there is one, then Report on
 * someone else's thesis or Delete on one's own. Delete takes a second press:
 * the first turns the bin red, renames it and says so to a screen reader; a
 * blur (where the browser focuses buttons) or four seconds cancel.
 */
export function ThesisActions({ onCopyLink, txHref, report, onDelete }: Readonly<{
  onCopyLink: () => void;
  txHref?: string | null;
  report?: ThesisReport;
  onDelete?: () => void;
}>) {
  return (
    <span className={styles.actions}>
      <HoverTip say="Copy link to thesis">
        <IconButton aria-label="Copy link to thesis" size="sm" tone="muted" onClick={onCopyLink}>
          <LinkIcon />
        </IconButton>
      </HoverTip>
      {txHref ? (
        <HoverTip say="View transaction">
          <IconButtonLink aria-label="View transaction" size="sm" tone="muted" href={txHref} rel="noopener noreferrer" target="_blank">
            <ExternalIcon />
          </IconButtonLink>
        </HoverTip>
      ) : null}
      {report ? <ReportAction report={report} /> : null}
      {onDelete ? <DeleteAction onDelete={onDelete} /> : null}
    </span>
  );
}
