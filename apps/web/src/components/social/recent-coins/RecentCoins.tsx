"use client";

import { useRecordVisit } from "#web/components/social/history/visits.ts";
import Link from "next/link";
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { HIDDEN_AMOUNT, NO_VALUE, signPct } from "@blast/core/web/format.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CloseIcon, NextIcon, PreviousIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { priceDirection } from "#web/components/blast-ui/blocks/coin/price-change.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { SocialAccountContext } from "../use-social-account.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { historyKey, recentCoin, recentPath, type CoinVisit, type RecentCoin, type Recents } from "./recent-coins.ts";
import { recentStore } from "./recent-store.ts";
import { useRecentMoves } from "./use-recent-moves.ts";
import styles from "./RecentCoins.module.css";

function Pin({ filled }: Readonly<{ filled: boolean }>) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth="2">
    <path d="M14 3 21 10 18 11 13 16 13 20 4 11 8 11 13 6Z M8.5 15.5 3 21" />
  </svg>;
}

const compactMove = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1, signDisplay: "always" });

function changeText(bps: number | null) {
  if (bps === null) return NO_VALUE;
  if (bps === 0) return "0%";
  if (Math.abs(bps) >= 10_000) return compactMove.format(bps / 100).replace("-", "−") + "%";
  return signPct(bps / 100);
}

type ChipProps = Readonly<{
  coin: RecentCoin; current: boolean; pinned: boolean; change: number | null; hidden: boolean; remove: () => void;
}>;

function CoinChip({ coin, current, pinned, change, hidden, remove }: ChipProps) {
  const { coinType, symbol } = coin;
  const move = change === null ? "unavailable" : changeText(change);
  const title = [symbol, pinned && "Pinned", "24h change " + (hidden ? "hidden" : move)].filter(Boolean).join(" · ");
  return <li className={styles.chip} data-current={current || undefined}>
    <Link href={recentPath(coin)} aria-current={current ? "page" : undefined} aria-label={title} title={title} prefetch={false}>
      <CoinMark coin={{ key: coinType, coinType, iconUrl: coin.iconUrl, symbol }} size={18} showInitial />
      {pinned && !current && <Pin filled />}
      <b dir="auto">{symbol}</b>
      <span data-direction={change === null ? undefined : priceDirection(change)}>{hidden ? HIDDEN_AMOUNT : changeText(change)}</span>
    </Link>
    <IconButton size="xs" className={styles.remove} aria-label={"Remove " + symbol + " from recent coins"} onClick={remove}>
      <CloseIcon />
    </IconButton>
  </li>;
}

type RailProps = Readonly<{ coin: RecentCoin; history: Recents; apply: ReturnType<typeof recentStore>["apply"] }>;

function CoinRail({ coin, history, apply }: RailProps) {
  const list = useRef<HTMLUListElement>(null);
  const pin = useRef<HTMLButtonElement>(null);
  const [edge, setEdge] = useState<"next" | "start" | null>(null);
  const [error, setError] = useState(false);
  const { amountsHidden } = useShellPrefs();
  const moves = useRecentMoves(history.coins, coin.coinType, amountsHidden);
  const pinned = history.pin === coin.coinType;
  const toggle = (pinned ? "Unpin " : "Pin ") + coin.symbol;
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    const measure = () => {
      const max = node.scrollWidth - node.clientWidth;
      if (max <= 1) setEdge(null);
      else setEdge(node.scrollLeft >= max - 1 ? "start" : "next");
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    node.addEventListener("scroll", measure);
    const frame = window.requestAnimationFrame(measure);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      node.removeEventListener("scroll", measure);
    };
  }, [history]);
  return <nav className={styles.row} aria-label="Recent coins">
    <IconButton ref={pin} size="sm" className={styles.pin} aria-label={toggle} title={toggle} aria-pressed={pinned}
      onClick={() => {
        setError(!apply({ kind: "pin", coin }));
        if (list.current) list.current.scrollLeft = 0;
      }}><Pin filled={pinned} /></IconButton>
    <ul className={styles.coins} ref={list}>
      {history.coins.map(item => <CoinChip key={item.coinType} coin={item} current={item.coinType === coin.coinType}
        hidden={amountsHidden} pinned={item.coinType === history.pin} change={moves.get(item.coinType) ?? null}
        remove={() => {
          pin.current?.focus({ preventScroll: true });
          setError(!apply({ kind: "remove", type: item.coinType }));
        }} />)}
    </ul>
    {edge && <IconButton size="xs" aria-label={edge === "next" ? "More recent coins" : "First recent coins"}
      onClick={() => {
        const node = list.current;
        if (node) node.scrollLeft = edge === "start" ? 0 : node.scrollLeft + node.clientWidth * 0.8;
      }}>{edge === "next" ? <NextIcon /> : <PreviousIcon />}</IconButton>}
    {error && <span role="alert" className={styles.warning}>Enable device storage to save changes.</span>}
  </nav>;
}

function SavedCoins({ scope, coin }: Readonly<{ scope: string; coin: RecentCoin }>) {
  const [store] = useState(() => recentStore(scope, coin));
  const history = useSyncExternalStore(store.subscribe, store.snapshot, () => null);
  if (!history || history.coins.length < 2) return null;
  return <CoinRail coin={coin} history={history} apply={store.apply} />;
}

export function RecentCoins(props: CoinVisit) {
  const account = useContext(SocialAccountContext);
  const viewer = useSocialViewer();
  const scope = viewer.sessionPending || viewer.signingOut ? null : historyKey(account);
  const coin = recentCoin(props);
  useRecordVisit(coin);
  return <div className={styles.slot} data-recent-coins="">
    {scope && coin && <SavedCoins key={scope + "/" + coin.coinType} scope={scope} coin={coin} />}
  </div>;
}
