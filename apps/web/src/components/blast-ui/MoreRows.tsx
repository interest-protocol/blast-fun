"use client";

import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { use } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { RowKeys } from "#web/components/blast-ui/row-keys.ts";
import { useEndReached } from "#web/lib/use-end-reached.ts";

type Paged = Pick<UseInfiniteQueryResult, "isFetching" | "isFetchingNextPage" | "isFetchNextPageError"> & Readonly<{
  data?: Readonly<{ pages: readonly unknown[] }>;
  fetchNextPage: (options: { cancelRefetch: false }) => Promise<unknown>;
}>;

/** What a reader does to go on without waiting for the new rows. */
const MOVES = ["keydown", "pointerdown", "touchmove", "wheel"] as const;
/** Long enough for a long list to measure itself and draw its new rows. */
const DRAW_FRAMES = 10;

const nextFrame = () => new Promise(resolve => { window.requestAnimationFrame(resolve); });

/** Brings more rows, then puts the keyboard on the first new one: the button may leave with the last page. A reader who moved on keeps their place. */
async function bringRows(button: HTMLElement, keys: () => readonly string[], onMore: () => unknown) {
  const list = button.closest('[data-slot="data-list"]');
  if (!list || document.activeElement !== button) {
    await onMore();
    return;
  }
  const before = new Set(keys());
  const moved = new AbortController();
  const { signal } = moved;
  for (const move of MOVES) window.addEventListener(move, () => moved.abort(), { capture: true, passive: true, signal });
  await onMore();
  for (let frame = 0; frame < DRAW_FRAMES && !signal.aborted; frame += 1) {
    await nextFrame();
    const added = keys().findIndex(key => !before.has(key));
    // A second frame without one: the press brought nothing, so the keyboard stays on the button.
    if (added < 0 && frame > 0) break;
    const target = list.querySelector<HTMLElement>(`[data-item-index="${added}"] :is(a, button)`);
    if (target && !signal.aborted) {
      target.focus({ preventScroll: true });
      break;
    }
  }
  moved.abort();
}

type MoreButtonProps = Readonly<{
  /** Brings the rows. What it returns is waited for. */
  onMore: () => unknown;
  loading?: boolean;
  disabled?: boolean;
  /** The last try failed. */
  failed?: boolean;
}>;

/** The press under a list's last row that brings more of them. */
export function MoreButton({ onMore, loading = false, disabled = false, failed = false }: MoreButtonProps) {
  const keys = use(RowKeys);
  // `aria-disabled` keeps the focus on the button while it waits.
  return <KitButton size="sm" variant="line" loading={loading} loadingLabel="Loading more" aria-disabled={disabled}
    onClick={event => void bringRows(event.currentTarget, () => keys?.current() ?? [], onMore)}>{failed ? "Try again" : "Show more"}</KitButton>;
}

/** The rows after a list: read as its end comes near, or on a press when a search leaves nothing to scroll. */
export function MoreRows({ query, onGrow }: Readonly<{ query: Paged; onGrow?: () => void }>) {
  const { isFetching, isFetchingNextPage, isFetchNextPageError: failed } = query;
  const grow = () => {
    onGrow?.();
    return query.fetchNextPage({ cancelRefetch: false });
  };
  const marker = useEndReached(isFetching || failed ? null : () => void grow(), query.data?.pages.length ?? 0, 480, undefined, true);
  return <div ref={marker}>
    <MoreButton disabled={isFetching} failed={failed} loading={isFetchingNextPage} onMore={grow} />
  </div>;
}
