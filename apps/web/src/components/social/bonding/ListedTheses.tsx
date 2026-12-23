"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { skipToken, useInfiniteQuery, useQuery, type InfiniteData, type UseQueryResult } from "@tanstack/react-query";
import { bxAgo } from "@blast/core/lib/format.ts";
import type { CoinThesesPage, CoinThesis } from "@blast/core/web/contracts/coin-theses.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { PositionStamp } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
import { ThesisList, ThesisPost } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { fetchCoinTheses } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { healsByItself, keptThroughOutage } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { thesisAuthor } from "./thesis-author.tsx";
import { factsOf } from "./thesis-facts.tsx";
import { notePrivate, pagesWithPrivate, positionOf, stampFigures, stampLive, type PrivateReads } from "./thesis-stamp.ts";
import styles from "./ListedTheses.module.css";

/**
 * A listed coin's theses, one row per author, or every thesis of one `author`. A 404 (the coin is not listed, or the
 * backend does not serve theses yet) is final: no retry, and a tab opened again keeps that answer. An outage is asked
 * again on the next visit, never on a timer: this visit has settled on the holder theses.
 *
 * The list and an author's own are cached apart and can land in either order, so each page is shown through
 * `usePrivateReads`: what one read answers as private, an older page of another never shows.
 */
export function useListedTheses(coinType: string, { author }: Readonly<{ author?: string }> = {}) {
  const client = useAppQueryClient();
  const known = usePrivateReads(coinType);
  const select = useCallback((data: InfiniteData<CoinThesesPage, string | null>) => ({ ...data, pages: pagesWithPrivate(data.pages, known) }), [known]);
  return useInfiniteQuery({
    queryKey: queryKeys.home.coinTheses(coinType, author),
    queryFn: async ({ queryKey, pageParam, signal }) => {
      const ask = () => fetchCoinTheses(coinType, signal, { author, before: pageParam ?? undefined });
      // A refused list is gone for good; a refused page leaves the ones before it.
      const page = await (pageParam === null ? keptThroughOutage(client, queryKey, ask) : ask());
      client.setQueryData<PrivateReads>(queryKeys.home.privateTheses(coinType), (current = NONE_PRIVATE) => notePrivate(current, author ?? "", page));
      return page;
    },
    select,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor,
    refetchInterval: false,
    retryOnMount: (query) => healsByItself(query.state.error),
    refetchOnReconnect: (query) => query.state.status !== "error",
  }, client);
}

const NONE_PRIVATE: PrivateReads = {};

/** Which of the coin's theses its reads answered as private, kept as long as the reads themselves. */
export function usePrivateReads(coinType: string): PrivateReads {
  return useQuery<PrivateReads>({ queryKey: queryKeys.home.privateTheses(coinType), queryFn: skipToken }, useAppQueryClient()).data ?? NONE_PRIVATE;
}

type ThesesRead = ReturnType<typeof useListedTheses>;

const rowsOf = (pages: readonly CoinThesesPage[]) => pages.flatMap((page) => page.theses);

/** When the read was true, so "2h" agrees with the figures beside it. */
function readAt({ data, dataUpdatedAt }: Pick<ThesesRead, "data" | "dataUpdatedAt">): number {
  const asOf = data?.pages[0]?.as_of;
  return asOf ? asOf.timestamp_ms + asOf.lag_ms : dataUpdatedAt;
}

type Coin = Readonly<{ coinType: string; symbol: string }>;
/** The viewer's posts no page has yet. */
type Posted = Readonly<{ posted: readonly CoinThesis[] }>;

/** Each author's newest thesis, the position it was posted from on the right edge. */
export function ListedTheses({ coinType, symbol, rows, posted, read }: Coin & Posted & Readonly<{
  rows: readonly CoinThesis[];
  read: ThesesRead;
}>) {
  return (
    <ThesisPages read={read}>
      <ThesisList label="Theses">
        {rows.map((thesis) => (
          <li key={thesis.author.callsign}>
            <ListedThesis coinType={coinType} symbol={symbol} thesis={thesis} posted={posted} nowMs={readAt(read)} />
          </li>
        ))}
      </ThesisList>
    </ThesisPages>
  );
}

type Paged = Readonly<{ read: Pick<ThesesRead, "hasNextPage" | "isFetchingNextPage" | "isFetchNextPageError"> & Readonly<{ fetchNextPage: () => unknown }>; more?: string }>;

function MoreTheses({ read, more = "Show more", onMore }: Paged & Readonly<{ onMore?: () => void }>) {
  if (!read.hasNextPage) return null;
  return (
    <KitButton className={styles.more} aria-disabled={read.isFetchingNextPage || undefined} loading={read.isFetchingNextPage} loadingLabel="Loading more theses"
      onClick={() => { onMore?.(); read.fetchNextPage(); }}>
      {read.isFetchNextPageError ? "Retry" : more}
    </KitButton>
  );
}

const rowsIn = (group: HTMLElement | null) => group?.querySelector("ol")?.children ?? [];

/**
 * A list of theses, over the button for its next page. A page that lands takes the button's focus to its first thesis,
 * or to the last one shown when it brought none and the button went away. Focus the reader moved stays where it is.
 */
function ThesisPages({ read, more, children }: Paged & Readonly<{ children: ReactNode }>) {
  const group = useRef<HTMLDivElement>(null);
  const asked = useRef<Readonly<{ shown: number; from: Element | null }> | null>(null);
  useEffect(() => {
    if (read.isFetchingNextPage || !asked.current) return;
    const { shown, from } = asked.current;
    asked.current = null;
    const lost = document.activeElement === document.body;
    if (!lost && document.activeElement !== from) return;
    const rows = rowsIn(group.current);
    const row = rows[shown] ?? (lost ? rows[shown - 1] : undefined);
    const thesis = row?.querySelector("article");
    if (!thesis) return;
    thesis.tabIndex = -1;
    thesis.focus();
  });
  const onMore = () => { asked.current = { shown: rowsIn(group.current).length, from: document.activeElement }; };
  return <div className={styles.group} ref={group}>{children}<MoreTheses read={read} more={more} onMore={onMore} /></div>;
}

/** What `TradingCoinTheses` says about the place of a coin's older theses: under its box, `after` theses or not. */
export type OlderPlace = Readonly<{ after: boolean }>;

/**
 * A coin's theses from before its box, paged: `rows` as the whole tab, or under the box. Under a list that already has
 * rows only its own rows show, never a second loading or empty panel.
 */
export function OlderTheses({ read, rows, under }: Readonly<{
  read: Paged["read"] & FailingRead & Readonly<{ isPending: boolean }>;
  rows: ReactNode;
  under?: OlderPlace;
}>) {
  // A page can come back empty with more behind it, so its button does not wait for a row.
  if (rows || read.hasNextPage) return <ThesisPages read={read} more="Show earlier theses">{rows}</ThesisPages>;
  const failed = hasFailed(read);
  if (under?.after) return failed ? <EarlierFailed read={read} /> : null;
  if (failed) return <ThesesUnavailable read={read} />;
  if (read.isPending) return <PendingPanel label="Loading theses" />;
  return <EmptyState title="No theses yet" />;
}

function ListedThesis({ coinType, symbol, thesis, posted, nowMs }: Coin & Posted & Readonly<{ thesis: CoinThesis; nowMs: number }>) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const { author, earlier_count: earlier = 0 } = thesis;
  return (
    <ThesisPost
      {...thesisAuthor(author)}
      time={<PostedAt thesis={thesis} nowMs={nowMs} />}
      stamp={<Stamp symbol={symbol} thesis={thesis} />}
      body={thesis.text}
      after={earlier > 0 ? (
        <div className={styles.earlier}>
          <DisclosureButton aria-controls={panel} aria-expanded={open} className={styles.toggle} onClick={() => setOpen(!open)} size="sm" variant="ghost">
            {earlier} earlier
          </DisclosureButton>
          <div hidden={!open} id={panel}>{open ? <EarlierTheses coinType={coinType} symbol={symbol} newest={thesis} posted={posted} /> : null}</div>
        </div>
      ) : null}
    />
  );
}

function PostedAt({ thesis: { created_at_ms: at }, nowMs }: Readonly<{ thesis: CoinThesis; nowMs: number }>) {
  return <DateStamp at={at} displayText={bxAgo(at, Math.max(at, nowMs))} label="thesis time" />;
}

/** The position a thesis was posted from, the same on a newest and an earlier row. */
function Stamp({ thesis, symbol }: Readonly<{ thesis: CoinThesis; symbol: string }>) {
  const position = positionOf(thesis.stamp);
  return <PositionStamp figures={stampFigures(position)} live={stampLive(position, thesis.live)} facts={factsOf(position, symbol)} />;
}

type FailingRead = Pick<UseQueryResult, "data" | "isError" | "isFetching" | "isFetchedAfterMount"> & Readonly<{ refetch: () => unknown }>;

/** Whether the read failed, the time a retry takes included: the button that asked keeps its place and its focus. */
export function hasFailed({ data, isError, isFetchedAfterMount }: FailingRead): boolean {
  return isError || (data === undefined && isFetchedAfterMount);
}

function RetryTheses({ read, size }: Readonly<{ read: FailingRead; size?: "sm" }>) {
  return (
    <KitButton aria-disabled={read.isFetching || undefined} loading={read.isFetching} loadingLabel="Loading theses" onClick={() => { read.refetch(); }} size={size}>
      Retry
    </KitButton>
  );
}

export function ThesesUnavailable({ read }: Readonly<{ read: FailingRead }>) {
  return <EmptyState role="alert" title="Theses unavailable" action={<RetryTheses read={read} />} />;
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

/** The author's older theses, each with its own stamp in the columns above it. Read only once opened. */
function EarlierTheses({ coinType, symbol, newest, posted }: Coin & Posted & Readonly<{ newest: CoinThesis }>) {
  const read = useListedTheses(coinType, { author: newest.author.callsign });
  if (!read.data) return hasFailed(read) ? <EarlierFailed read={read} /> : <EarlierSkeleton rows={Math.min(newest.earlier_count ?? 1, 3)} />;
  const served = rowsOf(read.data.pages);
  const own = posted.filter((thesis) => thesis.author.callsign === newest.author.callsign && !served.some((row) => row.thesis_id === thesis.thesis_id));
  const rows = [...own, ...served].filter((row) => row.thesis_id !== newest.thesis_id && row.created_at_ms <= newest.created_at_ms);
  return (
    <div className={styles.group}>
      <ol className={styles.rows} aria-label="Earlier theses">
        {rows.map((thesis) => (
          <li key={thesis.thesis_id}>
            <div className={styles.head}>
              <PostedAt thesis={thesis} nowMs={readAt(read)} />
              <Stamp symbol={symbol} thesis={thesis} />
            </div>
            <p className={styles.text}>{thesis.text}</p>
          </li>
        ))}
      </ol>
      <MoreTheses read={read} />
    </div>
  );
}

function EarlierSkeleton({ rows }: Readonly<{ rows: number }>) {
  return (
    <SkeletonRegion className={styles.rows} label="Loading earlier theses">
      {Array.from({ length: rows }, (_, row) => (
        <div aria-hidden="true" key={row}>
          <div className={styles.head}><SkeletonText>2d</SkeletonText><SkeletonText>1.2% $4.3K</SkeletonText></div>
          <p className={styles.text}><SkeletonText>One line of an earlier thesis</SkeletonText></p>
        </div>
      ))}
    </SkeletonRegion>
  );
}
