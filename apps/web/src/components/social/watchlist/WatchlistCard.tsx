"use client";

import fadeCard from "#web/components/blast-ui/FadeCard.module.css";
import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { useMemo } from "react";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { BellIcon } from "#web/components/blast-ui/Icons.tsx";
import { VERIFIED_MARK_LABEL } from "#web/components/blast-ui/kit/Tag.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { NOT_OPEN_YET, opensAt } from "@blast/core/web/format.ts";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";

import { ChevIcon } from "../profile/ProfileIcons";
import { useCommitClock } from "../commit/commit-clock";
import { EmptyPresales, PresaleHeader, PresaleListSkeleton, PresaleMark, PresaleRow, StatusChip } from "#web/components/blast-ui/blocks/profile/PresaleRows.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { pricesByKey, salesPricesQuery } from "../prices/price-client";
import { useViewerFollow, useViewerStateStore } from "../ViewerState";
import { useWatchlistRows } from "./Watchlist";
import { WatchlistRowsSkeleton } from "./WatchlistSkeleton";
import { rowOfSummary, watchedCoin, watchedCoinIds, watchlistLine, watchlistOrder, type WatchlistRow } from "./watchlist-model";

/** A pending presale's bell: following the presale (§5.3; the bell is the follow, the star the watchlist). */
export function NotifyBell({ presale }: Readonly<{ presale: Pick<WatchlistRow, "presale_id" | "name"> }>) {
  const store = useViewerStateStore();
  const following = useViewerFollow({ kind: "presale", presale_id: presale.presale_id }) === true;
  const toast = useToast();
  return (
    <IconButton
      aria-label={`${following ? "Notifications on" : "Notify me"} for ${presale.name}`}
      aria-pressed={following}
      className={styles.notify}
      data-on={following || undefined}
      onClick={async () => {
        if (!store) return;
        // Shown at once; a refusal puts the bell back.
        const result = await store.setFollowing({ kind: "presale", presale_id: presale.presale_id }, !following);
        if (result.status !== "ok") toast("Notifications could not be saved", { sub: diagnosticMessage(publicErrorCopy(result.code), result) });
      }}
      size="xs"
      title={following ? "You’ll be notified" : "Notify me"}
    >
      <BellIcon />
    </IconButton>
  );
}

/**
 * The coin rows' last 24 hours (R3-20's public `GET /api/social/prices`, the
 * shared sales query Blast mode's lanes and the feed's moves make): each
 * sale's `change_24h_bps` once the read answered, null without one or when
 * it failed (the line is left out); a sale the read has not answered yet is
 * missing. A new set of coins keeps the last answer for the ones it had.
 */
function useWatchedChanges(rows: readonly WatchlistRow[]): ReadonlyMap<string, number | null> {
  const client = useAppQueryClient();
  const ids = watchedCoinIds(rows).join(",");
  const read = useQuery({ ...salesPricesQuery(ids), enabled: ids !== "", placeholderData: keepPreviousData }, client);
  const { data, isError, isPlaceholderData } = read;
  return useMemo(() => {
    const found = pricesByKey(data ?? null);
    const settled = isError || (data !== undefined && !isPlaceholderData);
    return new Map(ids.split(",").flatMap((id) => {
      const price = found.get(id);
      return price ? [[id, price.change_24h_bps] as const] : settled ? [[id, null] as const] : [];
    }));
  }, [ids, data, isError, isPlaceholderData]);
}

/**
 * The card itself, from rows (fixtures and tests render it directly); `changes` are the coin rows' 24-hour changes as
 * `useWatchedChanges` gives them. Without it the rows draw no change line, never a skeleton that never settles.
 */
export function WatchlistCardView({
  items,
  total,
  status,
  nowMs,
  onRetry,
  errorMessage,
  changes,
}: Readonly<{ items: readonly WatchlistRow[]; total: number; status: "loading" | "ready" | "error" | "visitor"; nowMs: number; onRetry?: () => void; errorMessage?: string; changes?: ReadonlyMap<string, number | null> }>) {
  return (
    <div className={clsx("card", fadeCard.surface, styles.listCard)} data-aside-card="" aria-busy={status === "loading" || undefined}>
      <h3 className={styles.lcH}>
        <span>Following</span>
        {total > 0 ? <span className={styles.num}>{total.toLocaleString("en-US")}</span> : null}
      </h3>
      {status === "error" && items.length === 0 ? (
        <EmptyState action={<KitButton onClick={onRetry} size="sm">Try again</KitButton>} className={styles.compactEmpty} role="alert" row title="Followed coins couldn’t load">
          {errorMessage ?? diagnosticMessage("Try again.")}
        </EmptyState>
      ) : (status === "ready" || status === "visitor") && items.length === 0 ? (
        <EmptyState
          action={status === "ready" ? <KitButtonLink href="/" size="xs" variant="text">Browse launches</KitButtonLink> : undefined}
          className={styles.compactEmpty}
          row
          title="No followed presales"
        />
      ) : null}
      {status === "loading" && items.length === 0 ? <WatchlistRowsSkeleton /> : null}
      {watchlistOrder(items).map((presale) => <WatchlistItem changeBps={changes ? changes.get(presale.presale_id) : null} key={presale.presale_id} nowMs={nowMs} presale={presale} />)}
    </div>
  );
}

/**
 * A row's line. An open one's "left" ticks every second (as the design's timers), so the clock lives here and redraws
 * only this text. The server's time first, so the markup matches.
 */
function WatchlistTime({ presale, serverNowMs }: Readonly<{ presale: WatchlistRow; serverNowMs: number }>) {
  const nowMs = useCommitClock(presale.phase === "open") || serverNowMs;
  return <span>{watchlistLine(presale, nowMs)}</span>;
}

function WatchlistOpening({ start }: Readonly<{ start: number }>) {
  const open = opensAt(start);
  return <span>{open === null ? NOT_OPEN_YET : <>Opens <DateStamp at={open} plain /></>}</span>;
}

function CoinPrice({ coin }: Readonly<{ coin: NonNullable<ReturnType<typeof watchedCoin>> }>) {
  return <>
    <b>{coin.price}</b>
    {coin.move === "loading" ? <SkeletonText>+0.00%</SkeletonText> : coin.move && <span className={styles[coin.move.tone]}>{coin.move.text}</span>}
  </>;
}

/**
 * One row (the Portfolio board's three kinds): a presale now trading is a
 * coin, its ticker with the price over its 24-hour change; an open one its
 * fill and time left with a chevron; a pending one its opening with the bell.
 */
function WatchlistItem({ presale, nowMs, changeBps }: Readonly<{ presale: WatchlistRow; nowMs: number; changeBps: number | null | undefined }>) {
  const coin = watchedCoin(presale, changeBps);
  if (coin) {
    return (
      <Link aria-label={presale.verifiedTeam ? `${coin.label}, ${VERIFIED_MARK_LABEL}` : coin.label} className={styles.lrow} href={presalePath(presale.presale_id)}>
        <PresaleMark presale={presale} />
        {presale.verifiedTeam ? <span className={styles.tickNamed}><b className={styles.tick}>{presale.symbol}</b><CoinVerifiedMark /></span> : <b className={styles.tick}>{presale.symbol}</b>}
        <span className={styles.v}>
          <CoinPrice coin={coin} />
        </span>
      </Link>
    );
  }
  if (presale.phase === "pending") {
    return (
      <div className={styles.lrow}>
        <PresaleMark presale={presale} />
        <Link className={styles.t} href={presalePath(presale.presale_id)}>
          {presale.verifiedTeam ? <span className={styles.named}><b>{presale.name}</b><CoinVerifiedMark /></span> : <b>{presale.name}</b>}
          <WatchlistOpening start={presale.start_ms} />
        </Link>
        <NotifyBell presale={presale} />
      </div>
    );
  }
  return (
    <Link className={styles.lrow} href={presalePath(presale.presale_id)}>
      <PresaleMark presale={presale} />
      <span className={styles.t}>
        {presale.verifiedTeam ? <span className={styles.named}><b>{presale.name}</b><CoinVerifiedMark /></span> : <b>{presale.name}</b>}
        <WatchlistTime presale={presale} serverNowMs={nowMs} />
      </span>
      <ChevIcon className={styles.chev} />
    </Link>
  );
}

/** Profile uses the same watchlist order, live prices and notification action as the rail. */
export function FollowingPresales({ items, status, changes, nowMs, onRetry, errorMessage }: Omit<Parameters<typeof WatchlistCardView>[0], "total">) {
  if (!items.length) {
    if (status === "loading") return <PresaleListSkeleton label="Loading followed presales" />;
    if (status === "error") return <EmptyState role="alert" title="Followed coins couldn’t load"
      action={<KitButton onClick={onRetry} size="sm">Try again</KitButton>}>{errorMessage ?? diagnosticMessage("Try again.")}</EmptyState>;
    return <EmptyPresales title="No followed presales yet" />;
  }
  return <>
    <PresaleHeader detail={watchedCoinIds(items).length ? "Price · 24h" : "Status"} />
    {watchlistOrder(items).map(item => {
      const coin = watchedCoin(item, changes ? changes.get(item.presale_id) : null);
      const pending = item.phase === "pending";
      return <PresaleRow key={item.presale_id} presale={{ ...item, verified_team: item.verifiedTeam }}
        sub={pending ? <WatchlistOpening start={item.start_ms} /> : item.phase === "open" || (coin && item.multiple !== null)
          ? <WatchlistTime presale={item} serverNowMs={nowMs} /> : item.symbol}
        action={pending && <NotifyBell presale={item} />}
        value={coin ? <CoinPrice coin={coin} /> : !pending && <StatusChip status={item.phase} />} />;
    })}
  </>;
}

/**
 * The right column's Watchlist shows up to ten saved presales and their total.
 * A signed-in viewer's rows come from the watchlist store as saves change.
 * Outside that context the server-provided rows show.
 */
export function WatchlistCard({ rows: given, nowMs, profile }: Readonly<{
  profile?: boolean;
  rows?: readonly WatchlistRow[] | null;
  /** The server's time for the first render. */
  nowMs: number;
}>) {
  const { rows, signedIn, retry } = useWatchlistRows();
  const items = !signedIn && given ? given : rows?.items.map((item) => rowOfSummary(item.presale)) ?? [];
  const changes = useWatchedChanges(items);
  if (profile) return <FollowingPresales items={items} changes={changes} nowMs={nowMs} onRetry={retry}
    status={!signedIn ? "visitor" : rows?.status ?? "loading"} errorMessage={rows?.errorMessage} />;
  if (!signedIn && given) {
    return <WatchlistCardView changes={changes} items={given} nowMs={nowMs} status="ready" total={given.length} />;
  }
  return (
    <WatchlistCardView
      changes={changes}
      errorMessage={rows?.errorMessage}
      items={items}
      nowMs={nowMs}
      onRetry={retry}
      status={!signedIn ? "visitor" : rows?.status ?? "loading"}
      total={rows?.total ?? 0}
    />
  );
}
