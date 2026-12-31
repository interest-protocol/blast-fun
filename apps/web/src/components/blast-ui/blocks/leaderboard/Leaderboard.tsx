"use client";
import styles from "./Leaderboard.module.css";
import clsx from "clsx";
import {
  useCallback,
  useMemo,
  useState,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { ClockIcon, SearchIcon } from "../../Icons.tsx";
import { Pager } from "#web/components/blast-ui/Pager";
import { CoinMark } from "#web/components/blast-ui/CoinMark";
import { Ticker } from "#web/components/blast-ui/Ticker";
import { Face } from "./Face";
import { OwnPlaceBar, YouTag, useOwnPlace, type BoardViewer } from "./OwnPlace";
import { isOwn, type LoadFigure } from "./own-place";
import place from "./OwnPlace.module.css";
import { EmptyState } from "#web/components/blast-ui/EmptyState";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { PageHeader } from "#web/components/blast-ui/PageHeader";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import type {
  HomeTrader,
  HomeTraderHolding,
  HomeTradersPage,
} from "@blast/core/modules/social/contracts/home.ts";
import type { HomeTraderResults } from "@blast/core/modules/social/contracts/trader-results.ts";
import { FIRST_BOARD, traders, placeFigure, accountResults, boardInterval, type BoardQuery } from "./feed";
import {
  SCORE_LABEL,
  accountOf,
  accountPlayer,
  noHoldings,
  resultsNow,
  shownHoldings,
  pnlAsOf,
  leaderOf,
  tied,
  money,
  boardPnl,
  type CoinNow,
  type ResultsNow,
} from "./scores";
import { Helmet, StageLights } from "./art";
import { CantLoad, History, HistorySkeleton } from "./trades";
import { tone } from "./tone.ts";
import { Effects, Fireworks } from "./effects";
import { Collapse } from "#web/components/blast-ui/Collapse";
import {
  SkeletonRegion,
  SkeletonBox,
  SkeletonRows,
  SkeletonText,
} from "#web/components/blast-ui/Skeleton";

const surface = "k-card " + fade.surface;
const SCORE_HELP =
  "Realized + unrealized across linked wallets on Blast coins, in USD";
/** What the ranking counts. A phone keeps the window on the line and the rest behind a tap. */
const BASIS = <>
  <span className={styles.ruleWide}>All time: realized + unrealized across linked wallets</span>
  <span className={styles.rulePhone}>
    <KitPopover>
      <KitPopoverTrigger className={styles.ruleAsk} openOnHover aria-label={`All time. ${SCORE_HELP}`}>All time</KitPopoverTrigger>
      <KitPopoverNote align="start">{SCORE_HELP}</KitPopoverNote>
    </KitPopover>
  </span>
</>;
const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_MAX_LENGTH = 128;
const PILE = 3;

type LoadAccount = typeof accountResults;
/** The prices of the coins the opened account holds. The page that draws the board reads them. */
export type LiveCoins = Readonly<{
  watch: (coins: readonly Readonly<{ coinType: string; symbol: string }>[]) => void;
  now: (coinType: string) => CoinNow | undefined;
  pending: boolean;
}>;
const NO_PRICES: LiveCoins = { watch: () => {}, now: () => undefined, pending: false };

type Actions = {
  select: (t: HomeTrader) => void;
  warm: (t: HomeTrader) => void;
};
type Select = Actions & { selected?: HomeTrader };
/** The opened account's figure at the prices now; the board's own until its results are read. */
type OpenedFigure = { openedPnl?: string };
/** The reader's own account, and the ref its name on the page takes. */
type Own = { callsign?: string; nameRef: Ref<HTMLElement> };

const count = (n: number) => n.toLocaleString("en-US");
const holdingKey = (h: HomeTraderHolding) => h.launch_id ?? h.presale_id!;
function Pnl({ value }: { value: string | null }) {
  return (
    <strong
      className={tone(value)}
      title={value === null ? undefined : money(value)}
    >
      {boardPnl(value)}
    </strong>
  );
}

// Wraps between "as of", the day and the time, never inside them, so the
// other-day form fits the phone's score column.
function AsOf({ t, clockMs }: { t: HomeTrader; clockMs: number }) {
  const at = pnlAsOf(t.pnl_as_of_ms, clockMs);
  if (!at) return null;
  return (
    <small className={styles.asOf}>
      <span className={styles.keep}>as of</span>{" "}
      {at.day && (
        <>
          <span className={styles.keep}>{at.day},</span>{" "}
        </>
      )}
      <span className={styles.keep}>{at.time}</span>
    </small>
  );
}

/** The rank as read aloud ("Rank 4, tied"); "#" only on the podium. */
function RankText({
  rank,
  tie,
  hash = false,
}: {
  rank: number | null | undefined;
  tie: boolean;
  hash?: boolean;
}) {
  if (rank == null) return <>—</>;
  return (
    <>
      <span className="sr-only">Rank </span>
      {hash && "#"}
      {rank}
      {tie && <span className="sr-only">, tied</span>}
    </>
  );
}

function HoldingMark({ h }: { h: HomeTraderHolding }) {
  return (
    <CoinMark
      coin={{
        key: holdingKey(h),
        iconUrl: h.icon_url,
        symbol: h.symbol,
        coinType: h.coin_type,
      }}
      size={18}
    />
  );
}

/** Up to three coin marks, the largest holding's ticker and how many more, or why there are none. */
function TopHoldings({ t }: { t: HomeTrader }) {
  const held = shownHoldings(t);
  if (!held.length) return <span className={styles.noHoldings}>{noHoldings(t)}</span>;
  const more = Math.max(t.holdings_total ?? held.length, held.length) - 1;
  return (
    <span className={styles.holdings}>
      <span className={styles.pile} aria-hidden="true">
        {held.slice(0, PILE).map((h) => (
          <HoldingMark key={holdingKey(h)} h={h} />
        ))}
      </span>
      <Ticker symbol={held[0]!.symbol} />
      {more > 0 && (
        <>
          <span className={styles.more} aria-hidden="true">
            +{more}
          </span>
          <span className="sr-only">
            {" and " + more + (more === 1 ? " more holding" : " more holdings")}
          </span>
        </>
      )}
    </span>
  );
}

function warmHandlers(t: HomeTrader, open: boolean, warm: Actions["warm"]) {
  return {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (event.pointerType === "mouse" && event.button === 0 && !open)
        warm(t);
    },
    onFocus: (event: FocusEvent<HTMLButtonElement>) => {
      if (event.currentTarget.matches(":focus-visible") && !open) warm(t);
    },
  };
}

function Podium({
  top,
  rows,
  clockMs,
  selected,
  openedPnl,
  select,
  warm,
  mine,
}: Select & OpenedFigure & {
  mine: Own;
  top: readonly HomeTrader[];
  rows: readonly HomeTrader[];
  clockMs: number;
}) {
  const celebrate = selected ? top.indexOf(selected) + 1 : 0;
  return (
    <Effects>
      <div className={styles.stage}>
        <div className={styles.sky}>
          <StageLights />
          <div className={styles.beam} />
          <div className={styles.beam + " " + styles.reverse} />
          <Fireworks celebrate={celebrate || undefined} />
        </div>
        <ol className={styles.stands} aria-label="Podium">
          {/* Places follow the order served; a tie keeps its shared rank. */}
          {top.map((t, i) => {
            const account = accountOf(t);
            const open = selected === t;
            const tie = tied(t, rows);
            const me = isOwn(t, mine.callsign);
            return (
              <li
                className={styles.stand}
                key={t.key}
                data-stat={t.key}
                data-place={i + 1}
              >
                <div className={styles.champ}>
                  <Helmet rank={i + 1} />
                </div>
                <div className={styles.step}>
                  <span
                    className={styles.place}
                    title={tie ? "Tied for #" + t.rank : undefined}
                  >
                    <RankText rank={t.rank} tie={tie} hash />
                    {me && <span className={place.stepYou}> You</span>}
                  </span>
                  <div className={styles.podiumName} ref={me ? mine.nameRef as Ref<HTMLDivElement> : undefined}>
                    <Face
                      name={account.name}
                      callsign={account.callsign}
                      avatarUrl={account.avatarUrl}
                    />
                    <b className={styles.handle} title={account.name}>
                      {account.name}
                    </b>
                  </div>
                  <Pnl value={(open && openedPnl) || t.portfolio.pnl_usd} />
                  <span className={styles.count}>
                    <AsOf t={t} clockMs={clockMs} />
                  </span>
                  <DisclosureButton
                    data-row-disclosure=""
                    size="md"
                    variant="ghost"
                    aria-expanded={open}
                    aria-label={"Trades for " + account.name}
                    {...warmHandlers(t, open, warm)}
                    onClick={() => select(t)}
                  >
                    Trades
                  </DisclosureButton>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </Effects>
  );
}

// Collapse handles open and close. While it stays open, follow the new
// account’s measured content height without replaying the entrance.
function FollowHeight({
  identity,
  children,
}: {
  identity: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current!;
    const content = node.firstElementChild!;
    const observer = new ResizeObserver(() => {
      node.style.height = content.getBoundingClientRect().height + "px";
    });
    observer.observe(content, { box: "border-box" });
    return () => observer.disconnect();
  }, [identity]);
  return (
    <div ref={box} className={styles.podiumHistory}>
      {children}
    </div>
  );
}

/** An opened account's results. Null while no lists are kept for it, undefined when the read failed. */
type AccountRead = Readonly<{ callsign: string; results: HomeTraderResults | null | undefined }>;

/** Reads the opened account's results, and again with each refresh of the board. A refresh without an answer or without lists keeps the last ones. */
function useAccountResults(callsign: string | null | undefined, clockMs: number, load: LoadAccount) {
  const [read, set] = useState<AccountRead>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!callsign) return;
    const ctrl = new AbortController();
    const show = (results: AccountRead["results"]) => {
      if (!ctrl.signal.aborted)
        set((prev) => (!results && prev?.callsign === callsign && prev.results ? prev : { callsign, results }));
    };
    load(callsign, ctrl.signal).then(show, () => show(undefined));
    return () => ctrl.abort();
  }, [callsign, clockMs, attempt, load]);
  const again = useCallback(() => {
    set(undefined);
    retry((i) => i + 1);
  }, []);
  return { read, again };
}

/** What an account's figure is made of: its wins, its losses and the coins it still holds. */
function AccountDetail({
  t,
  read,
  now,
  live,
  again,
  clockMs,
}: {
  t: HomeTrader;
  read: AccountRead | undefined;
  now: ResultsNow | null | undefined;
  live: LiveCoins;
  again: () => void;
  clockMs: number;
}) {
  const player = useMemo(() => accountPlayer(t, clockMs), [t, clockMs]);
  const held = read?.results?.holding.coins;
  const { watch, pending } = live;
  useEffect(() => {
    if (!held) return;
    watch(held.map((coin) => ({ coinType: coin.coin_type, symbol: coin.symbol })));
    return () => watch([]);
  }, [held, watch]);

  let body: ReactNode;
  if (player && !read) body = <HistorySkeleton />;
  else if (player && read?.results === undefined) body = <CantLoad again={again} />;
  else if (player && now) body = <History key={player.callsign} p={player} results={now} pending={pending} />;
  else {
    body = (
      <EmptyState compact title="Trades aren’t ready yet">
        They show here once this account’s total is up to date.
      </EmptyState>
    );
  }
  return <div className={styles.account}>{body}</div>;
}

function Row({
  t,
  tie,
  open,
  openedPnl,
  clockMs,
  select,
  warm,
  mine,
}: Actions & OpenedFigure & { mine: Own; t: HomeTrader; tie: boolean; open: boolean; clockMs: number }) {
  const account = accountOf(t);
  const me = isOwn(t, mine.callsign);
  return (
    <li
      className={clsx(styles.row, styles.entry, me && place.ownRow, open && styles.selected)}
      data-stat={t.key}
      data-place={t.rank ?? undefined}
    >
      <b className={styles.rank}>
        <RankText rank={t.rank} tie={tie} />
      </b>
      <div className={styles.identity} ref={me ? mine.nameRef as Ref<HTMLDivElement> : undefined}>
        <Face name={account.name} callsign={account.callsign} avatarUrl={account.avatarUrl} />
        <div>
          <span className={place.named}>
            <b title={account.name}>{account.name}</b>
            {me && <YouTag />}
          </span>
          {account.handle && (
            <span className={styles.accountHandle}>{account.handle}</span>
          )}
        </div>
      </div>
      <div className={styles.top}>
        <TopHoldings t={t} />
      </div>
      <div className={styles.score}>
        <Pnl value={(open && openedPnl) || t.portfolio.pnl_usd} />
        <AsOf t={t} clockMs={clockMs} />
      </div>
      <DisclosureButton
        data-row-disclosure=""
        size="sm"
        iconOnly
        aria-label={"Trades for " + account.name}
        aria-expanded={open}
        {...warmHandlers(t, open, warm)}
        onClick={() => select(t)}
      />
    </li>
  );
}

/** The podium celebrates gains only: the leading accounts in profit, up to three. */
function podiumPlaces(rows: readonly HomeTrader[], podium: boolean): number {
  if (!podium) return 0;
  const limit = Math.min(3, rows.length);
  let places = 0;
  while (places < limit && Number(rows[places]!.portfolio.pnl_usd) > 0) places++;
  return places;
}

/** The accounts below the podium, with the open account's detail under its row. */
function AccountList({
  table,
  rows,
  shown,
  panel,
  selected,
  openedPnl,
  select,
  warm,
  clockMs,
  mine,
}: Select & OpenedFigure & {
  mine: Own;
  table: readonly HomeTrader[];
  rows: readonly HomeTrader[];
  shown: HomeTrader | undefined;
  panel: (as: "li" | "div") => ReactNode;
  clockMs: number;
}) {
  // A podium account's detail sits on its own, outside the list.
  if (!table.length) return <div className={surface}>{panel("div")}</div>;
  // One flat, keyed list, so the detail stays mounted as it moves between rows.
  const items: ReactNode[] = [];
  if (!table.includes(shown!)) items.push(panel("li"));
  items.push(<AccountColumns key="labels" />);
  for (const t of table) {
    items.push(
      <Row
        key={t.key}
        t={t}
        tie={tied(t, rows)}
        open={selected === t}
        openedPnl={openedPnl}
        clockMs={clockMs}
        select={select}
        warm={warm}
        mine={mine}
      />,
    );
    if (t === shown) items.push(panel("li"));
  }
  return (
    <div className={surface}>
      <ul className={styles.list} aria-label="Accounts">
        {items}
      </ul>
    </div>
  );
}

function AccountColumns({ pending = false }: { pending?: boolean }) {
  const Tag = pending ? "div" : "li";
  const label = (text: string) => pending ? <SkeletonText>{text}</SkeletonText> : text;
  return (
    <Tag className={clsx(styles.row, styles.labels)} aria-hidden="true">
      <span>{label("#")}</span>
      <span>{label("Account")}</span>
      <span className={styles.top}>{label("Top holdings")}</span>
      <span title={SCORE_HELP}>{label(SCORE_LABEL)}</span>
    </Tag>
  );
}

function Standings({
  data,
  podium,
  selected,
  select,
  warm,
  loadAccount,
  live,
  mine,
}: Select & {
  mine: Own;
  data: HomeTradersPage;
  podium: boolean;
  loadAccount: LoadAccount;
  live: LiveCoins;
}) {
  const rows = data.traders;
  const places = podiumPlaces(rows, podium);
  const top = rows.slice(0, places);
  const table = rows.slice(places);
  // Resolve the closing account against the latest list. Base UI unmounts its
  // content as soon as the exit transition finishes.
  const [lastKey, remember] = useState(selected?.key);
  if (selected && selected.key !== lastKey) remember(selected.key);
  const shown = selected ?? rows.find((t) => t.key === lastKey);
  const { read, again } = useAccountResults(selected && accountOf(selected).callsign, data.clock_ms, loadAccount);
  const own = shown && read?.callsign === accountOf(shown).callsign ? read : undefined;
  const now = own?.results && resultsNow(own.results, live.now);
  const openedPnl = now?.pnlUsd;
  // Keep the same disclosure mounted across podium switches and rank changes;
  // a list item itself inside the list, so the list holds only items.
  const panel = (As: "li" | "div") => (
    <As key="account-detail">
      <Collapse open={!!selected} keepMounted={false}>
        {shown && (
          <FollowHeight identity={shown.key}>
            <AccountDetail
              key={shown.key}
              t={shown}
              read={own}
              now={now}
              live={live}
              again={again}
              clockMs={data.clock_ms}
            />
          </FollowHeight>
        )}
      </Collapse>
    </As>
  );
  return (
    <div className={clsx(styles.board, (table.at(-1)?.rank ?? 0) > 99 && styles.longRanks)}>
      {top.length > 0 && (
        <Podium
          {...{ top, rows, selected, openedPnl, select, warm, mine }}
          clockMs={data.clock_ms}
        />
      )}
      {(table.length > 0 || shown) && (
        <div className={styles.split}>
          <AccountList
            {...{ table, rows, shown, panel, selected, openedPnl, select, warm, mine }}
            clockMs={data.clock_ms}
          />
        </div>
      )}
    </div>
  );
}

type Loaded = { data: HomeTradersPage; query: BoardQuery };
const same = (a: BoardQuery, b: BoardQuery) =>
  a.search === b.search && a.page === b.page;
function takeover(leader: HomeTrader | undefined, prior: string | undefined) {
  return prior && leader && leader.key !== prior
    ? accountOf(leader).name + " took the lead"
    : "";
}

function Updated({ failed, data }: { failed: boolean; data?: HomeTradersPage }) {
  return (
    <span className={styles.updated} title="Refreshes every minute">
      <ClockIcon size={16} strokeWidth={2} />
      {failed ? "Last updated" : "Updated"}{" "}
      <b>
        {data ? (
          new Date(data.clock_ms).toISOString().slice(11, 16) + " UTC"
        ) : (
          <SkeletonText>00:00 UTC</SkeletonText>
        )}
      </b>
    </span>
  );
}

function accountCount(data: HomeTradersPage) {
  if (!data.traders.length && !data.search) return null;
  const matches = data.search ? count(data.total) + " of " : "";
  return matches + count(data.global_total) + (data.global_total === 1 ? " account" : " accounts");
}

function Tools({
  data,
  failed,
  draft,
  edit,
  searchNow,
  start,
}: {
  data?: HomeTradersPage;
  failed: boolean;
  draft: string;
  edit: (draft: string) => void;
  searchNow: () => void;
  start: Ref<HTMLDivElement>;
}) {
  return (
    <div className={styles.tools} ref={start}>
      <FieldBox size="md" className={clsx(toolbar.control, styles.search)}>
        <SearchIcon />
        <FieldBoxInput
          type="search"
          enterKeyHint="search"
          aria-label="Search accounts"
          placeholder="Search name or @handle"
          autoComplete="off"
          spellCheck={false}
          maxLength={SEARCH_MAX_LENGTH}
          value={draft}
          onChange={(event) => edit(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing)
              searchNow();
          }}
        />
      </FieldBox>
      {/* Mounted while empty so a search's new count is announced. */}
      <span className={styles.total} role="status">
        {/* "0 of N accounts" too: the status announces a search with no match. */}
        {data ? accountCount(data) : !failed && <SkeletonText>000 accounts</SkeletonText>}
      </span>
    </div>
  );
}

function StandingsSkeleton({ podium }: { podium: boolean }) {
  return (
    <SkeletonRegion label="Loading leaderboard" className={styles.board}>
      {podium && (
        <div className={styles.stands} aria-hidden="true">
          {[1, 2, 3].map((place) => (
            <div className={styles.stand} key={place} data-place={place}>
              <SkeletonBox className={styles.champ} round />
              <div className={styles.step}>
                <span className={styles.place}><SkeletonText>#0</SkeletonText></span>
                <div className={styles.podiumName}>
                  <SkeletonBox className={styles.walletFace} round />
                  <SkeletonText>Account</SkeletonText>
                </div>
                <strong><SkeletonText>+$000</SkeletonText></strong>
                <span className={styles.count} />
                <SkeletonBox className={styles.tradesGhost} />
              </div>
            </div>
          ))}
        </div>
      )}
      <div className={surface}>
        <AccountColumns pending />
        <SkeletonRows count={5} rowClassName={clsx(styles.row, styles.entry)}>
          <b className={styles.rank}><SkeletonText>00</SkeletonText></b>
          <div className={styles.identity}>
            <SkeletonBox className={styles.walletFace} round />
            <div>
              <b><SkeletonText>Account name</SkeletonText></b>
              <span className={styles.accountHandle}><SkeletonText>@handle</SkeletonText></span>
            </div>
          </div>
          <span className={styles.top}><SkeletonText>Holding</SkeletonText></span>
          <div className={styles.score}><strong><SkeletonText>+$000.00</SkeletonText></strong></div>
        </SkeletonRows>
      </div>
    </SkeletonRegion>
  );
}

function Body({
  data,
  current,
  error,
  retry,
  clearSearch,
  turn,
  ...standings
}: Select & {
  data?: HomeTradersPage;
  current: boolean;
  error?: string;
  retry: () => void;
  clearSearch: () => void;
  turn: (page: number) => void;
  podium: boolean;
  loadAccount: LoadAccount;
  live: LiveCoins;
  mine: Own;
}) {
  if (error)
    return (
      <EmptyState
        role="alert"
        title={error}
        action={<KitButton onClick={retry}>Try again</KitButton>}
      />
    );
  if (!data) return <StandingsSkeleton podium={standings.podium} />;
  if (data.traders.length)
    return (
      <>
        <Standings data={data} {...standings} />
        <Pager
          className={styles.pager}
          what="accounts"
          page={data.page}
          pages={Math.max(1, Math.ceil(data.total / data.limit))}
          pending={!current}
          onPage={turn}
        />
      </>
    );
  if (data.search)
    return (
      <EmptyState
        role="status"
        title={"No accounts match “" + data.search + "”"}
        action={<KitButton onClick={clearSearch}>Clear search</KitButton>}
      />
    );
  return <EmptyState title="No ranked accounts yet" />;
}

function boardView(draft: string, query: BoardQuery, loaded?: Loaded, failedQuery?: BoardQuery) {
  // Keep a page turn or refresh in place. A different search, including
  // clearing the field, needs its own layout as soon as the draft changes.
  const search = draft.trim();
  const data = loaded?.query.search === search ? loaded.data : undefined;
  const current = !!loaded && same(loaded.query, query);
  const failed = !!failedQuery && same(failedQuery, query) && query.search === search;
  const error = failed && !current
    ? loaded ? "Can’t load accounts" : "Can’t load rankings"
    : undefined;
  const podium = data ? !data.search && data.page === 1 : !search;
  const showTools = !!(search || query.search) || (loaded ? loaded.data.global_total > 0 : !failed);
  return { search, data, current, failed, error, podium, showTools };
}

export function Leaderboard({
  load = traders,
  loadAccount = accountResults,
  live = NO_PRICES,
  last,
  viewer,
  figure = placeFigure,
}: {
  viewer?: BoardViewer;
  figure?: LoadFigure;
  load?: typeof traders;
  loadAccount?: LoadAccount;
  live?: LiveCoins;
  /** The first page as last read. It stays on screen, with its own time, while the page is read again. */
  last?: HomeTradersPage;
}) {
  const [draft, edit] = useState("");
  const [query, setQuery] = useState<BoardQuery>(FIRST_BOARD);
  const [loaded, set] = useState<Loaded | undefined>(last && { data: last, query: FIRST_BOARD });
  const [pass, announce] = useState("");
  const prior = useRef<string | undefined>(undefined);
  // A failure belongs to the query that failed: asking another page or search
  // never shows the last one's error while the new read is in flight.
  const [failedQuery, fail] = useState<BoardQuery>();
  // A new ask forgets the last failure, so returning to a page that failed
  // shows its pending state, not its old error, while it loads again.
  const ask = useCallback((next: BoardQuery) => {
    fail(undefined);
    setQuery(next);
  }, []);
  // Back from a trader opens the search and page it was left on.
  useListContent("leaderboard", draft.trim() === query.search ? query : { search: draft.trim(), page: 1 }, (saved) => {
    edit(saved.search);
    ask(saved);
  }, { restoreOnMount: true });
  const [attempt, retry] = useState(0);
  const [openKey, focus] = useState<string>();
  const start = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const search = draft.trim();
    if (search === query.search) return;
    const timer = window.setTimeout(
      () => ask({ search, page: 1 }),
      SEARCH_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [ask, draft, query.search]);

  const { search, data, current, failed, error, podium, showTools } = boardView(draft, query, loaded, failedQuery);
  const { callsign, nameRef, passed, stop, bar } = useOwnPlace({ viewer, data, load, figure, ask });
  const arrived = useEffectEvent(passed);
  const missed = useEffectEvent(stop);

  useEffect(() => {
    let ctrl: AbortController | undefined;
    let timer: number;
    let due = 0;
    function show(data: HomeTradersPage) {
      // Only the unsearched first page knows who leads.
      if (!data.search && data.page === 1) {
        const leader = leaderOf(data.traders);
        announce(takeover(leader, prior.current));
        // A tie keeps the last sole leader, so the next takeover still reads.
        if (leader) prior.current = leader.key;
      }
      focus((prev) =>
        prev && data.traders.some((t) => t.key === prev) ? prev : undefined,
      );
      set({ data, query });
      fail(undefined);
      arrived(data);
    }
    function refresh() {
      window.clearTimeout(timer);
      ctrl?.abort();
      if (document.hidden) return;
      if (due > Date.now()) {
        timer = window.setTimeout(refresh, due - Date.now());
        return;
      }
      const request = new AbortController();
      ctrl = request;
      void load(query, request.signal)
        .then((data) => {
          if (!request.signal.aborted) show(data);
        })
        .catch(() => {
          if (request.signal.aborted) return;
          fail(query);
          missed();
        })
        .finally(() => {
          if (!request.signal.aborted) {
            due = Date.now() + boardInterval;
            timer = window.setTimeout(refresh, boardInterval);
          }
        });
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      ctrl?.abort();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [attempt, load, query]);

  function again() {
    fail(undefined);
    retry((i) => i + 1);
  }
  const selected = data?.traders.find((t) => t.key === openKey);
  function select(t: HomeTrader) {
    focus(t === selected ? undefined : t.key);
  }
  function warm(t: HomeTrader) {
    const callsign = accountOf(t).callsign;
    if (callsign && !document.hidden)
      void loadAccount(callsign, AbortSignal.timeout(10_000)).catch(() => {});
  }
  function type(text: string) {
    stop();
    edit(text);
  }
  function searchNow() {
    if (search !== query.search) ask({ search, page: 1 });
  }
  function clearSearch() {
    edit("");
    ask({ search: "", page: 1 });
  }
  function turn(page: number) {
    stop();
    ask({ search: query.search, page });
    start.current?.scrollIntoView({ block: "start" });
  }
  return (
    <div data-kit="" className={styles.page}>
      <div className={styles.main}>
        <PageHeader
          title="PnL Leaderboard"
          sub={BASIS}
          actions={!error && <Updated failed={failed} data={data} />}
        />
        <div role="status">
          {pass && !failed && data && podium && (
            <div className={styles.overtake}>{pass}</div>
          )}
        </div>
        {showTools && (
          <Tools {...{ data, failed, draft, searchNow, start }} edit={type} />
        )}
        {failed && data && current && (
          <div className={styles.missed} role="alert">
            Couldn’t refresh <KitButton onClick={again}>Try again</KitButton>
          </div>
        )}
        <Body
          {...{ data, current, error, clearSearch, turn }}
          {...{ podium, selected, select, warm, loadAccount, live }}
          mine={{ callsign, nameRef }}
          retry={again}
        />
        {data && !search && !error && <OwnPlaceBar {...bar} />}
      </div>
    </div>
  );
}
