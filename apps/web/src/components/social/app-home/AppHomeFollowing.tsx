"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useMemo, type ReactNode } from "react";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import { Button, ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SkeletonBox, SkeletonRows } from "#web/components/blast-ui/Skeleton.tsx";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { readableUsd } from "#web/lib/market-format.ts";
import { withoutTestCoins } from "#web/lib/test-launches.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";

import { followingCoinPagesQuery, tradersQuery } from "../coin-home/home-client";
import { homeCoinKey } from "../coin-home/home-model";
import { newerHomePrice, useHomePrices } from "../coin-home/use-home-prices";
import { AccountUnavailable } from "../AccountUnavailable";
import { PersonAvatar } from "../PersonAvatar";
import { PostFollow } from "../post/PostFollow";
import { useSignInGate, useSocialViewer } from "../SignInGate";
import { followingColumn, followingNeedsMore, followingPools, followingRows, winningTraders } from "./app-home-following";
import { statKey } from "./app-home-live";
import { liveFigures, type QuickBuy } from "./app-home-model";
import { useRowsInView } from "./AppHome";
import { AppHomeRow } from "./AppHomeRow";
import { QuickBuyFooter } from "./QuickBuy";
import { usePoolStats } from "./use-following-live";
import homeStyles from "./AppHome.module.css";
import styles from "./AppHomeScreen.module.css";

/** The Following read's one window: the newest coins your follows traded today. */
const FOLLOWING_WINDOW = HOME_DEFAULT_WINDOW;
const FOLLOWING_ROWS = 20;
/** The read pages before presales drop out, so each page is the most it allows; more pages follow while too few qualify. */
const FOLLOWING_READ_LIMIT = 50;
const FOLLOWING_UNAVAILABLE = "Following did not load";
const TRADERS_UNAVAILABLE = "Top traders did not load";

type FollowingProps = Readonly<{
  nowMs: number;
  quick: QuickBuy;
  onQuick: (quick: QuickBuy) => void;
  onLaunches: () => void;
  trading: boolean;
}>;

/**
 * Following: the bonding and graduated coins the people you follow traded in the last 24 hours, newest
 * first, with live market cap and change. Mounted only while its tab is open, so its signed-in read
 * runs only then. No follows or no trades yet, or signed out: Top traders to follow.
 */
export function AppHomeFollowing({ nowMs: serverNowMs, quick, onQuick, onLaunches, trading }: FollowingProps) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const token = viewer.getAccessToken;
  const enabled = viewer.signedIn && token !== undefined && viewer.callsign !== null;
  const read = useInfiniteQuery({
    ...followingCoinPagesQuery(token ?? (async () => null), viewer.callsign ?? "", FOLLOWING_WINDOW, FOLLOWING_READ_LIMIT),
    enabled,
  }, client);
  // A placeholder is the last account's pages (the key changes with the callsign): never show it as this one's.
  const data = read.isPlaceholderData ? undefined : read.data;
  const rows = useMemo(() => followingRows(data ? data.pages.flatMap((page) => withoutTestCoins(page).coins) : []).slice(0, FOLLOWING_ROWS), [data]);
  const more = data !== undefined && followingNeedsMore(rows.length, FOLLOWING_ROWS, data.pages, enabled && !read.isFetching && !read.isError);
  const { fetchNextPage } = read;
  useEffect(() => { if (more) void fetchNextPage(); }, [more, fetchNextPage]);
  const nowMs = useNow(serverNowMs, 30_000);

  const [inView, observe] = useRowsInView();
  const stats = usePoolStats(useMemo(() => followingPools(rows, inView), [rows, inView]));
  const prices = useHomePrices(rows as unknown as Parameters<typeof useHomePrices>[0], rows.length > 0);

  const body = (() => {
    if (viewer.sessionPending) return <FollowingSkeleton />;
    if (!viewer.signedIn) return <TopTraders empty={<SignInPrompt />} />;
    if (!enabled) return <AccountUnavailable listEmpty />;
    if (read.isError && data === undefined) return <EmptyState action={<Button onClick={() => void read.refetch()} size="sm">Retry</Button>} listEmpty role="alert" title={FOLLOWING_UNAVAILABLE}>
      <DiagnosticCode generic={FOLLOWING_UNAVAILABLE} message={publicErrorMessage(read.error, FOLLOWING_UNAVAILABLE)} />
    </EmptyState>;
    // No row yet but more pages coming: still loading, not "follow traders".
    if (data === undefined || (rows.length === 0 && (more || read.isFetchingNextPage))) return <FollowingSkeleton />;
    if (rows.length === 0) return <TopTraders empty={<EmptyState
      action={<Button onClick={onLaunches} size="sm" variant="primary">Launches</Button>} listEmpty title="Follow traders to see their coins"
    />} />;
    return <ol className={homeStyles.list}>{rows.map((coin) => <AppHomeRow
      coin={coin} column={followingColumn(coin)} figures={figuresOf(coin)} glow={null} hot={false} key={homeCoinKey(coin)}
      nowMs={nowMs} observe={observe} quick={quick} solid={null} trading={trading} trail={undefined}
    />)}</ol>;
  })();

  function figuresOf(coin: AppHomeCoin) {
    return liveFigures(coin, {
      price: newerHomePrice(prices, coin as unknown as Parameters<typeof newerHomePrice>[1], coin.live_inputs?.price_checkpoint ?? 0),
      stat: stats.get(statKey(coin.coin_type)),
      window: FOLLOWING_WINDOW,
    });
  }

  return <div className={styles.following}>
    <section className={styles.panel}>{body}</section>
    <QuickBuyFooter onChange={onQuick} quick={quick} />
  </div>;
}

function SignInPrompt() {
  const gate = useSignInGate();
  return <EmptyState action={<ButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} size="sm" variant="primary">Sign in</ButtonLink>} title="Sign in to follow traders" />;
}

function VisitorFollow({ callsign }: Readonly<{ callsign: string }>) {
  const gate = useSignInGate();
  return <ButtonLink aria-label={`Follow @${callsign}`} href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} size="sm" variant="primary">Follow</ButtonLink>;
}

function FollowingSkeleton() {
  return <SkeletonRows count={8} label="Loading coins" rowClassName={homeStyles.skeletonRow}>
    <SkeletonBox round className={homeStyles.skeletonMark} /><SkeletonBox className={homeStyles.skeletonLine} />
  </SkeletonRows>;
}

/**
 * Top traders: the one public traders read (default window and size, no search), so every tab shares
 * one cached answer. Only named accounts in profit show, each with Follow; a visitor's Follow opens
 * sign-in. None in profit: `empty`. A failed read says so, with Retry.
 */
function TopTraders({ empty }: Readonly<{ empty: ReactNode }>) {
  const client = useAppQueryClient();
  const viewer = useSocialViewer();
  const read = useQuery(tradersQuery(HOME_DEFAULT_WINDOW), client);
  const traders = useMemo(() => winningTraders(read.data?.traders ?? []), [read.data]);
  if (read.data === undefined && read.isError) return <EmptyState action={<Button onClick={() => void read.refetch()} size="sm">Retry</Button>} listEmpty role="alert" title={TRADERS_UNAVAILABLE}>
    <DiagnosticCode generic={TRADERS_UNAVAILABLE} message={publicErrorMessage(read.error, TRADERS_UNAVAILABLE)} />
  </EmptyState>;
  if (read.data === undefined) return <FollowingSkeleton />;
  if (traders.length === 0) return empty;
  return <div className={styles.traders}>
    <h2 className={styles.heading}>Top traders</h2>
    <ol className={styles.traderList}>{traders.map((trader) => {
      if (trader.actor.type !== "account") return null;
      const { actor } = trader;
      return <li className={styles.trader} key={trader.key}>
        <PersonAvatar person={actor} size={34} />
        <Link className={styles.traderName} href={actor.path} prefetch={false}>
          <span className={styles.name}>{actor.display_name ?? actor.callsign}</span>
          <span className={styles.handle}>@{actor.callsign}</span>
        </Link>
        <span className={`num ${styles.pnl}`}><span className="sr-only">Profit </span>+{readableUsd(trader.portfolio.pnl_usd!)}</span>
        {viewer.signedIn ? <PostFollow callsign={actor.callsign} /> : <VisitorFollow callsign={actor.callsign} />}
      </li>;
    })}</ol>
  </div>;
}
