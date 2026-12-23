"use client";

import { useRecordVisit } from "#web/components/social/history/visits.ts";
import { type RefObject, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { HIDDEN_AMOUNT, signPct } from "@blast/core/web/format.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { RouteLink } from "#web/components/blast-ui/NavigationLink.tsx";
import { CloseIcon, NextIcon, PreviousIcon } from "#web/components/blast-ui/Icons.tsx";
import { SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { priceDirection } from "#web/components/blast-ui/blocks/coin/price-change.ts";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { SocialAccountContext } from "../use-social-account.ts";
import { useSocialViewer } from "../SignInGate.tsx";
import { historyKey, recentCoin, recentPath, type CoinVisit, type RecentCoin, type Recents } from "./recent-coins.ts";
import { recentStore } from "./recent-store.ts";
import { useRecentMoves, type RecentMove } from "./use-recent-moves.ts";
import styles from "./RecentCoins.module.css";

function Pin({ filled }: Readonly<{ filled: boolean }>) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth="2">
    <path d="M14 3 21 10 18 11 13 16 13 20 4 11 8 11 13 6Z M8.5 15.5 3 21" />
  </svg>;
}

const compactMove = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1, signDisplay: "always" });

function changeText(bps: number) {
  if (bps === 0) return "0%";
  if (Math.abs(bps) >= 10_000) return compactMove.format(bps / 100).replace("-", "−") + "%";
  return signPct(bps / 100);
}

type ChipProps = Readonly<{
  coin: RecentCoin; current: boolean; pinned: boolean; move?: RecentMove; hidden: boolean; remove?: () => void;
}>;

function chipChange(move: RecentMove | undefined, hidden: boolean) {
  if (hidden) return { text: HIDDEN_AMOUNT, label: "Change hidden" };
  // A raising presale has no market yet: its place stays empty, never a dash.
  if (!move || move.change === null) return { text: "", label: "24h change unavailable" };
  if (move.change === undefined) return { text: null, label: "Loading change" };
  const text = changeText(move.change);
  const period = move.since === undefined ? "24h change " : "Since first price ";
  return { text, label: period + text, direction: priceDirection(move.change) };
}

function CoinChip({ coin, current, pinned, move, hidden, remove }: ChipProps) {
  const { coinType, symbol } = coin;
  const { text, label, direction } = chipChange(move, hidden);
  const title = [symbol, pinned && "Pinned first", label].filter(Boolean).join(" · ");
  return <li className={styles.chip} data-current={current || undefined}>
    <RouteLink href={recentPath(coin)} aria-current={current ? "page" : undefined} aria-label={title} title={title} prefetch={false}
      destinationCoin={current || !move?.name ? undefined : { symbol, name: move.name, kind: move.kind, address: coinType, logo: coin.iconUrl }}>
      <CoinMark coin={{ key: coinType, coinType, iconUrl: coin.iconUrl, symbol }} size={18} showInitial />
      {pinned && !current && <Pin filled />}
      <b dir="auto">{symbol}</b>
      <span data-direction={direction}>{text ?? <SkeletonBox className={styles.loading} />}</span>
    </RouteLink>
    {remove && <IconButton size="xs" className={styles.remove} aria-label={"Remove " + symbol + " from recent coins"} onClick={remove}>
      <CloseIcon />
    </IconButton>}
  </li>;
}

type RailProps = Readonly<{ coin: RecentCoin; history: Recents; store: ReturnType<typeof recentStore>; compact: boolean }>;

function useCoinDestinations({ coin, history, store }: RailProps, browsing: boolean) {
  const { amountsHidden } = useShellPrefs();
  const { moves, excluded, loading } = useRecentMoves(history.coins, coin.coinType, amountsHidden);
  // Only public results can restore links from an older browser session.
  const visible = history.coins.filter(item => moves.has(item.coinType));
  const others = visible.filter(item => item.coinType !== coin.coinType);
  // Keep the first tap stable when separate market batches resolve out of order.
  const waiting = browsing && loading && visible.length < history.coins.length;
  const destinations = browsing && others.length ? others : visible;
  useEffect(() => {
    if (history.coins.some(item => excluded.has(item.presaleId ?? item.coinType))) {
      store.apply({ kind: "exclude", ids: excluded });
    }
  }, [store, history, excluded]);
  return { amountsHidden, moves, destinations, waiting };
}

function ScrollCoins({ list, history, count }: Readonly<{
  list: RefObject<HTMLUListElement | null>; history: Recents; count: number;
}>) {
  const [edge, setEdge] = useState<"next" | "start" | null>(null);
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
    for (const chip of node.children) observer?.observe(chip);
    node.addEventListener("scroll", measure);
    const frame = window.requestAnimationFrame(measure);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      node.removeEventListener("scroll", measure);
    };
  }, [list, history, count]);
  if (!edge) return null;
  return <IconButton size="xs" aria-label={edge === "next" ? "More recent coins" : "First recent coins"}
    onClick={() => {
      const node = list.current;
      if (node) node.scrollTo({ left: edge === "start" ? 0 : node.scrollLeft + node.clientWidth * 0.8 });
    }}>{edge === "next" ? <NextIcon /> : <PreviousIcon />}</IconButton>;
}

function CoinRail(props: RailProps) {
  const { coin, history, store, compact } = props;
  const [editing, setEditing] = useState(false);
  const browsing = compact && !editing;
  const list = useRef<HTMLUListElement>(null);
  const pin = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState(false);
  const { amountsHidden, moves, destinations, waiting } = useCoinDestinations(props, browsing);
  const pinned = history.pin === coin.coinType;
  const toggle = (pinned ? "Unpin " : "Pin ") + coin.symbol + (pinned ? "" : " first");
  return <nav className={styles.row} aria-label="Recent coins" data-browsing={browsing || undefined}>
    {compact && <KitButton className={styles.manage} variant="text" size="lg"
      aria-label={editing ? "Done editing recent coins" : "Recent coins, edit"} aria-expanded={editing}
      aria-description={browsing && pinned ? coin.symbol + " is pinned first" : undefined}
      title={editing ? undefined : "Pin or remove coins"}
      onClick={() => {
        setEditing(!editing);
        if (list.current) list.current.scrollLeft = 0;
      }}>{editing ? "Done" : <Pin filled={pinned} />}</KitButton>}
    {!browsing && <IconButton ref={pin} size="sm" className={styles.pin} aria-label={toggle} title={toggle} aria-pressed={pinned}
      onClick={() => {
        setError(!store.apply({ kind: "pin", coin }));
        if (list.current) list.current.scrollLeft = 0;
      }}><Pin filled={pinned} /></IconButton>}
    <ul className={styles.coins} ref={list}>
      {waiting ? <li aria-hidden="true"><SkeletonBox className={styles.loading} /></li>
        : destinations.map(item => <CoinChip key={item.coinType} coin={item} current={item.coinType === coin.coinType}
          hidden={amountsHidden} pinned={item.coinType === history.pin} move={moves.get(item.coinType)}
          remove={browsing ? undefined : () => {
            pin.current?.focus({ preventScroll: true });
            setError(!store.apply({ kind: "remove", type: item.coinType }));
          }} />)}
    </ul>
    {!browsing && <ScrollCoins list={list} history={history} count={destinations.length} />}
    {error && <span role="alert" className={styles.warning}>Enable device storage to save changes.</span>}
  </nav>;
}

// A pinned coin can precede this one. Wait for the saved order before placing a label.
function PendingTabs() {
  return <div className={styles.pending} aria-hidden="true"><SkeletonBox className={styles.loading} /></div>;
}

function SavedCoins({ scope, coin, tabs }: Readonly<{ scope: string; coin: RecentCoin; tabs: boolean }>) {
  const phone = usePhoneLayout();
  const [store] = useState(() => recentStore(scope, coin));
  const history = useSyncExternalStore(store.subscribe, store.snapshot, () => null);
  if (!history) return tabs ? <PendingTabs /> : null;
  if (history.coins.length < (tabs ? 1 : 2)) return null;
  return <CoinRail coin={coin} history={history} store={store} compact={tabs && phone} />;
}

export function RecentCoins({ tabs = false, raising = false, ...props }: CoinVisit & { tabs?: boolean; raising?: boolean }) {
  const account = useContext(SocialAccountContext);
  const viewer = useSocialViewer();
  const scope = viewer.sessionPending || viewer.signingOut ? null : historyKey(account);
  const coin = recentCoin(props);
  useRecordVisit(coin, !raising);
  return <div className={tabs ? styles.tabs : styles.slot} data-recent-coins={tabs ? "tabs" : ""}>
    {scope && coin ? <SavedCoins key={scope + "/" + coin.coinType} scope={scope} coin={coin} tabs={tabs} />
      : tabs && coin && <PendingTabs />}
  </div>;
}
