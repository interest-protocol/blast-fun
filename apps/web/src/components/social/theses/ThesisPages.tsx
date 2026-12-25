"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { UseInfiniteQueryResult } from "@tanstack/react-query";

import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { hasFailed, type FailingRead } from "#web/lib/query/failed-read.ts";

import styles from "./theses.module.css";

/** A list's next page: whether there is one, and how to ask for it. */
type Pages = Pick<UseInfiniteQueryResult, "hasNextPage" | "isFetchingNextPage" | "isFetchNextPageError"> & Readonly<{ fetchNextPage: () => unknown }>;

const thesesIn = (group: HTMLElement | null) => group?.querySelectorAll("article") ?? [];

/**
 * A list of theses, over the button for its next page. A page that lands takes the button's focus to its first thesis,
 * or to the last one shown when it brought none and the button went away. Focus the reader moved stays where it is.
 */
export function ThesisPages({ read, more = "Show more", children }: Readonly<{ read: Pages; more?: string; children: ReactNode }>) {
  const group = useRef<HTMLDivElement>(null);
  const asked = useRef<Readonly<{ shown: number; from: Element | null }> | null>(null);
  useEffect(() => {
    if (read.isFetchingNextPage || !asked.current) return;
    const { shown, from } = asked.current;
    const theses = thesesIn(group.current);
    const thesis = theses[shown] ?? (read.hasNextPage ? undefined : theses[shown - 1]);
    // The page is yet to come, or came empty with more behind it: the button is still there.
    if (!thesis) return;
    asked.current = null;
    if (document.activeElement !== document.body && document.activeElement !== from) return;
    thesis.tabIndex = -1;
    thesis.focus();
  });
  const onMore = () => {
    asked.current = { shown: thesesIn(group.current).length, from: document.activeElement };
    read.fetchNextPage();
  };
  return (
    <div className={styles.group} ref={group}>
      {children}
      {read.hasNextPage ? (
        <KitButton className={styles.more} aria-disabled={read.isFetchingNextPage || undefined} loading={read.isFetchingNextPage} loadingLabel="Loading more theses" onClick={onMore}>
          {read.isFetchNextPageError ? "Try again" : more}
        </KitButton>
      ) : null}
    </div>
  );
}

/** What a coin's theses say about the place of its older ones: under the box, `after` theses or not. */
export type OlderPlace = Readonly<{ after: boolean }>;

/**
 * A coin's theses from before its box, paged: `rows` as the whole tab, or under the box. Under a list that already has
 * rows only its own rows show, never a second loading or empty panel.
 */
export function OlderTheses({ read, rows, under }: Readonly<{
  read: Pages & FailingRead & Readonly<{ isPending: boolean }>;
  rows: ReactNode;
  under?: OlderPlace;
}>) {
  // A page can come back empty with more behind it, so its button does not wait for a row.
  if (rows || read.hasNextPage) return <ThesisPages read={read} more="Show earlier theses">{rows}</ThesisPages>;
  const failed = hasFailed(read);
  if (under?.after) return failed ? <EarlierFailed read={read} /> : null;
  if (failed) return <ThesesUnavailable read={read} />;
  if (read.isPending) return <SkeletonRows count={3} label="Loading theses" />;
  return <EmptyState title="No theses yet" />;
}

function RetryTheses({ read, size }: Readonly<{ read: FailingRead; size?: "sm" }>) {
  return (
    <KitButton aria-disabled={read.isFetching || undefined} loading={read.isFetching} loadingLabel="Loading theses" onClick={() => { read.refetch(); }} size={size}>
      Try again
    </KitButton>
  );
}

export function ThesesUnavailable({ read }: Readonly<{ read: FailingRead }>) {
  return <EmptyState role="alert" title="Theses couldn’t load" action={<RetryTheses read={read} />} />;
}

/** Older theses that could not be read, said under the ones that were. */
function EarlierFailed({ read }: Readonly<{ read: FailingRead }>) {
  return (
    <div className={styles.failed} role="status">
      <span>Couldn’t load earlier theses</span>
      <RetryTheses read={read} size="sm" />
    </div>
  );
}
