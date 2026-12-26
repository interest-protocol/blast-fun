"use client";

import { useContext } from "react";

import { ownKeys } from "#web/components/blast-ui/blocks/coin/holders-tape.ts";
import { PaidTrending } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";
import { PhoneTicker, type PhoneTickerLeader } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";

import { useTapeNames } from "../buy-alerts/tape-names";
import { NEW_POSTS_POLL_MS } from "../home/feed-freshness";
import { SocialAccountContext } from "../use-social-account";
import { followingColumn } from "./app-home-following";
import { liveFigures } from "./app-home-model.ts";
import { homeCoinView } from "./home-coin-view";
import { tickerTrade } from "./phone-home-model.ts";
import { useHomeMarketTicker, useHomeTradeHistory } from "./use-home-board.ts";
import { useKeptTrade } from "./use-kept-trade";
import { useTickerHint } from "./use-ticker-hint.ts";
import { topTenMove, useTopTen } from "./use-top-ten.ts";

function leaderOf(coin: AppHomeCoin, rank: number, nowMs: number): PhoneTickerLeader {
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

/** The strip under the phone's header on every screen: the newest trade or market event, else Home's Top 10. */
export function usePhoneTicker({ nowMs, live }: Readonly<{ nowMs: number; live: boolean }>) {
  // The kept trade is held here, above the tabs; every board updates it through the history it hands back.
  const { history: tradeHistory, kept: keptTrade } = useKeptTrade(useHomeTradeHistory());
  useHomeMarketTicker(tradeHistory, live);
  // A trade by any public Blast account carries their callsign on the ticker.
  const tapeNames = useTapeNames();
  const trade = useTradesHeld() ? null : tickerTrade(keptTrade, tapeNames);
  // A market event the lane feed found (a coin bonding, a buy rush...) holds the pill for its moment.
  const hint = useTickerHint();
  // Read even while a trade holds the slot: when its timer runs out the Top 10 is there, and Trending's own read
  // of the same page serves both. The socket's volumes are not shown here, so it is not asked for them.
  const { page, shown, promotionClock, hold, release } = useTopTen({ nowMs, live, trading: false, orderOnly: true, refreshMs: NEW_POSTS_POLL_MS });
  const leaders = shown.leaders.map(({ coin, rank }) => leaderOf(coin, rank, nowMs));
  const ticker = (
    <PaidTrending nowMs={promotionClock} until={shown.promoted}>
      <PhoneTicker
        buy={tradeHistory.latestTrade || !leaders.length ? trade : null}
        hint={hint}
        names={tapeNames}
        fresh={tradeHistory.latestTrade !== null}
        leaders={leaders}
        nowMs={nowMs}
        onHold={(held) => (held ? hold() : release())}
        onRetry={page.failed ? () => void page.refetch() : undefined}
        pending={page.loading}
        retrying={page.waiting || page.pending}
        startHref={page.data ? LAUNCH_PATH : undefined}
      />
    </PaidTrending>
  );
  return { ticker, tradeHistory };
}
