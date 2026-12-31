"use client";

import { useContext } from "react";

import { ownKeys } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { PaidTrending } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { PhoneTicker, type PhoneTickerBuy } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { PhoneTopTen, type TopTenLeader } from "#web/components/blast-ui/blocks/home/phone/PhoneTopTen.tsx";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { AppHome, AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";

import { useTapeNames, type TapeNames } from "../buy-alerts/tape-names";
import { NEW_POSTS_POLL_MS } from "../home/feed-freshness";
import { SocialAccountContext } from "../use-social-account";
import { followingColumn } from "./app-home-following";
import { liveFigures } from "./app-home-model.ts";
import { homeCoinView } from "./home-coin-view";
import type { LiveTrade } from "./live-trades-model.ts";
import { lastTickerTrade, tickerTrade, type tickerPaid } from "./phone-home-model.ts";
import { useHomeMarketTicker, useHomeTradeHistory, type SettledTickerTrade } from "./use-home-board.ts";
import { useKeptTrade } from "./use-kept-trade";
import { useLastTrade, useSettledLine, useSettledTrade } from "./use-last-trade.ts";
import { usePinnedFor } from "./use-pinned-for.ts";
import { lastFill, namedFill, useShownName } from "./use-shown-name.ts";
import { useTickerHint } from "./use-ticker-hint.ts";
import { topTenMove, useTopTen } from "./use-top-ten.ts";

function leaderOf(coin: AppHomeCoin, rank: number, nowMs: number): TopTenLeader {
  const figures = liveFigures(coin, { window: "24h" });
  const view = homeCoinView(coin, figures, { column: followingColumn(coin), hot: false, nowMs });
  const { key, symbol, name, href, logo } = view;
  return { key, rank, symbol, name, href, logo, toneKey: coin.coin_type, change: topTenMove(coin, figures, nowMs), opening: view };
}

/** The tape drops the viewer's own trades by their wallets. Until those are read, any trade may be theirs, so none shows while balances hide. */
function useTradesHeld(): boolean {
  const { amountsHidden } = useShellPrefs();
  const own = ownKeys(useContext(SocialAccountContext));
  return amountsHidden && own === null;
}

/** The trade as the line draws it, and the only one whose name the tape keeps: the last from before the page opened, or the one heard since. */
function useShownTrade(last: LiveTrade | null, heard: SettledTickerTrade | null, names: TapeNames): PhoneTickerBuy | null {
  useShownName(last ? lastFill(last) : namedFill(heard));
  return last ? lastTickerTrade(last, names) : tickerTrade(heard, names);
}

const phonePaid = (paid: ReturnType<typeof tickerPaid>) => paid;

/** On Home the Top 10 has a line of its own, so the live line always holds a trade. */
type OnHome = Readonly<{
  /** The board the page came with: its coins know their last trade. */
  initial: AppHome | null;
  onTopTen: () => void;
}>;

/** The strip under the phone's header on every screen: the newest trade or market event, else Home's Top 10. */
export function usePhoneTicker({ nowMs, live, home }: Readonly<{ nowMs: number; live: boolean; home?: OnHome }>) {
  // The kept trade is held here, above the tabs; every board updates it through the history it hands back.
  const { history: tradeHistory, kept: keptTrade } = useKeptTrade(useHomeTradeHistory());
  useHomeMarketTicker(tradeHistory, live);
  // A trade by any public Blast account carries their callsign on the ticker.
  const tapeNames = useTapeNames();
  const heard = useSettledTrade(useTradesHeld() ? null : keptTrade);
  const newest = useLastTrade(home?.initial ?? null, live && !!home, heard);
  // Elsewhere the Top 10 has the line, also once Home has read the day's trades.
  const last = home ? newest : null;
  // A market event the lane feed found (a coin bonding, a buy rush...) holds the pill for its moment.
  const hint = useTickerHint();
  // Read even while a trade holds the slot: when its timer runs out the Top 10 is there, and Trending's own read
  // of the same page serves both. The socket's volumes are not shown here, so it is not asked for them.
  const { page, shown, promotionClock, hold, release } = useTopTen({ nowMs, live, trading: false, orderOnly: true, refreshMs: NEW_POSTS_POLL_MS });
  const leaders = shown.leaders.map(({ coin, rank }) => leaderOf(coin, rank, nowMs));
  const topTen = {
    leaders, onHold: (held: boolean) => (held ? hold() : release()),
    onRetry: page.failed ? () => void page.refetch() : undefined,
    pending: page.loading, retrying: page.waiting || page.pending, startHref: page.data ? LAUNCH_PATH : undefined,
  };
  // Anywhere but on Home the Top 10 takes the line back once a trade's time is up.
  const heldTrade = home || tradeHistory.latestTrade || !leaders.length ? heard : null;
  const trade = useShownTrade(last, heldTrade, tapeNames);
  const line = { hint, pinnedFor: usePinnedFor(tapeNames), settle: useSettledLine(phonePaid), fresh: !last && tradeHistory.latestTrade !== null, nowMs };
  const ticker = <PaidTrending nowMs={promotionClock} until={shown.promoted}>
    {home ? <>
      <PhoneTicker {...line} buy={trade} />
      <PhoneTopTen {...topTen} onOpen={home.onTopTen} />
    </> : <PhoneTicker {...line} {...topTen} buy={trade} />}
  </PaidTrending>;
  return { ticker, tradeHistory };
}
