"use client";

import styles from "./Leaderboard.module.css";
import clsx from "clsx";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { shortAddress, shortDollars } from "@blast/core/web/format.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { Tile } from "#web/components/blast-ui/kit/Tile";
import {
  KitButton,
  KitButtonLink,
} from "#web/components/blast-ui/kit/KitButton";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton";
import {
  SkeletonRegion,
  SkeletonBox,
  SkeletonText,
} from "#web/components/blast-ui/Skeleton";
import { Ticker } from "#web/components/blast-ui/Ticker";
import { CopyControl } from "#web/components/blast-ui/kit/CopyControl";
import { ExternalIcon, XLogo } from "#web/components/blast-ui/Icons";
import { SplitBar } from "#web/components/blast-ui/SplitBar";
import { Seg } from "#web/components/blast-ui/kit/Seg";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { EmptyState } from "#web/components/blast-ui/EmptyState";
import { amountWithReceived, NEVER_BOUGHT, NO_FIGURE, RECEIVED } from "../coin/holder-line.ts";
import { circulation, coinSales, fillCap, publicX } from "./feed";
import {
  money,
  compactPnl,
  returnOn,
  saleReturn,
  type AccountPlayer,
  type HeldNow,
  type ResultsNow,
} from "./scores";
import { Face } from "./Face";
import { TradeCardButton } from "./TradeCardButton.tsx";
import type {
  SmartMoneyFill as Fill,
  SmartMoneyPage,
} from "@blast/core/modules/social/contracts/smart-money.ts";
import type { TraderSoldCoin } from "@blast/core/modules/social/contracts/trader-results.ts";

const LISTS = ["wins", "losses", "holding"] as const;
type List = (typeof LISTS)[number];
const LABEL: Record<List, string> = { wins: "Wins", losses: "Losses", holding: "Holding" };
const TITLE: Record<List, string> = { wins: "Top wins", losses: "Largest losses", holding: "Top holdings" };
const NONE: Record<List, string> = { wins: "No wins", losses: "No losses", holding: "No coins held" };
const SOLD_COLUMNS = ["Coin", "Sold on", "Avg. entry MC", "Exit MC", "Realized PnL"];
const HELD_COLUMNS = ["Coin", "Held since", "Avg. entry MC", "MC now", "Unrealized PnL"];
/** Lines before "Show all": an open trader must not push the next ones far away. */
const SHOWN = 5;
const ESTIMATED = "Estimated market cap using current circulating supply";

const plural = (n: number, one: string, many: string) =>
  n + " " + (n === 1 ? one : many);
export function tone(value: string | null) {
  if (value === null) return styles.unknown;
  const n = Number(value);
  return n > 0 ? styles.gain : n < 0 ? styles.loss : undefined;
}

// An account is named by its profile alone: never an address or its copy.
function Trader({ p, wins, losses }: { p: AccountPlayer; wins: number; losses: number }) {
  const [handle, link] = useState<string>();
  const callsign = p.callsign;
  useEffect(() => {
    const ctrl = new AbortController();

    publicX({ callsign }, ctrl.signal)
      .then((x) => {
        if (!ctrl.signal.aborted) link(x);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [callsign]);
  const sold = wins + losses;
  const share = Math.round((10000 * wins) / Math.max(1, sold));
  return (
    <div className={styles.trader}>
      <div className={styles.owner}>
        {p.rank > 0 && <b className={styles.numRank}>#{p.rank}</b>}
        <Face name={p.name} callsign={callsign} avatarUrl={p.avatarUrl} />
        <div className={styles.ownerName}>
          <a
            href={"/@" + encodeURIComponent(callsign)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {p.name}
          </a>
          {p.name !== "@" + callsign && (
            <span title={"@" + callsign}>@{callsign}</span>
          )}
        </div>
        {handle && (
          <a
            className={styles.x}
            target="_blank"
            rel="noopener noreferrer"
            href={"https://x.com/" + handle}
          >
            <XLogo />@{handle}
          </a>
        )}
      </div>
      {sold > 0 && (
        <div className={styles.volume}>
          <div>
            <strong className={styles.gain}>{plural(wins, "win", "wins")}</strong>
            <span className={styles.detailCount}>{plural(sold, "coin sold", "coins sold")}</span>
            <strong className={styles.loss}>{plural(losses, "loss", "losses")}</strong>
          </div>
          <SplitBar
            parts={[
              [share, "up", "Wins"],
              [10000 - share, "down", "Losses"],
            ]}
          />
        </div>
      )}
    </div>
  );
}

/** A market cap and the dollars under it. `cap` is undefined until it is read. */
type Side = Readonly<{ label: string; cap: string | undefined; about: string; note: string; exact?: string }>;

const capText = (usd: number | null) => usd === null ? NO_FIGURE : "≈" + shortDollars(usd);
/** What some coins cost or sold for, and the market cap that stood for: the same figure and rounding as the marks on the trade card. */
function soldSide(label: string, word: string, usd: string | null, amount: string | null, supply: string | null | undefined): Side {
  return {
    label,
    cap: supply === undefined ? undefined : capText(fillCap(usd, amount, supply)),
    about: ESTIMATED,
    note: word + " " + compactPnl(usd, false),
    exact: money(usd, false),
  };
}

function SideCell({ className, side }: { className?: string; side: Side }) {
  return (
    <div className={className}>
      <span>{side.label}</span>
      <strong title={side.about}>
        {side.cap ?? <SkeletonText>$00.00K</SkeletonText>}
      </strong>
      <small title={side.exact}>{side.note}</small>
    </div>
  );
}

/** One line of any of the lists: the coin, a date, two market caps, the result and one action. */
function TradeRow({
  ref,
  coin,
  name,
  date,
  entry,
  exit,
  pnl,
  pct,
  action,
}: {
  ref?: Ref<HTMLElement>;
  coin: Readonly<{ coin_type: string; symbol: string; icon_url: string | null }>;
  name: string;
  date: ReactNode;
  entry: Side;
  exit: Side;
  /** Null when there is no result to measure. */
  pnl: string | null;
  pct: string | null;
  action: ReactNode;
}) {
  const { coin_type, symbol } = coin;
  return (
    <article
      ref={ref}
      className={styles.trade}
      aria-label={"$" + symbol + " " + name}
    >
      <div className={styles.coinCell}>
        <a
          title={"$" + symbol}
          href={coinPagePath(coin_type)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={"Open " + symbol + " on Blast"}
        >
          <Tile
            symbol={symbol}
            toneKey={coin_type}
            src={coin.icon_url}
            size="lg"
            decorative
          />
          <span>
            <b>
              <Ticker symbol={symbol} />
            </b>
            <small>{shortAddress(coin_type.split("::")[0]!, 5, 3)}</small>
          </span>
        </a>
        <CopyControl
          size="tile"
          done="Coin type copied"
          aria-label={"Copy " + symbol + " coin type"}
          value={coin_type}
        />
      </div>
      {date}
      <SideCell className={styles.entryCost} side={entry} />
      <SideCell className={styles.exitValue} side={exit} />
      <div className={clsx(styles.pnl, tone(pnl))}>
        <strong title={pnl === null ? NEVER_BOUGHT : money(pnl)}>{compactPnl(pnl)}</strong>
        <b>{saleReturn(pct)}</b>
      </div>
      <div className={styles.cardAction}>{action}</div>
    </article>
  );
}

const dayText = (at: Date) =>
  at.toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** A UTC day with a note under it. A day the history does not say is a dash. */
function Day({ verb, day, children }: { verb: string; day: string | null; children: ReactNode }) {
  return (
    <div className={styles.saleTime}>
      <time dateTime={day ?? undefined} data-verb={verb}>
        {day ? dayText(new Date(day)) : NO_FIGURE} <small>{children}</small>
      </time>
    </div>
  );
}

/** The coin's supply now, read once its row is on screen. Undefined until then, null when it is not known. */
function useSupply(coin: string) {
  const ref = useRef<HTMLElement>(null);
  const [supply, set] = useState<string | null>();
  useEffect(() => {
    let stale = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || stale) return;
      observer.disconnect();
      void circulation(coin).then((s) => {
        if (!stale) set(s);
      });
    });
    observer.observe(ref.current!);
    return () => {
      stale = true;
      observer.disconnect();
    };
  }, [coin]);
  return { ref, supply };
}

function SaleRow({ p, t }: { p: AccountPlayer; t: Fill }) {
  const { ref, supply } = useSupply(t.coin);
  const url = useExplorerUrl("tx", t.digest);
  const sold = new Date(t.timestampMs);
  const date = dayText(sold);
  return (
    <TradeRow
      ref={ref}
      coin={{ coin_type: t.coin, symbol: t.symbol, icon_url: t.icon }}
      name="sale"
      date={
        <a
          className={styles.saleTime}
          href={url ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={"View " + t.symbol + " sale on " + date}
        >
          <time dateTime={sold.toISOString()} data-verb="Sold">
            {date} <small>{sold.toISOString().slice(11, 16)} UTC</small>
          </time>
          <ExternalIcon />
        </a>
      }
      entry={soldSide("Avg. entry MC", "Cost", t.costUsd, t.amount, supply)}
      exit={soldSide("Exit MC", "Sold", t.usd, t.amount, supply)}
      pnl={t.profitUsd}
      pct={t.returnPct}
      action={<TradeCardButton p={p} t={t} />}
    />
  );
}

/** A coin still held. Its cost and result are the bought part's: coins somebody sent have neither. */
function HeldRow({ coin, pending }: { coin: HeldNow; pending: boolean }) {
  const units = (atoms: string) => compactFigure(atoms, coin.decimals) ?? NO_FIGURE;
  const received = BigInt(coin.balance) - BigInt(coin.bought);
  const bought = coin.bought !== "0";
  const cap = (text: string) => coin.cap === null && pending ? undefined : text;
  const cost = compactPnl(coin.cost_usd, false);
  return (
    <TradeRow
      coin={coin}
      name="held"
      date={
        <Day verb="Held since" day={coin.held_since}>
          {bought && received > 0n
            ? amountWithReceived(units(coin.balance), units(received.toString()))
            : units(coin.balance)}
        </Day>
      }
      entry={{
        label: "Avg. entry MC",
        cap: bought ? cap(capText(coin.entryCap)) : NO_FIGURE,
        about: ESTIMATED,
        note: bought ? "Cost " + cost : RECEIVED,
        exact: bought ? money(coin.cost_usd, false) : NEVER_BOUGHT,
      }}
      exit={{
        label: "MC now",
        cap: cap(coin.cap === null ? NO_FIGURE : shortDollars(coin.cap)),
        about: "Market cap now",
        note: "Value " + compactPnl(coin.value_usd, false),
        exact: money(coin.value_usd, false),
      }}
      pnl={bought ? coin.pnl_usd : null}
      pct={returnOn(coin.pnl_usd, coin.cost_usd)}
      action={
        <KitButtonLink
          className={toolbar.action}
          href={coinPagePath(coin.coin_type)}
          intent
          aria-label={"Trade " + coin.symbol}
        >
          Trade
        </KitButtonLink>
      }
    />
  );
}

function Placeholders({ count }: { count: number }) {
  return (
    <SkeletonRegion label="Loading trades">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={styles.trade + " " + styles.placeholder}>
          <div className={styles.coinCell}>
            <SkeletonBox className={styles.coinGhost} />
            <div className={styles.ghostPair}>
              <SkeletonText>$BLAST</SkeletonText>
              <SkeletonText>0x123…abc</SkeletonText>
            </div>
          </div>
          {["saleTime", "entryCost", "exitValue", "pnl"].map((k) => (
            <div key={k} className={styles[k]}>
              {k === "entryCost" || k === "exitValue" ? (
                <span>
                  <SkeletonText>Entry MC</SkeletonText>
                </span>
              ) : null}
              <strong>
                <SkeletonText>$000.00</SkeletonText>
              </strong>
              <small>
                <SkeletonText>00.00%</SkeletonText>
              </small>
            </div>
          ))}
          <div className={styles.cardAction}>
            <SkeletonBox className={styles.cardGhost} />
          </div>
        </div>
      ))}
    </SkeletonRegion>
  );
}

function TradeColumns({ labels, pending = false }: { labels: readonly string[]; pending?: boolean }) {
  return (
    <div className={styles.columns} aria-hidden="true">
      {labels.map((label) => (
        <span key={label}>{pending ? <SkeletonText>{label}</SkeletonText> : label}</span>
      ))}
    </div>
  );
}

/** The room for a list, so what stands under it stays where it is. */
const roomFor = (rows: number) => Math.min(SHOWN, Math.max(1, rows));

/** Before the first read we know how many coins the trader holds, but not how many were sold. */
export function HistorySkeleton({ held = 1 }: { held?: number }) {
  return (
    <div className={styles.detail}>
      <div className={styles.trader} aria-hidden="true">
        <div className={styles.owner}>
          <SkeletonBox className={styles.walletFace} round />
          <SkeletonText>Account name</SkeletonText>
        </div>
        <div className={styles.volume}><SkeletonBox className={styles.cardGhost} /></div>
      </div>
      <div className={styles.tradeTools} aria-hidden="true">
        <h2><SkeletonText>Top wins</SkeletonText></h2>
        <SkeletonBox className={styles.tabsGhost} />
      </div>
      <TradeColumns labels={SOLD_COLUMNS} pending />
      <div className={styles.results} data-rows={roomFor(held)}>
        <Placeholders count={Math.min(3, Math.max(1, held))} />
      </div>
    </div>
  );
}

export function CantLoad({ again }: { again: () => void }) {
  return (
    <EmptyState
      role="alert"
      title="Can’t load trades"
      compact
      action={<KitButton onClick={again}>Try again</KitButton>}
    />
  );
}

/**
 * Appends an older page without repeating a trade. A repeated cursor, or a page
 * with nothing new (a cycle), ends the history rather than loading forever.
 */
function appendOlder(page: SmartMoneyPage, next: SmartMoneyPage): SmartMoneyPage {
  const seen = new Set(page.trades.map((t) => t.position));
  const fresh = next.trades.filter((t) => !seen.has(t.position));
  return {
    ...next,
    next: next.next === page.next || !fresh.length ? null : next.next,
    trades: [...page.trades, ...fresh],
  };
}

const OLDER = {
  loading: <SkeletonText>Load older sales</SkeletonText>,
  ready: "Load older sales",
  failed: "Retry older sales",
};

/** The single sales behind one coin's line, the newest first, each with its card. */
function CoinSales({ id, p, coin }: { id: string; p: AccountPlayer; coin: TraderSoldCoin }) {
  const [page, set] = useState<SmartMoneyPage>();
  const [ask, again] = useState<{ before?: string }>({});
  const [status, mark] = useState<keyof typeof OLDER>("loading");
  useEffect(() => {
    const ctrl = new AbortController();
    coinSales(p.callsign, coin.coin_type, ctrl.signal, ask.before)
      .then((next) => {
        if (ctrl.signal.aborted) return;
        set((prev) => (prev && ask.before ? appendOlder(prev, next) : next));
        mark("ready");
      })
      .catch(() => {
        if (!ctrl.signal.aborted) mark("failed");
      });
    return () => ctrl.abort();
  }, [p.callsign, coin.coin_type, ask]);
  function load(before?: string) {
    mark("loading");
    again({ before });
  }
  const older = page?.next;
  const whole = page !== undefined && addsUp(page.trades, coin);
  // Sales that do not add up to the line above them are not its sales. A first page of many cannot tell yet.
  const listed = whole || Boolean(older ?? ask.before);
  return (
    <section id={id} className={styles.sales} aria-label={"Sales of $" + coin.symbol}>
      {!page && status === "loading" && <Placeholders count={1} />}
      {!page && status === "failed" && <CantLoad again={() => load()} />}
      {listed && page?.trades.map((t) => <SaleRow key={t.position} p={p} t={t} />)}
      {older && (
        <KitButton block size="lg" disabled={status === "loading"} onClick={() => load(older)}>
          {OLDER[status]}
        </KitButton>
      )}
      {page && !older && !whole && (
        <p className={styles.endNote}>
          {listed ? "Some sales of this coin are not listed." : "The sales of this coin are not listed one by one."}
        </p>
      )}
    </section>
  );
}

/** Whether the sales make the line's result. Each one is rounded to a cent. */
function addsUp(trades: readonly Fill[], coin: TraderSoldCoin) {
  const made = trades.reduce((sum, t) => sum + Number(t.profitUsd ?? NaN), 0);
  return trades.length > 0 && Math.abs(made - Number(coin.pnl_usd)) < 0.01 * (trades.length + 1);
}

/** A coin sold, all its sales in one line. "Sales" opens them one by one; another line stays as it is, so the pressed button never moves. */
function SoldRow({ p, coin }: { p: AccountPlayer; coin: TraderSoldCoin }) {
  const [open, toggle] = useState(false);
  const panel = useId();
  const { ref, supply } = useSupply(coin.coin_type);
  return (
    <>
      <TradeRow
        ref={ref}
        coin={coin}
        name="sold"
        date={<Day verb="Sold" day={coin.sold_on}>{plural(coin.sales, "sale", "sales")}</Day>}
        entry={soldSide("Avg. entry MC", "Cost", coin.cost_usd, coin.amount, supply)}
        exit={soldSide("Exit MC", "Sold", coin.sold_usd, coin.amount, supply)}
        pnl={coin.pnl_usd}
        pct={returnOn(coin.pnl_usd, coin.cost_usd)}
        action={
          <DisclosureButton
            className={toolbar.action}
            aria-expanded={open}
            aria-controls={open ? panel : undefined}
            aria-label={"Sales of " + coin.symbol}
            onClick={() => toggle(!open)}
          >
            Sales
          </DisclosureButton>
        }
      />
      {/* A new sale of the coin reads its list again. */}
      {open && <CoinSales key={coin.amount} id={panel} p={p} coin={coin} />}
    </>
  );
}

/** A list's lines, the first five until "Show all". The server sends the biggest 50 coins of a longer list. */
function Lines({ lines, total }: { lines: readonly ReactNode[]; total: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, SHOWN);
  const cut = total > lines.length;
  const showAll = (cut ? "Show top " : "Show all ") + lines.length;
  return (
    <div>
      {shown}
      {cut && shown.length === lines.length && <p className={styles.endNote}>{lines.length} of {total} coins</p>}
      {lines.length > SHOWN && (
        <KitButton size="sm" variant="text" block aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : showAll}
        </KitButton>
      )}
    </div>
  );
}

/** What the figure is the sum of: the coins sold at a gain, those sold at a loss, and those still held. */
export function History({
  p,
  results,
  pending,
}: {
  p: AccountPlayer;
  results: ResultsNow;
  /** Whether the market caps are still on their way. */
  pending: boolean;
}) {
  const [list, choose] = useState<List>(
    () => LISTS.find((name) => results[name].total > 0) ?? "holding",
  );
  const { total } = results[list];
  // Every list keeps the height of the longest one, so a tab moves nothing.
  const longest = Math.max(...LISTS.map((name) => results[name].total));
  const lines =
    list === "holding"
      ? results.holding.coins.map((coin) => <HeldRow key={coin.coin_type} coin={coin} pending={pending} />)
      : results[list].coins.map((coin) => <SoldRow key={coin.coin_type} p={p} coin={coin} />);
  return (
    <section className={styles.detail} aria-label={"Trades by @" + p.callsign}>
      <Trader p={p} wins={results.wins.total} losses={results.losses.total} />
      <div className={styles.tradeTools}>
        <h2>{TITLE[list]}</h2>
        <Seg
          size="lg"
          fit
          className={clsx(toolbar.control, styles.outcomes)}
          aria-label="Trade outcome"
          items={LISTS.map((name) => ({
            value: name,
            label: (
              <span className={styles.outcome}>
                <span>{LABEL[name]}</span>{" "}
                <b className={tone(results[name].usd)} title={money(results[name].usd)}>
                  {compactPnl(results[name].usd)}
                </b>
              </span>
            ),
          }))}
          value={list}
          onValueChange={choose}
        />
      </div>
      <TradeColumns labels={list === "holding" ? HELD_COLUMNS : SOLD_COLUMNS} />
      <div className={styles.results} data-rows={roomFor(longest)} data-long={longest > SHOWN || undefined}>
        {total > 0 ? (
          <Lines key={list} lines={lines} total={total} />
        ) : (
          <div className={styles.none}>
            <EmptyState compact title={NONE[list]} />
          </div>
        )}
      </div>
    </section>
  );
}
