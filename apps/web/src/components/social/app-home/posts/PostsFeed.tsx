"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { FeedTrades } from "#web/components/blast-ui/blocks/home/posts/FeedTrades.tsx";
import { PostBuy } from "#web/components/blast-ui/blocks/home/posts/PostBuy.tsx";
import type { PostFrame } from "#web/components/blast-ui/blocks/home/posts/PostParts.tsx";
import { PostRows, PostsFrame, ThesesLoading } from "#web/components/blast-ui/blocks/home/posts/PostsFrame.tsx";
import { hasFailed } from "#web/lib/query/failed-read.ts";

import { useSocialViewer } from "../../SignInGate.tsx";
import { ThesisPages } from "../../theses/ThesisPages.tsx";
import { TradedThesis } from "../../theses/TradedThesis.tsx";
import type { LiveTrade } from "../live-trades-model.ts";
import type { HomeTickerTrade } from "../use-home-board.ts";
import type { HomeController } from "../use-home-controller.ts";
import { useShownTrades } from "../use-shown-trades.ts";
import { homeFeed, landedOver, shownRun, type TradeRun } from "./home-feed.ts";
import styles from "./HomePosts.module.css";
import { GuestFollowing, NoTheses, useHomeTheses } from "./HomeTheses.tsx";
import { boardCoinKey } from "./posts-model.ts";
import { useCoinMarket, type CoinMarketInput } from "./use-coin-market.ts";
import { useBoardCoins, useBoardRead, useThesisCoins, useThesisRows } from "./use-post-coins.ts";

export type HomePostsProps = CoinMarketInput & Readonly<{
  home: HomeController;
  frame: PostFrame;
  view?: "list" | "grid";
  /** The ticker's newest trade, on a coin whose trades reach Home only through its price stream. */
  latest: HomeTickerTrade | null;
}>;
export type PostsFeedProps = HomePostsProps & Readonly<{
  /** The phone's order switch, over the feed it orders. */
  bar: ReactNode;
  /** The line a thesis is written from. */
  write: ReactNode;
}>;

const onScroll = (notify: () => void) => {
  window.addEventListener("scroll", notify, { passive: true });
  return () => window.removeEventListener("scroll", notify);
};
const useScrolled = () => useSyncExternalStore(onScroll, () => window.scrollY > 0, () => false);

const NO_TRADES: readonly LiveTrade[] = [];

/** The trades that came with the last change of the list. They fade in; the ones the feed opened with do not. */
function useFresh(trades: readonly LiveTrade[] | null): ReadonlySet<string> {
  const [seen, setSeen] = useState<Readonly<{ trades: readonly LiveTrade[] | null; fresh: ReadonlySet<string> }>>({ trades, fresh: new Set() });
  if (seen.trades === trades) return seen.fresh;
  const known = new Set(seen.trades?.map(({ id }) => id));
  const landed = seen.trades && trades ? trades.slice(0, landedOver(seen.trades, trades)).filter(({ id }) => !known.has(id)) : [];
  const fresh = landed.length ? new Set(landed.map(({ id }) => id)) : seen.fresh;
  setSeen({ trades, fresh });
  return fresh;
}

/** The Theses tab: what people wrote about their coins and the trades between them, one live feed. */
export function PostsFeed({ frame, view, bar, write, latest, ...input }: PostsFeedProps) {
  const { home, nowMs } = input;
  const grid = frame === "desktop" && view === "grid";
  const order = home.theses;
  const { signedIn } = useSocialViewer();
  const theses = useHomeTheses(order);
  const board = useBoardRead()?.columns ?? null;
  // Following is the signed-in reader's own, trades too.
  const following = order === "following";
  const traded = !home.thesesOnly && (!following || signedIn);
  // The feed holds still while somebody is on it or down the page. On a phone a touch holds it until the top is reached again.
  const [reading, setReading] = useState(false);
  const scrolled = useScrolled();
  const [wasScrolled, setWasScrolled] = useState(scrolled);
  if (wasScrolled !== scrolled) {
    setWasScrolled(scrolled);
    if (frame === "phone" && !scrolled) setReading(false);
  }
  const still = board !== null && (reading || scrolled);
  const live = useShownTrades({ board, latest, on: traded, following, still, nowMs });
  const trades = traded ? live.trades : NO_TRADES;
  const fresh = useFresh(trades);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const about = useMemo(() => [...theses.rows, ...trades ?? []], [theses.rows, trades]);
  const coins = useThesisCoins(about, useBoardCoins());
  const { market, buyCoin } = useCoinMarket(input, useThesisRows(about, coins));

  const buyOf = ({ coin: { symbol, ...key } }: LiveTrade) => {
    const coin = coins.get(boardCoinKey(key));
    if (!coin) return null;
    const { live: { buy }, view: { href } } = market(coin);
    return <PostBuy frame={frame} name={symbol} onBuy={(dialog) => buyCoin(coin, href, dialog)} quickBuy={buy} />;
  };
  const runOf = (run: TradeRun) => {
    const opened = open.has(run.key);
    const { rows, folded } = shownRun(run, opened);
    return <FeedTrades folded={folded} grid={grid} key={`trades:${run.key}`} open={opened}
      onOpen={(next) => setOpen(new Set(next ? [...open, run.key] : [...open].filter((key) => key !== run.key)))}
      rows={rows.map((trade) => ({ trade: live.line(trade), buy: buyOf(trade), fresh: fresh.has(trade.id) }))} />;
  };

  const feed = () => {
    if (theses.guest) return <GuestFollowing />;
    if (!theses.ready || (trades === null && !live.failed)) return <ThesesLoading grid={grid} />;
    const more = theses.pages.hasNextPage;
    const entries = homeFeed({ order, theses: theses.rows, more, trades: trades ?? NO_TRADES, grid });
    // A page of nothing but coins Home hides can have more behind it.
    if (!entries.length && !more) return <NoTheses order={order} read={theses.read} />;
    return <>
      {hasFailed(theses.read) && <FeedFailed onRetry={() => void theses.read.refetch()} what="Theses" />}
      {traded && live.onRetry && <FeedFailed onRetry={live.onRetry} what="Trades" />}
      <ThesisPages read={theses.pages}>
        <PostRows grid={grid}>
          {entries.map((entry) => entry.kind === "trades" ? runOf(entry) : <TradedThesis buyCoin={buyCoin} card={entry.card}
            coin={coins.get(boardCoinKey(entry.card.coin))} frame={frame} grid={grid} key={entry.card.thesis_id} market={market} nowMs={nowMs} />)}
        </PostRows>
      </ThesisPages>
    </>;
  };
  return <PostsFrame bar={bar} frame={frame} grid={grid} onHold={setReading} waiting={traded && live.trades && live.now ? landedOver(live.trades, live.now) : 0} write={write}
    onShowNew={() => {
      live.showNew();
      if (frame === "phone") setReading(false);
      window.scrollTo({ top: 0 });
    }}>
    {feed()}
  </PostsFrame>;
}

/** One half of the feed that could not be read, over the half that was. */
function FeedFailed({ what, onRetry }: Readonly<{ what: "Theses" | "Trades"; onRetry: () => void }>) {
  return <div className={styles.failed} role="alert"><span>{what} did not load</span><KitButton onClick={onRetry} size="sm">Retry</KitButton></div>;
}
