"use client";

import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { isEnterSubmit } from "#web/lib/ime-enter.ts";
import { scheduleDelay } from "#web/lib/schedule-delay.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { PasteChip, usePasteSupport } from "#web/components/blast-ui/kit/PasteChip.tsx";
import { FieldGroup, TextField } from "#web/components/blast-ui/TextField.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { useFeedbackReveal } from "#web/components/blast-ui/feedback-motion.ts";

import clsx from "clsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { useRouter } from "next/navigation";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";

import { px, signPct, personName, shortAddress } from "@blast/core/web/format.ts";
import { ClockIcon, CloseIcon, HelmetMark, SearchIcon, VerifiedBadge } from "#web/components/blast-ui/Icons.tsx";
import { verifiedText } from "#web/components/blast-ui/verified-text.ts";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { isSearchShortcut } from "#web/components/blast-ui/nav.ts";
import { CoinIdentityMarks } from "#web/components/blast-ui/CoinIdentityMarks.tsx";
import { COIN_POST_QUANTUM_LABEL } from "#web/components/blast-ui/CoinPostQuantumMark.tsx";
import { takeEarlySearch } from "#web/components/blast-ui/early-search.ts";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { PersonAvatar } from "#web/components/social/PersonAvatar.tsx";
import { ArtworkMark } from "#web/components/blast-ui/ArtworkMark.tsx";
import { PHASE_LABEL } from "@blast/core/modules/presale/presentation.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { coinMarks } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { normalizeSearchQuery, type SocialSearchResponse } from "@blast/core/web/contracts/search.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { OFFICIAL_CALLSIGN } from "../onboarding/onboarding-flow";
import { priceQuery } from "../prices/price-client";
import { useSocialViewer } from "../SignInGate";

import { createSearchClient, exactCoinSearchTerm, type SearchClient } from "./search-client";
import { useListedMarkets } from "./use-listed-markets.ts";
import {
  coinPriceAsk,
  listedCoins,
  moveHighlight,
  noCoinMatchText,
  noCoinMatches,
  pricedCoins,
  readRecents,
  rememberRecent,
  searchEmptyTitle,
  searchGroups,
  searchHref,
  type SearchCoin,
  type SearchGroup,
  type SearchRow,
} from "./search-model";
import styles from "./Search.module.css";

/** Typing settles this long before a read (the CDN answers repeated terms). */
const DEBOUNCE_MS = 90;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

type Read = Readonly<{ term: string; peopleOnly: boolean; answer: SocialSearchResponse | null; coins: readonly SocialTradeCoin[] | null; failed: boolean; error?: unknown }>;

/**
 * The answer for `raw` and its sale coins (OA-41), landing together so the
 * no-match line never shows before the coins: the last answer stays on
 * screen while the next one is read (no flicker as one types), a remembered
 * answer shows at once, and a failed read is reported for Try again.
 */
function useSearch(client: SearchClient, raw: string, active: boolean, peopleOnly: boolean) {
  const coinType = peopleOnly ? null : exactCoinSearchTerm(raw);
  // An address, whole or with letters missing, is longer than a search term may be: it has no presales or people
  // to ask for, only its wallet row (`searchGroups`) and the coins it starts.
  const noAnswer = coinType !== null || normalizeSearchQuery(raw) === null;
  const term = coinType ?? normalizeSearchQuery(raw) ?? raw;
  const [read, setRead] = useState<Read>(() => ({ term, peopleOnly, answer: client.remembered(term), coins: peopleOnly ? [] : client.rememberedCoins(term), failed: false }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const rememberedAnswer = noAnswer ? null : client.remembered(term);
    const rememberedCoins = peopleOnly ? [] : client.rememberedCoins(term);
    const remembered = (noAnswer || rememberedAnswer !== null) && rememberedCoins !== null;
    const run = async () => {
      const [answer, coins] = await Promise.all([
        noAnswer ? null : rememberedAnswer ?? client.search(term, controller.signal),
        rememberedCoins ?? client.coins(term, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      const error = client.failure(term, peopleOnly ? "people" : "all");
      setRead({ term, peopleOnly, answer, coins, failed: (!noAnswer && answer === null) || Boolean(error), error });
    };
    const cancelRead = remembered ? null : scheduleDelay(() => void run(), term === "" ? 0 : DEBOUNCE_MS);
    if (remembered) void run();
    return () => {
      controller.abort();
      cancelRead?.();
    };
  }, [client, term, noAnswer, active, attempt, peopleOnly]);
  const settled = read.term === term && read.peopleOnly === peopleOnly;
  const loading = !settled || (!read.failed && (read.coins === null || (!noAnswer && read.answer === null)));
  const failed = settled && read.failed;
  const ready = active && !loading;
  const answered = !loading && !failed;
  return { read, loading, failed, ready, answered, coinOnly: coinType !== null || (noAnswer && /^0x/i.test(raw.trim())), retry: () => setAttempt((n) => n + 1) };
}

/** History is only a unit-price and move fallback. Never source a cap from its cache. */
function historyQuote(history: SocialPriceHistory | null) {
  if (!history || "retainedMarketAsOf" in history) return null;
  const { coin_type, presale_id, price_usd, change_24h_bps } = history;
  return { coin_type, presale_id, price_usd, change_24h_bps };
}

/** Typed matches share Home search's batched market read. Keep the existing price read
 * for untyped suggestions and coins missing from the market response. */
function useCoinPrices(coins: ReturnType<typeof listedCoins>, active: boolean, typed: boolean): SearchCoin[] {
  const { marketFor, settled } = useListedMarkets(typed ? coins : [], active);
  const markets = coins.map(marketFor);
  const prices = useQueries({
    queries: coins.map((coin, index) => ({
      ...priceQuery({ ...coinPriceAsk(coin), window: "24h" }),
      select: historyQuote,
      enabled: active && settled && !markets[index] && !coin.catalogOnly,
    })),
  }, useAppQueryClient());
  return pricedCoins(coins, prices.map((price, index) => markets[index] ?? (price.isSuccess ? price.data : null)));
}

/** Unit price stays beside the ticker, separate from the market cap and move. */
function coinSearchDetails(coin: SearchCoin) {
  return coin.price === null ? coin.symbol : `${coin.symbol} · ${px(coin.price)}`;
}

const searchMarks = (coin: SearchCoin) => coinMarks(coin.coinType ?? "", coin.verifiedTeam);

function postQuantumCoinOptionLabel(coin: SearchCoin) {
  return [
    coin.name,
    coinSearchDetails(coin),
    coin.marketCap ? `Market cap ${coin.marketCap}` : null,
    verifiedText(searchMarks(coin)),
    COIN_POST_QUANTUM_LABEL,
    coin.changePct === null ? null : signPct(coin.changePct),
  ].filter(Boolean).join(", ");
}

function CoinRowBody({ coin }: Readonly<{ coin: SearchCoin }>) {
  const marks = searchMarks(coin);
  return (
    <>
      {coin.presaleId ? (
        <ArtworkMark coinType={coin.coinType} symbol={coin.symbol} src={coin.iconUrl} fallbackId={coin.presaleId} size={34} />
      ) : (
        <CoinMark coin={{ key: coin.key, coinType: coin.coinType, symbol: coin.symbol, iconUrl: coin.iconUrl, round: true }} />
      )}
      <span className={styles.t}>
        <b>
          <span className="nm">{coin.name}</span>
          <CoinIdentityMarks coinName={coin.name} verified={marks.verified} community={marks.verifiedCommunity} postQuantum={coin.postQuantum} />
        </b>
        <span>{coinSearchDetails(coin)}</span>
      </span>
      <span className={styles.figures}>
        {coin.marketCap && <span><span className="sr-only">Market cap </span><span aria-hidden="true">MC </span>{coin.marketCap}</span>}
        {coin.changePct === null ? null : (
          <span className={clsx(styles.chg, coin.changePct >= 0 ? "up" : "down")}>{signPct(coin.changePct)}</span>
        )}
      </span>
    </>
  );
}

function SearchResultsLoading() {
  return <div aria-busy="true" aria-label="Loading search results" role="status">
    {[0, 1, 2].map((row) => <div aria-hidden="true" className={styles.item} key={row}>
      <span className={styles.ico} />
      <span className={styles.t}><b><SkeletonText>Result name</SkeletonText></b><span><SkeletonText>Result details</SkeletonText></span></span>
    </div>)}
  </div>;
}

function SearchPendingStatus({ loading, hasResults, openingCoin }: Readonly<{ loading: boolean; hasResults: boolean; openingCoin: boolean }>) {
  if (openingCoin) return <div className={styles.status}><LoadingIndicator label="Opening coin…" /></div>;
  if (!loading) return null;
  if (!hasResults) return <SearchResultsLoading />;
  return <div className={styles.status}><LoadingIndicator label="Loading results. Previous matches are shown." /></div>;
}

function SearchFeedback({ answer, groups, raw, peopleOnly, coinOnly, clear }: Readonly<{
  answer: SocialSearchResponse | null;
  groups: readonly SearchGroup[];
  raw: string;
  peopleOnly: boolean;
  coinOnly: boolean;
  clear: () => void;
}>) {
  if (groups.length === 0 && !raw.trim()) return <EmptyState compact icon={<SearchIcon />} title={peopleOnly ? "Find a trader" : "What are you looking for?"}>
    {peopleOnly ? "Enter a name or @handle to open a profile." : "Search by ticker, coin type or @handle."}
  </EmptyState>;
  const title = peopleOnly ? groups.length === 0 && "No matching traders" : searchEmptyTitle(raw, answer, groups, coinOnly);
  if (!title) return null;
  return <EmptyState icon={<SearchIcon />} role="status" title={title} action={<KitButton onClick={clear}>Start over</KitButton>}>
    {peopleOnly ? "Try a name or @handle." : coinOnly ? "Check the address or try a ticker." : "Try a shorter name or a ticker."}
  </EmptyState>;
}

function SearchHeading({ id, close, title }: Readonly<{ title: string; id: string; close: () => void }>) {
  return <div className={styles.head}>
    <SheetClose onClick={close} />
    <SheetHeading id={id} title={title} />
  </div>;
}

function SearchClear({ empty, clear }: Readonly<{ empty: boolean; clear: () => void }>) {
  // Clear holds its place while empty so nothing moves; where Paste shows, Paste holds it instead.
  const pasting = usePasteSupport();
  if (empty && pasting) return null;
  return <IconButton aria-hidden={empty || undefined} aria-label="Clear search" className={styles.clear} disabled={empty} size="xs" title="Clear search"
    onClick={clear}><CloseIcon /></IconButton>;
}

/**
 * The search sheet (canonical UI §12), opened by the rail's Search, the phone
 * top bar's search icon and `/` (the shell's `openSearch`). A combobox: focus
 * stays in the field; ArrowUp and ArrowDown move the highlight (wrapping),
 * the mouse moves it too, Enter opens the highlighted row (the first by
 * default). A recent term fills the field; opening a presale or a person
 * remembers it on this device (five, newest first). Slash, Escape, the scrim or
 * opening a result closes it, and focus returns to where it was.
 */
function searchLabels(topic: string | undefined) {
  if (topic === "markets") return { title: "Markets", placeholder: "Search coins" };
  if (topic === "people") return { title: "Find traders", placeholder: "Search by name or @handle" };
  return { title: "Search", placeholder: "Coins, presales, people" };
}

const loadRailSearch = () => import("../app-home/search/RailSearch.tsx");
const LateRailSearch = lazy(loadRailSearch);
let loadedRailSearch: Awaited<ReturnType<typeof loadRailSearch>>["default"] | undefined;
/** Its code only, ahead of the first press. A failed load is asked for again by the press. */
const warmRailSearch = () => void loadRailSearch().then((code) => { loadedRailSearch = code.default; }, () => undefined);

export function SearchSheet({ trading }: Readonly<{ trading?: boolean }>) {
  const [rail, setRail] = useState<{ opener: HTMLElement | null; RailSearch: typeof LateRailSearch | NonNullable<typeof loadedRailSearch> } | null>(null);
  const viewer = useSocialViewer();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [openingCoin, startCoinNavigation] = useTransition();
  const [raw, setRaw] = useState("");
  const [composing, setComposing] = useState(false);
  const [recents, setRecents] = useState<readonly string[]>([]);
  const [highlight, setHighlight] = useState(0);
  const queries = useAppQueryClient();
  const client = useMemo(() => createSearchClient(undefined, undefined, queries), [queries]);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const ids = useId();

  useEffect(() => trading === undefined ? undefined : idleCode(warmRailSearch), [trading]);

  const [topic, setTopic] = useState<string>();
  const peopleOnly = topic === "people";
  const markets = topic === "markets";
  const labels = searchLabels(topic);
  useShellAction("openSearch", (next) => {
    if (!next && trading !== undefined) {
      // Loaded code skips `lazy`: React holds back what a lazy part draws late for 300 ms, even when its code is here.
      // The press that opened it early is heard once more when React catches up: the open one stays as it is.
      setRail((now) => now ?? { opener: document.activeElement instanceof HTMLElement ? document.activeElement : null, RailSearch: loadedRailSearch ?? LateRailSearch });
      return;
    }
    setTopic(next);
    setRaw("");
    setComposing(false);
    setHighlight(0);
    setRecents(readRecents(storage()));
    setOpen(true);
  });
  const run = useShellActions();
  useEffect(() => { if (takeEarlySearch()) run("openSearch"); }, [run]);
  const { read, loading, failed, ready, answered, coinOnly, retry } = useSearch(client, raw, open && !composing, peopleOnly);
  const busy = loading || openingCoin;
  // The answer on screen is for the text typed, or the last one while the next is read.
  const answer = read.answer;
  // The coins listed for the term the read was for (the last ones stay while the next are read).
  const listed = useMemo(() => listedCoins(read.term, read.coins), [read.term, read.coins]);
  const coins = useCoinPrices(listed, ready && !peopleOnly, read.term.trim() !== "");
  const groups = useMemo(() => {
    const matches = searchGroups(read.term, answer, recents, viewer.callsign, coins);
    if (markets) return matches.filter(group => group.id === "coins");
    return peopleOnly ? matches.filter(group => group.id === "people") : matches;
  }, [read.term, answer, recents, viewer.callsign, coins, peopleOnly, markets]);
  const rows = useMemo(
    () => groups.flatMap((group) => group.rows).filter((row) => row.kind !== "coin" || row.href !== null),
    [groups],
  );
  const current = Math.min(highlight, Math.max(rows.length - 1, 0));
  const noCoins = noCoinMatches(read.term, answered, groups);
  useFeedbackReveal(`${read.term}:${loading}`, results);

  // The highlighted row stays in view.
  useEffect(() => {
    const row = results.current?.querySelector<HTMLElement>(`[data-row="${current}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [current, rows.length]);

  const close = () => setOpen(false);
  const openCoinPage = (href: string) => {
    if (openingCoin) return;
    startCoinNavigation(() => {
      router.push(href);
      close();
    });
  };
  const pick = (row: Extract<SearchRow, { kind: "presale" | "person" }>) => {
    if (row.kind === "presale") setRecents((now) => rememberRecent(storage(), now, row.presale.name));
    close();
  };
  const fill = (term: string) => {
    setRaw(term);
    setHighlight(0);
    input.current?.focus();
  };
  const activate = (index: number) => {
    if (busy) return;
    const row = rows[index] ?? rows[0];
    if (!row) return;
    if (row.kind === "recent") {
      fill(row.term);
      return;
    }
    if (row.kind === "coin") {
      if (row.href) openCoinPage(row.href);
      return;
    }
    if (row.kind === "wallet") close();
    else pick(row);
    router.push(searchHref(row));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!rows.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight(moveHighlight(current, event.key, rows.length));
    } else if (isEnterSubmit(event)) {
      event.preventDefault();
      activate(current);
    }
  };

  const optionId = (index: number) => `${ids}-row-${index}`;
  const positions = new Map(rows.map((row, at) => [row.key, at]));
  const rowOf = (row: SearchRow): ReactNode => {
    const at = positions.get(row.key) ?? 0;
    const common = {
      "aria-selected": !loading && at === current,
      "aria-disabled": loading || undefined,
      className: clsx(styles.item, !loading && at === current && styles.kb),
      "data-row": at,
      id: optionId(at),
      onMouseMove: () => at !== current && setHighlight(at),
      role: "option" as const,
      tabIndex: -1,
    };
    if (row.kind === "recent") {
      return (
        <ButtonBase key={row.key} {...common} onClick={() => fill(row.term)}>
          <span className={styles.ico}><ClockIcon /></span>
          <span className={styles.t}><b>{row.term}</b></span>
        </ButtonBase>
      );
    }
    if (row.kind === "coin") {
      const href = row.href;
      const navigate = (event: { preventDefault(): void }) => {
        if (href === null) return;
        event.preventDefault();
        openCoinPage(href);
      };
      if (href && row.coin.postQuantum) {
        const { className, onMouseMove, ...option } = common;
        return <div className={clsx(className, "coinActionSurface")} key={row.key} onMouseMove={onMouseMove}>
          <CoinRowBody coin={row.coin} />
          <Link {...option} aria-label={postQuantumCoinOptionLabel(row.coin)} className={uiSlots.coinAction} href={href} onNavigate={navigate} />
        </div>;
      }
      return href === null ? (
        <div aria-disabled="true" aria-selected={false} className={styles.item} key={row.key} role="option">
          <CoinRowBody coin={row.coin} />
        </div>
      ) : (
        <Link key={row.key} {...common} href={href} onNavigate={navigate}>
          <CoinRowBody coin={row.coin} />
        </Link>
      );
    }
    if (row.kind === "presale") {
      return (
        <Link key={row.key} {...common} href={searchHref(row)} onClick={() => pick(row)}>
          <ArtworkMark coinType={row.presale.coin_type} symbol={row.presale.symbol} src={row.presale.icon_url} fallbackId={row.presale.presale_id} size={34} />
          <span className={styles.t}>
            <b>
              <span className="nm">{row.presale.name}</span>
              {row.presale.verified_team ? <CoinVerifiedMark /> : null}
            </b>
            <span>{row.presale.symbol} · {PHASE_LABEL[row.presale.phase]}</span>
          </span>
        </Link>
      );
    }
    if (row.kind === "wallet") {
      return (
        <Link key={row.key} {...common} href={searchHref(row)} onClick={close}>
          <PersonAvatar person={{ callsign: row.address, avatar_url: null }} size={34} />
          <span className={styles.t}>
            <b><span className="nm">{shortAddress(row.address)}</span></b>
            <span>Wallet profile</span>
          </span>
        </Link>
      );
    }
    return (
      <Link key={row.key} {...common} href={searchHref(row)} onClick={() => pick(row)}>
        {row.person.callsign === OFFICIAL_CALLSIGN ? (
          <span aria-hidden="true" className={clsx("av s34", styles.official)}><HelmetMark /></span>
        ) : (
          <PersonAvatar person={row.person} size={34} />
        )}
        <span className={styles.t}>
          <b>
            <span className="nm">{personName(row.person)}</span>
            {row.person.verified ? <VerifiedBadge className={uiSlots.verified} /> : null}
          </b>
          <span>@{row.person.callsign}</span>
        </span>
      </Link>
    );
  };
  const groupOf = (group: SearchGroup) => (
    <div aria-labelledby={`${ids}-${group.id}`} key={group.id} role="group">
      <div className={styles.h} id={`${ids}-${group.id}`} role="presentation">{group.title}</div>
      {group.rows.map(rowOf)}
    </div>
  );

  if (rail) return <Suspense fallback={<span className="sr" role="status">Opening search…</span>}>
    <rail.RailSearch trading={!!trading} opener={rail.opener} onClosed={() => setRail(null)} />
  </Suspense>;
  return (
    <Sheet
      className={styles.sheet}
      initialFocus={() => input.current}
      labelledBy={`${ids}-title`}
      onKeyDown={(event) => {
        if (!composing && isSearchShortcut(event.nativeEvent)) {
          event.preventDefault();
          close();
        }
      }}
      onRequestClose={close}
      open={open}
    >
      <SearchHeading title={labels.title} close={close} id={`${ids}-title`} />
      <FieldGroup className={styles.box}>
        <span aria-hidden="true" className={styles.icon}><SearchIcon /></span>
        <TextField
          aria-activedescendant={!loading && rows.length ? optionId(current) : undefined}
          aria-autocomplete="list"
          aria-controls={`${ids}-results`}
          aria-expanded={groups.length > 0}
          aria-keyshortcuts="/"
          aria-label="Search"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect="off"
          className={styles.field}
          enterKeyHint="go"
          onChange={(event) => {
            setRaw(event.target.value);
            setHighlight(0);
          }}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onKeyDown={onKeyDown}
          placeholder={labels.placeholder}
          ref={input}
          role="combobox"
          size="lg"
          spellCheck={false}
          type="text"
          inputMode="search"
          value={raw}
        />
        <SearchClear clear={() => fill("")} empty={!raw} />
        <PasteChip target={input} value={raw} />
      </FieldGroup>
      <div className={clsx(styles.res, peopleOnly && styles.people)} ref={results}>
        {noCoins && !peopleOnly ? <p className={styles.noCoins} role="status">{noCoinMatchText(read.term)}</p> : null}
        <div aria-busy={busy} aria-label="Results" className={styles.results} id={`${ids}-results`} inert={busy} role="listbox">
          {groups.map(groupOf)}
        </div>
        <SearchPendingStatus hasResults={groups.length > 0} loading={loading} openingCoin={openingCoin} />
        {answered ? <SearchFeedback answer={answer} groups={groups} raw={raw} peopleOnly={peopleOnly} coinOnly={coinOnly} clear={() => fill("")} /> : null}
        {failed ? (
          <EmptyState action={<KitButton onClick={retry} size="xs">Try again</KitButton>} role="alert" title="Search isn’t available right now">
            {publicErrorMessage(read.error, "Try again shortly.", "service_unavailable")}
          </EmptyState>
        ) : null}
      </div>
    </Sheet>
  );
}
