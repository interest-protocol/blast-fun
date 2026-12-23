"use client";

import { useCallback, useId, useState, type ReactNode } from "react";
import { skipToken, useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
import { bxAgo, personName } from "@blast/core/lib/format.ts";
import type { CoinThesesPage, CoinThesis } from "@blast/core/web/contracts/coin-theses.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { PositionStamp } from "#web/components/blast-ui/blocks/coin/PositionStamp.tsx";
import { ThesisList, ThesisPost } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { fetchCoinTheses } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { healsByItself } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readableUsdPrice } from "#web/lib/market-format.ts";
import { notePrivate, pagesWithPrivate, positionOf, stampAmount, stampFigures, stampLive, type PrivateReads, type ThesisPosition } from "./thesis-stamp.ts";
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
    queryFn: async ({ pageParam, signal }) => {
      const page = await fetchCoinTheses(coinType, signal, { author, before: pageParam ?? undefined });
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

function MoreTheses({ read, more = "Show more" }: Paged) {
  if (!read.hasNextPage) return null;
  return (
    <KitButton className={styles.more} loading={read.isFetchingNextPage} loadingLabel="Loading more theses" onClick={() => { read.fetchNextPage(); }}>
      {read.isFetchNextPageError ? "Retry" : more}
    </KitButton>
  );
}

/** A list of theses, over the button for its next page when there is one. */
export function ThesisPages({ read, more, children }: Paged & Readonly<{ children: ReactNode }>) {
  return <div className={styles.group}>{children}<MoreTheses read={read} more={more} /></div>;
}

/** Who wrote a thesis: the picture and the name both open the profile. */
export function thesisAuthor(author: CoinThesis["author"]) {
  return {
    avatar: <Link aria-hidden="true" className={styles.avatar} href={author.path} tabIndex={-1}><AvatarBall decorative name={personName(author)} src={author.avatar_url} toneKey={author.callsign} /></Link>,
    author: <Link href={author.path} title={`@${author.callsign}`}>{personName(author, "@")}</Link>,
    verified: author.verified,
  };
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

/** The exact position behind the stamp, one tap away; nothing behind a private one. */
function factsOf(position: ThesisPosition, symbol: string) {
  if (position.kind === "private") return [];
  return [
    ...(position.kind === "none" ? [] : [{ label: "Held", value: `${stampAmount(position)} ${symbol}` }]),
    ...(position.priceUsd === null ? [] : [{ label: "Price", value: readableUsdPrice(position.priceUsd) }]),
    { label: "As of", value: <DateStamp at={position.asOfMs} clock plain /> },
  ];
}

/** Older theses that could not be read, said under the ones that were. */
export function EarlierFailed({ onRetry }: Readonly<{ onRetry: () => void }>) {
  return (
    <div className={styles.failed} role="status">
      <span>Couldn’t load earlier theses</span>
      <KitButton onClick={onRetry} size="sm">Retry</KitButton>
    </div>
  );
}

/** The author's older theses, each with its own stamp in the columns above it. Read only once opened. */
function EarlierTheses({ coinType, symbol, newest, posted }: Coin & Posted & Readonly<{ newest: CoinThesis }>) {
  const read = useListedTheses(coinType, { author: newest.author.callsign });
  if (read.isPending) return <EarlierSkeleton rows={Math.min(newest.earlier_count ?? 1, 3)} />;
  if (!read.data) return <EarlierFailed onRetry={() => void read.refetch()} />;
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
