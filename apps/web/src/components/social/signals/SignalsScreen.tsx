"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { SignalTrade } from "@blast/core/web/contracts/signals.ts";
import { atomsValue, dollarsText, HIDDEN_AMOUNT } from "@blast/core/web/format.ts";
import { quickBuyLabel, quickBuyTip } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { activityTime } from "#web/components/blast-ui/blocks/profile/activity-time.ts";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { CLAIMS_PATH } from "#web/components/blast-ui/nav.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { rowBuy, type RowBuy } from "../app-home/phone-home-model.ts";
import { useCoinBuy, useQuickBuys, useQuickPreset, type QuickBuys } from "../app-home/use-home-controller.ts";
import { usePayBalances } from "../app-home/use-home-rows.ts";
import { quickBuyPill, useQuickBuy, type QuickBuyTap } from "../app-home/use-quick-buy.tsx";
import { tradeCoinOf } from "../coin-home/home-model.ts";
import { useCoinMarkets } from "../coin-home/use-coin-markets.ts";
import { encodeTradeAction } from "../coins/swap-model.ts";
import { useTradingOn } from "../feed-ui/shell-bridge.tsx";
import { useAmountsHidden } from "../profile/use-profile-data.ts";
import { portfolioQuery } from "../queries.ts";
import { SignInLink, useSocialViewer } from "../SignInGate.tsx";
import { useSocialAccount, type UseSocialAccount } from "../use-social-account.ts";
import {
  claimTotal, crowdBuy, crowdToDo, devSales, doNow, itemsOf, newRows, personWeek, roleOf, saleToDo, signalGroups, signalPeople, signalRow, signalWords, steady, uniqueItems,
  type SignalFace, type SignalFacts, type SignalItem, type SignalKind, type SignalRow, type ToDo, type YouPlace,
} from "./signals-model.ts";
import { useUnlocksShown } from "#web/components/vesting/unlocks-shown.ts";
import { UNLOCK_KEY } from "./claims-to-do.ts";
import { BuyBolt, DoButton, SignalsView, type SignalsViewProps } from "./SignalsView.tsx";
import { claimView, claimWord, useClaimsToDo } from "./use-claims-to-do.ts";
import { NO_WALLET, useOwnSignals } from "./use-own-signals.ts";
import { stillNew, useSeenPage } from "./use-seen-page.ts";
import { useOlderSignals, type Looked } from "./use-older-signals.ts";
import { useSignalPages } from "./use-signal-pages.ts";

/** Rows an opened group shows at first, and more on each press. */
const STEP = 40;
/** The page opens with what is worth a press now. A slow read of that holds it this long at most, then waits its turn. */
const SETTLE_MS = 1_500;

/** What the page showed when it opened: later rows wait for the reader. */
type Opened = Readonly<{
  wallet: string | null; items: readonly SignalItem[]; todo: readonly ToDo[]; known: ReadonlySet<string>; people: readonly SignalFace[];
  /** The page opened before the reader's own money was read: You keeps its place for it. */
  you: YouPlace;
}>;
const NOTHING: Opened = { wallet: null, items: [], todo: [], known: new Set(), people: [], you: null };
const newestFirst = (items: readonly SignalItem[]) => items.toSorted((a, b) => b.at - a.at);
type Choice = Readonly<{ kind: SignalKind; person: string | null }>;

const noToken = async () => null;
const typeKey = (coinType: string) => coinKey(coinType) ?? coinType;

function pageMode({ sessionPending, signedIn }: ReturnType<typeof useSocialViewer>, { status, account }: Pick<UseSocialAccount, "status" | "account">, read: "loading" | "error" | "ready", opened: boolean): SignalsViewProps["mode"] {
  if (sessionPending || status === "loading") return "loading";
  if (!signedIn || status === "signed_out") return "visitor";
  if (!account) return status === "ready" ? "no-account" : status === "error" ? "error" : "loading";
  if (read === "error" && !opened) return "error";
  return opened ? "ready" : "loading";
}

/** What the reader looks at: a kind, a person, a search and how many rows. Each account comes back to its own. */
function useFilters(visit: string) {
  const [choice, setChoice] = useState<Choice>({ kind: "all", person: null });
  useListContent(`${visit}:choice`, choice, setChoice, { restoreOnMount: true });
  const search = useListSearch(`${visit}:search`, "signals");
  const [limit, setLimit] = useState(STEP);
  const choose = (next: Partial<Choice>) => {
    setLimit(STEP);
    setChoice(last => ({ ...last, ...next }));
  };
  /** Under a search of the whole board a late row would push the one being pressed: it waits behind the button. */
  const searching = search.field(true).value.trim() !== "";
  const still = choice.kind !== "you" && searching;
  return { choice, choose, search, searching, still, limit, grow: () => setLimit(limit + STEP) };
}

/** What the reader picked of the signals the page opened with, and what of it came since. */
function picked({ choice, ...filters }: ReturnType<typeof useFilters>, first: Opened, you: YouPlace, live: readonly SignalItem[], older: readonly SignalItem[]) {
  const { kind } = choice;
  const { search, searching, limit } = filters;
  const people = [...new Map([...first.people, ...signalPeople(older)].map(person => [person.callsign, person])).values()];
  const person = people.find(({ callsign }) => callsign === choice.person) ?? null;
  const who = person?.callsign ?? null;
  // The person and the search first, then what waits: a row that only now has them is news too.
  const pick = (from: readonly SignalItem[]) => itemsOf(from, who).filter(item => search.matches(...signalWords(item)));
  const { rows, waiting } = steady(pick(first.items), pick(live));
  // A coin or a sale stands once, as it is now: an older week can carry it again.
  const all = uniqueItems([...rows, ...pick(older)]);
  const groups = signalGroups(all, { kind, limit, you: who || searching ? null : you });
  const adds = (item: SignalItem) => !all.some(({ key }) => key === item.key) && signalGroups(pick([item]), { kind, limit }).some(({ total }) => total > 0);
  // While You loads its rows stand behind the skeleton, but for a search of the whole board.
  const loading = you === "loading" && !who && (kind === "you" || !searching);
  const onScreen = groups.flatMap(({ group, items }) => loading && group === "you" ? [] : items);
  const unseen = [...waiting, ...steady(first.items, live).waiting].some(({ isNew }) => isNew);
  return { ...filters, kind, people, person, who, adds, groups, waiting, unseen, news: newRows(first.items, live, onScreen, who) };
}

/** What the page opened with. Another wallet's money never stays on it. */
function openedFor(kept: Opened | null, wallet: string | null): Opened | null {
  return kept && (kept.wallet === null || kept.wallet === wallet) ? kept : null;
}

type Own = ReturnType<typeof useOwnSignals>;

/** The page with what the reader's own money answered after it opened, which is not news. Null when nothing came. */
function filled(opened: Opened, wallet: string | null, own: Own): Opened | null {
  if (opened.you === null || opened.you === "kept" || own.state === "loading") return null;
  const you = own.state === "ready" ? "kept" : "failed";
  const items = uniqueItems([...opened.items, ...own.items]);
  return you === opened.you && items.length === opened.items.length ? null : { ...opened, wallet, items: newestFirst(items), you };
}

/** The page as it opened, and `open` to open it on what is there now. While it stands `still` nothing fills in. */
function useOpened(wallet: string | null, own: Own, still: boolean) {
  const [kept, setOpened] = useState<Opened | null>(null);
  const opened = openedFor(kept, wallet);
  const next = opened && !still ? filled(opened, wallet, own) : null;
  if (next) setOpened(next);
  const open = (page: Omit<Opened, "wallet" | "you">) => setOpened({ ...page, wallet, you: own.state === "ready" ? null : own.state });
  const first = opened ?? NOTHING;
  // A retry waits as the first read did.
  const you = first.you === "failed" && own.state === "loading" ? "loading" as const : first.you;
  return { opened, first, open, you, /** Nothing of it waits behind You's skeleton. */ whole: opened !== null && you !== "loading" };
}

/** Do now for this search: the rows the page opened with and any other of the `claims` it knew, and what came `later`. A person's page is about them alone. */
function toDoFor(who: string | null, { todo, known }: Opened, live: readonly ToDo[], claims: readonly ToDo[], search: ReturnType<typeof useListSearch>, hidden: boolean) {
  if (who !== null) return { shown: [], later: [] };
  const others = search.searching ? claims.filter(({ key }) => known.has(key)) : [];
  const shown = uniqueItems([...steady(todo, live).rows, ...others]).filter(({ name, mark }) => search.matches(name, mark.symbol));
  return { shown: hidden ? shown.map(maskedToDo) : shown, later: live.filter(({ key }) => !known.has(key)) };
}

/**
 * What brings more of an opened group: rows the page already has, else older weeks until one adds a row. Null when that
 * was all. A press that brought none leaves a line that says so, for the person and the search it looked for.
 */
function useNextRows({ kind, person, search, searching, limit, groups, adds, grow }: ReturnType<typeof picked>, { hasMore, more, opening, reading }: ReturnType<typeof useOlderSignals>, now: number): SignalsViewProps["older"] {
  const [last, setLast] = useState<(Looked & Readonly<{ asked: string }>) | null>(null);
  const asked = JSON.stringify([kind, person?.callsign, search.field(true).value]);
  if (groups.some(({ total }) => total > limit)) return { more: grow, reading: "idle" };
  if (opening) return "opening";
  const note = last?.asked === asked ? lookedText(last, person, searching, now) : undefined;
  if (!hasMore) return note ? { note } : null;
  const read = async () => {
    grow();
    const came = await more(adds);
    setLast(typeof came === "boolean" ? null : { ...came, asked });
    return came !== false;
  };
  return { more: read, reading, note };
}

function lookedText({ back }: Looked, person: SignalFace | null, searching: boolean, now: number): string {
  if (back !== null) return `Looked back to ${activityTime(new Date(back), now)}`;
  return `Nothing older${person ? ` from ${person.name}` : ""}${searching ? " for this search" : ""}`;
}

/** Everything worth a press now, and what of it the page opens with. */
function liveToDo(claims: readonly ToDo[], sale: SignalTrade | null, crowd: SignalTrade | null, { priceOf, heldOf, now }: SignalFacts) {
  const sell = sale && saleToDo(sale, heldOf(sale.coin.coin_type), priceOf(sale.coin.coin_type));
  const buy = crowd && crowdToDo(crowd, priceOf(crowd.coin.coin_type), now);
  return { all: [...claims, ...sell ? [sell] : [], ...buy ? [buy] : []], first: doNow(claims, sell, buy) };
}

/** How many rows wait for the reader in the kind they look at. */
function waitingFor(kind: SignalKind, items: readonly SignalItem[], todo: readonly ToDo[]): number {
  if (kind === "all") return items.length + todo.length;
  return items.filter(({ group }) => group === kind).length + (kind === "you" ? todo.length : 0);
}

/** A buy whose dev or launcher sold since the page opened keeps its place, without its one press. */
function withSale(row: ToDo, soldBy: ReadonlyMap<string, SignalRow["role"]>): ToDo {
  const by = row.act.kind === "buy" ? soldBy.get(row.mark.coinType!) : undefined;
  return by ? { ...row, act: { kind: "sold", by } } : row;
}

/** The reader's own amounts, hidden. What others bought stays. */
function maskedToDo(row: ToDo): ToDo {
  if (row.act.kind === "buy") return row;
  return { ...row, detail: row.act.kind === "sell" ? "You hold it" : HIDDEN_AMOUNT, usd: null };
}

/** Each coin the page prices, once: those of its rows and of the two trades of Do now. */
function pricedCoins(items: readonly SignalItem[], trades: readonly (SignalTrade | null)[]) {
  const coins = [...items.map(item => {
    if ("trade" in item) return item.trade.coin;
    return "bonding" in item ? item.bonding.note.coin : null;
  }), ...trades.map(trade => trade?.coin)];
  return [...new Map(coins.flatMap(coin => coin?.coin_type ? [[typeKey(coin.coin_type), { coinType: coin.coin_type, symbol: coin.symbol }] as const] : [])).values()];
}

/** Whether the page waited long enough for the slower reads. */
function useWaited(ready: boolean): boolean {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => setWaited(true), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [ready]);
  return waited;
}

/** What the active wallet holds of the coins a dev sold. Read only when one did. */
function useHeld(address: string | null, wanted: boolean, hidden: boolean) {
  const { getAccessToken = noToken } = useSocialViewer();
  const enabled = wanted && address !== null;
  const { data, isPending } = useQuery({ ...portfolioQuery(getAccessToken, undefined, false, address ?? undefined), enabled }, useAppQueryClient());
  const coins = new Map((enabled ? data?.coins ?? [] : []).map(coin => [typeKey(coin.coin_type), coin]));
  return {
    pending: enabled && isPending,
    /** Under a dollar is dust: nobody has to act on it. */
    holds: (coinType: string) => {
      const coin = coins.get(typeKey(coinType));
      return coin !== undefined && (coin.value_usd === null || Number(coin.value_usd) >= 1);
    },
    /** Its worth at the price now, or as the wallet was read. */
    heldOf: (coinType: string, price: string | null) => {
      const coin = coins.get(typeKey(coinType));
      if (!coin) return null;
      const amount = price === null ? null : atomsValue(coin.balance, coin.decimals ?? null);
      const usd = amount === null ? Number(coin.value_usd ?? 0) : amount * Number(price);
      if (!(usd >= 1)) return null;
      return hidden ? HIDDEN_AMOUNT : dollarsText(usd);
    },
  };
}

function Bolt({ buy, href, symbol, store, tap }: Readonly<{ buy: RowBuy; href: string; symbol: string; store: QuickBuys; tap: QuickBuyTap }>) {
  const key = buy.action.coin.coin_type;
  const { busy } = useCoinBuy(store, key);
  const pill = quickBuyPill(buy) ?? buy.pill;
  return <BuyBolt busy={busy} label={quickBuyLabel(pill, symbol)} onIntent={"onIntent" in pill ? pill.onIntent : undefined} onPress={() => tap(buy, { key, href, symbol })}
    short={!pill.enough && !pill.routes} tip={quickBuyTip(pill, false)} />;
}

function BuyNow({ buy, todo, store, tap }: Readonly<{ buy: RowBuy; todo: ToDo; store: QuickBuys; tap: QuickBuyTap }>) {
  const key = buy.action.coin.coin_type;
  const { busy } = useCoinBuy(store, key);
  const { symbol } = todo.mark;
  return <DoButton buy busy={busy} label={buy.route === "join" ? "Join" : "Buy"} name={quickBuyLabel(buy.pill, symbol)} onPress={() => tap(buy, { key, href: todo.href, symbol })} />;
}

/** Everything the page knows now: the notifications, the active wallet's own money, and the two trades worth a press. */
function useLiveSignals(account: UseSocialAccount["account"], now: number, hidden: boolean) {
  const { getAccessToken } = useSocialViewer();
  const pages = useSignalPages(account?.account_id ?? null, getAccessToken);
  const { rows: claimRows, claims, pending } = useClaimsToDo(account, now);
  const own = useOwnSignals(account ? claims : NO_WALLET);
  const live = newestFirst([...pages.items, ...own.items]);
  const sales = devSales(live, now);
  const held = useHeld(claims.wallet, sales.length > 0, hidden);
  const ready = pages.status === "ready";
  const waited = useWaited(ready);
  return {
    pages, own, claims, claimRows, live, held, crowd: crowdBuy(live, now),
    sale: sales.find(({ coin }) => held.holds(coin.coin_type)) ?? null,
    soldBy: new Map(sales.map(({ coin, people }) => [coin.coin_type, roleOf(people)] as const)),
    /** The page can open: the reads of Do now answered, or had their time. With nothing else to show it waits for You: an empty page is another page. */
    settled: ready && (waited || !(pending || held.pending)) && (own.state !== "loading" || live.length + claimRows.length > 0),
  };
}

/** What a row's button does: a claim, a trade form or a quick buy at the reader's own preset. */
function useRowActions({ claims, market, now }: Readonly<{ claims: ReturnType<typeof useClaimsToDo>["claims"]; market: ReturnType<typeof useCoinMarkets>["market"]; now: number }>) {
  const router = useRouter();
  const run = useShellActions();
  const trading = useTradingOn();
  const quick = useQuickPreset();
  const balances = usePayBalances();
  const store = useQuickBuys();
  const { tap } = useQuickBuy(store);
  const buyOf = (coinType: string) => {
    const coin = market(coinType);
    return coin ? rowBuy(coin as unknown as AppHomeCoin, quick, now, trading, balances) : null;
  };

  const sell = (coin: HomeCoin | undefined, href: string) => {
    if (!coin || !run("openTrade", encodeTradeAction({ side: "sell", coin: tradeCoinOf(coin, coin.curve?.lifecycle === "live" ? "curve" : "swap") }))) router.push(href);
  };
  const act = (row: ToDo) => {
    const { act: press, name, href, mark } = row;
    const say = (verb: string) => `${verb}: ${name}, ${mark.symbol}`;
    switch (press.kind) {
      case "claim": {
        const view = claimView(claims, press.target);
        const word = claimWord(view);
        return <DoButton claim busy={view.state === "claiming"} done={word === "Claimed" || word === "Sent"} label={word} name={say(word)} onPress={() => claims.run(press.target)} />;
      }
      case "wallet": return <DoButton label="Set up" name="Set up your wallet to claim" onPress={() => { run("openFund"); }} />;
      case "open": return <DoButton href={href} label="View" name={say("View claim")} />;
      // The button says why it is off when the words fit; a launcher's sale is on the coin's page.
      case "sold": return press.by === "Dev" ? <DoButton done label="Dev sold" name={say("Dev sold")} /> : <DoButton href={href} label="View" name={`View ${mark.symbol}`} />;
      case "sell": return <DoButton label="Sell" name={`Sell ${mark.symbol}`} onPress={() => sell(market(mark.coinType!), href)} />;
      case "buy": {
        const buy = buyOf(mark.coinType!);
        return buy ? <BuyNow buy={buy} store={store} tap={tap} todo={row} /> : <DoButton href={href} label="View" name={`View ${mark.symbol}`} />;
      }
    }
  };
  const bolt = (row: SignalRow) => {
    const buy = row.buy ? buyOf(row.buy) : null;
    return buy ? <Bolt buy={buy} href={row.href} store={store} symbol={row.mark.symbol} tap={tap} /> : null;
  };
  return { act, bolt };
}

/** The unlocks this page names by itself: Do now stands on All and over You. Null while nobody knows yet. */
function unlocksListed(mode: SignalsViewProps["mode"], kind: SignalKind, todo: readonly ToDo[]): string[] | null {
  if (mode === "loading") return null;
  if (mode !== "ready" || (kind !== "all" && kind !== "you")) return [];
  return todo.flatMap(({ key }) => key.startsWith(UNLOCK_KEY) ? [key.slice(UNLOCK_KEY.length)] : []);
}

/** The page the bell opens, with its data. A sign-out or a switch of account starts it again. */
export function SignalsScreen() {
  const viewer = useSocialViewer();
  const { status, account: live, refresh } = useSocialAccount();
  const account = viewer.signedIn ? live : null;
  return <Visit account={account} key={account?.account_id} refresh={refresh} status={status} />;
}

function Visit({ account, status, refresh }: Pick<UseSocialAccount, "account" | "status" | "refresh">) {
  const viewer = useSocialViewer();
  const accountId = account?.account_id ?? null;
  const hidden = useAmountsHidden();
  const now = useChartClock(5_000, true) ?? 0;

  const { pages, own, claims, claimRows, live, sale, soldBy, crowd, held, settled } = useLiveSignals(account, now, hidden);

  const filters = useFilters(`signals:${accountId ?? ""}`);
  const { opened, first, open, you, whole } = useOpened(claims.wallet, own, filters.still);
  const older = useOlderSignals({ accountId: accountId ?? "", kind: filters.choice.kind, cursor: pages.cursor, fresh: pages.fresh !== null, getAccessToken: viewer.getAccessToken });
  const shown = picked(filters, first, you, live, older.items);
  const { kind, choose, search, people, person, who, groups, waiting, unseen, news } = shown;
  const next = useNextRows(shown, older, now);
  useSeenPage(accountId, pages.fresh, news, { whole, unseen });

  const { market } = useCoinMarkets(pricedCoins(groups.flatMap(group => group.items), [sale, crowd]), pages.status === "ready");
  const priceOf = (coinType: string) => market(coinType)?.price_usd ?? null;
  const heldOf = (coinType: string) => held.heldOf(coinType, priceOf(coinType));
  const facts = { now, priceOf, curveOf: (coinType: string) => market(coinType)?.curve, heldOf, person: who, hidden };

  const doing = liveToDo(claimRows, sale, crowd, facts);
  const show = () => open({ items: stillNew(live, accountId), people: signalPeople(live), known: new Set(doing.all.map(({ key }) => key)), todo: doing.first });
  // Shown once, whole: the skeletons give way in one step, and what comes later waits.
  if (!opened && settled) show();
  const { shown: todo, later } = toDoFor(who, first, doing.all, claimRows, search, hidden);

  const { act, bolt } = useRowActions({ claims, market, now });
  const mode = pageMode(viewer, { status, account }, pages.status, opened !== null);
  useUnlocksShown(unlocksListed(mode, kind, todo));

  return <>
    <SignalsView
      act={act}
      allClaims={claimRows.some(({ key }) => !first.todo.some(shown => shown.key === key)) ? CLAIMS_PATH : null}
      buy={bolt}
      hasOlder={pages.cursor !== null}
      kind={kind}
      message={pages.message}
      mode={mode}
      now={now}
      older={next}
      onKind={next => choose({ kind: next })}
      onPerson={next => choose({ person: next })}
      onRetry={account ? pages.retry : refresh}
      onRetryYou={own.retry}
      onShow={show}
      people={people}
      person={person}
      search={{ value: search.field(true).value, onChange: opened ? search.field(true).onChange : undefined, clear: search.clear }}
      sections={groups.map(({ group, total, items: shown, fresh }) => ({ group, fresh, more: total > shown.length, rows: shown.map(item => signalRow(item, facts)) }))}
      signIn={<SignInLink />}
      toClaim={hidden ? null : claimTotal(claimRows) || null}
      todo={todo.map(row => withSale(row, soldBy))}
      waiting={opened ? waitingFor(kind, waiting, later) : 0}
      you={who ? null : you}
      week={who ? personWeek(uniqueItems([...live, ...older.items]), who, now) : null}
    />
  </>;
}
