"use client";

import type { ThesisCard, ThesisFeed } from "@blast/core/web/contracts/coin-theses.ts";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { ThesisList } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { EmptyActivity } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { hasFailed } from "#web/lib/query/failed-read.ts";

import { boardCoinKey } from "../app-home/posts/posts-model.ts";
import { useCoinMarket } from "../app-home/posts/use-coin-market.ts";
import { useThesisCoins, useThesisRows } from "../app-home/posts/use-post-coins.ts";
import { useQuickBuys } from "../app-home/use-home-controller.ts";
import { usePayBalances } from "../app-home/use-home-rows.ts";
import { useQuickBuy, type HomeBuyPress } from "../app-home/use-quick-buy.tsx";
import { useTradingOn } from "../feed-ui/shell-bridge.tsx";
import { encodeTradeAction } from "../coins/swap-model.ts";
import { ThesesUnavailable, ThesisPages } from "./ThesisPages.tsx";
import { TradedThesis } from "./TradedThesis.tsx";
import { resultOf } from "./thesis-view.ts";
import { useHeldTheses, useThesisFeed, type ThesesRead } from "./use-theses.ts";
import styles from "./theses.module.css";

/** What one person wrote over every coin, newest first, under how it did: the ones they deleted count too. */
export default function AuthorTheses({ callsign }: Readonly<{ callsign: string }>) {
  const { read, theses, record } = useThesisFeed("new", { author: callsign });
  if (!theses) return hasFailed(read) ? <ThesesUnavailable read={read} /> : <PendingPanel label="Loading theses" />;
  return (
    <div className={styles.group}>
      {record?.theses ? <Record {...record} /> : null}
      {theses.length ? <TradedTheses read={read} theses={theses} /> : <EmptyActivity title="No theses yet" />}
    </div>
  );
}

/** The theses with their coins' live figures and Home's own one-tap buy. */
function TradedTheses({ read, theses: listed }: Readonly<{ read: ThesesRead; theses: readonly ThesisCard[] }>) {
  const { theses = listed, observe } = useHeldTheses(listed, read.data?.readAtMs);
  const frame = usePhoneLayout() ? "phone" : "desktop";
  const nowMs = useNow(read.dataUpdatedAt, 30_000);
  const coins = useThesisCoins(theses);
  const rows = useThesisRows(theses, coins);
  const [quick] = usePresetPrefs();
  const quickBuys = useQuickBuys();
  const { tap } = useQuickBuy(quickBuys);
  const run = useShellActions();
  const onBuy: HomeBuyPress = (buy, coin, dialog) => { if (dialog) run("openTrade", encodeTradeAction(buy.action)); else tap(buy, coin); };
  const coinMarket = useCoinMarket({ home: { quick, quickBuys }, nowMs, trading: useTradingOn(), balances: usePayBalances(), onBuy }, rows);
  return <>
    <ThesisPages read={read}>
      <ThesisList label="Theses">
        {theses.map((card) => <li key={card.thesis_id}><TradedThesis card={card} coin={coins.get(boardCoinKey(card.coin))} frame={frame} nowMs={nowMs} observe={observe} {...coinMarket} /></li>)}
      </ThesisList>
    </ThesisPages>
  </>;
}

/** "12 theses · 7 up · best 8.0×". */
function Record({ theses, up, best }: NonNullable<ThesisFeed["record"]>) {
  const top = resultOf("1", best);
  return (
    <p className={styles.record}>
      <b>{theses}</b> {theses === 1 ? "thesis" : "theses"} · <b data-tone={up ? "up" : undefined}>{up}</b> up
      {top ? <> · best <b data-tone={top.tone ?? undefined}>{top.text}</b></> : null}
    </p>
  );
}
