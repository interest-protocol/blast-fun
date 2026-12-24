"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { isValidStructTag, isValidSuiAddress, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { useQuery } from "@tanstack/react-query";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { ChartMarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";
import { useHeldCoin, type HeldBalance } from "#web/components/launchpad/trade/held-balance.tsx";
import { walletCoinBalanceQuery } from "#web/components/social/coins/use-wallet-coin-balance.ts";
import { portfolioPositionQuery, walletIdentityQuery, walletIdentityScope } from "#web/components/social/queries.ts";
import { useSocialViewer, type SocialViewer } from "#web/components/social/SignInGate.tsx";
import { recheckFailed, retryOnce } from "#web/lib/query/client.ts";
import { pollInterval, spreadMs } from "#web/lib/query/polling.ts";
import { walletBalanceRevision } from "#web/lib/query/invalidate.ts";
import { useWalletBalanceRevision } from "#web/lib/query/use-wallet-balance-revision.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialPortfolioPosition } from "@blast/core/modules/social/contracts/portfolio-position.ts";
import { boughtAtoms, neverBought, notableReceived } from "#web/lib/bought-part.ts";
import { CoinPosition, CoinPositionPlacement } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { formatHolding, holderLine, NEVER_BOUGHT, NO_FIGURE, type HeldCoin, type HolderLine as PositionLine, type PositionUnits } from "#web/components/blast-ui/blocks/coin/holder-line.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

const ZERO_ATOMS = 0n;
const noToken = async () => null;
/** The cost basis moves only with the trader's own trades, which invalidate it; syncing and mismatched reads may need to catch up. */
const HOLDER_STALE_MS = 30 * 60_000;
/** A trade panel on screen reads its balance well inside this after the trader's own trade; past it, the card reads for itself. */
const PANEL_READ_MS = 2_000;
const NOT_READY_POLL_MS = new Map([["syncing", 15_000], ["stale", 60_000]]);

/** True where the position is the active wallet's alone, beside a form that spends from that wallet only (the Trade page). */
export const ActiveWalletAlone = createContext(false);

/** The account's open position, as its profile counts it: every linked wallet, the profile's cost basis.
 * The balance and position reads can resolve in either order after a trade. Show the position only once
 * the index agrees in atoms with the active wallet's balance, a known zero included: tokens held only in
 * another linked wallet still show. A transfer with unknown costs stays unknown. */
export function HolderLine({ coinType, capUsd, units }: Readonly<{ coinType: string | null; capUsd: string | null; units?: PositionUnits | null }>) {
  const supply = useContext(ChartMarketCapSupply);
  const { holding, asset, pending, emptied } = useHolderPosition(coinType, supply != null);
  const atoms = holding && !holding.outdated ? holding.atoms : null;
  const position = supply && atoms !== null ? cardPosition(asset ?? (units ? walletOnly(atoms) : null), supply.atoms, capUsd, units) : null;
  const placeKept = usePlaceKept(holding, asset, emptied, position !== null);
  const waiting = pending && !!atoms;
  const card = position || placeKept ? <PositionSummary {...position ?? blank(units)} pending={waiting} /> : null;
  // Another wallet, a sign-out or hidden amounts take the card off at once; only a balance that changes moves it.
  return <>
    {holding && <CoinPositionPlacement key={holding.address} none={atoms === ZERO_ATOMS}>{card}</CoinPositionPlacement>}
    {/* Only a holder waits on screen: a viewer whose active wallet has none may hold nothing at all. */}
    {!card && waiting && <PendingLine />}
  </>;
}

/** A card that keeps its place says nothing until its reads answer. */
const blank = (units: PositionUnits | null | undefined) => ({ line: null, balance: units ? undefined : null });

/** A verified wallet quantity remains useful while indexing catches up. Never infer its cost. */
const walletOnly = (atoms: bigint): AccountPosition => ({ tracked_balance: atoms.toString(), basis_usd: null, wallets: 1, elsewhere: false });

/** What the card says about a position, or null when there is nothing to say. */
function cardPosition(position: AccountPosition | null, supplyAtoms: bigint | string, capUsd: string | null, units: PositionUnits | null | undefined) {
  const line = holderLine(position, supplyAtoms, capUsd);
  if (!line || !position) return null;
  const { elsewhere, wallets, tracked_balance, received_atoms = "0" } = position;
  const atoms = BigInt(tracked_balance) + BigInt(received_atoms);
  const holding = { balance: atoms.toString(), received_atoms };
  const received = notableReceived(holding);
  return {
    line,
    balance: formatHolding(atoms, units, wallets, elsewhere),
    unknownCost: neverBought(holding) ? NEVER_BOUGHT : undefined,
    received: received === null ? null : formatHolding(received, units, 1),
  };
}

/**
 * Whether a card that was on screen keeps its place while it has nothing to say, a balance, a cost or a price still on
 * its way, however long that takes: a buy or a part sale leaves a position, and a failed read asks again by itself.
 * Only a balance of none ends it (every token sold), unless some are
 * `spread` to another wallet: then only a position that counts none in any other wallet (`emptied`) ends it.
 */
function usePlaceKept(holding: HeldBalance | null, asset: AccountPosition | null, emptied: boolean, shown: boolean): boolean {
  const [last, setLast] = useState<"here" | "spread" | null>(null);
  const none = !holding || (!holding.outdated && holding.atoms === ZERO_ATOMS && !asset && (emptied || last !== "spread"));
  const waiting = !shown && !none;
  let next: typeof last = null;
  // A card drawn from the wallet alone says nothing about the other wallets: what the position last said of them stands.
  if (shown) next = asset ? heldWhere(asset) : last ?? "here";
  if (!waiting && last !== next) setLast(next);
  return waiting && last !== null;
}

const heldWhere = ({ elsewhere, wallets }: AccountPosition) => elsewhere || wallets > 1 ? "spread" : "here";

/** Whether `waiting` has lasted `afterMs` without a break. */
function useOverdue(waiting: boolean, afterMs: number): boolean {
  const [late, setLate] = useState(false);
  if (late && !waiting) setLate(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setLate(true), afterMs);
    return () => clearTimeout(timer);
  }, [waiting, afterMs]);
  return waiting && late;
}

/** Holds the header line's height while the position is read. */
function PendingLine() {
  return <span className={styles.holderLine} data-holder-line="" aria-hidden />;
}

/**
 * The active wallet's holding of `coinType`, and the account's position once the index agrees with it in atoms:
 * the one source the position card and the chart's entry line share. The reads are cached queries, so a second
 * caller adds none.
 */
export function useHolderPosition(coinType: string | null, enabled = true) {
  const { amountsHidden } = useShellPrefs();
  const viewer = useSocialViewer();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const canRead = enabled && !!coinType && canReadHolderPnl(viewer, amountsHidden);
  const balance = useHolderBalance(coinType, canRead);
  const holding = canRead ? balance : null;
  const { asset, pending, emptied } = useAccountPosition(coinType ?? "", holding, getAccessToken);
  return { holding, asset: holding ? asset : null, pending, emptied };
}

/** What the trade panel last read. On a phone, and when a panel has not read again (a closed ticket, a failed read), the card's own read. */
function useHolderBalance(coinType: string | null, canRead: boolean): HeldBalance | null {
  const phone = usePhoneLayout();
  const held = useHeldCoin(coinType);
  const unread = useOverdue(canRead && !phone && !!held?.outdated, PANEL_READ_MS);
  const own = useOwnHolderBalance(coinType ?? "", canRead && (phone || unread), phone ? undefined : held?.address);
  if (phone) return own;
  return unread && own ? own : held;
}

/** Every state renders the one card, so the cost arrives into it and an open card stays open. */
function PositionSummary({ line, balance, pending = false, unknownCost, received }: Readonly<{ line: PositionLine | null; balance: string | null | undefined; pending?: boolean; unknownCost?: string; received?: string | null }>) {
  if (pending || !line) return <CoinPosition line={line} balance={balance} label="Your position" pending><PendingLine /></CoinPosition>;
  if (line.basis === null) return <CoinPosition line={line} balance={balance} label="Your position" unknownCost={unknownCost}>
    <span className={styles.holderLine} data-holder-line="">You hold {line.value} · {unknownCost ?? "Cost unavailable"}</span>
  </CoinPosition>;
  if (line.entry === NO_FIGURE) return <CoinPosition line={line} balance={balance} label="Your position" received={received}>
    <span className={styles.holderLine} data-holder-line="">You hold {line.value} · Cost {line.basis}</span>
  </CoinPosition>;
  return <CoinPosition line={line} balance={balance} label="Your position" received={received}><span className={styles.holderLine} data-holder-line="">
    <span className={styles.positionLabel}>Your position </span>
    <span>Entry at current supply {line.entry} </span>
    <span className={styles.priceChange} data-direction={line.tone === "flat" ? undefined : line.tone}><span className="sr-only">Profit or loss </span>{line.pnl}{line.percent && ` · ${line.percent}`}</span>
  </span></CoinPosition>;
}

/** The position the card and the chart read: the account's bought balance and, when every token's cost is known, its basis.
 * `elsewhere`: the active wallet holds none of it. */
export type AccountPosition = HeldCoin & Readonly<{ wallets: number; elsewhere: boolean }>;

// The rail and the closed phone sheet have different balance sources. Either
// must agree with the index's balance of the same wallet before the account's position can price an entry.
function useAccountPosition(coinType: string, holding: HeldBalance | null, getAccessToken: NonNullable<SocialViewer["getAccessToken"]>) {
  const client = useAppQueryClient();
  const alone = useContext(ActiveWalletAlone);
  const address = holding?.address ?? "";
  const ownChanges = useWalletBalanceRevision();
  const atoms = holding?.outdated ? undefined : holding?.atoms;
  // The balance whose one retry has answered.
  const [retried, setRetried] = useState<string | null>(null);
  const balance = `${address}:${atoms}:${coinType}`;
  const enabled = !!holding && isValidStructTag(coinType);
  const read = useQuery({
    ...portfolioPositionQuery(getAccessToken, address, normalizedCoin(coinType), alone),
    enabled,
    // A read cut off by leaving the page can leave the answer from before the trade in the cache: it is stale at any age.
    staleTime: ({ state }) => state.data?.revision === walletBalanceRevision(client) ? HOLDER_STALE_MS : 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: (query) => positionPoll(address, atoms, query),
    // One quick retry, while the card keeps its place.
    retry: retryOnce,
  }, client);
  const { isError, refetch } = read;
  const data = read.data?.revision === ownChanges ? read.data : undefined;
  const ready = atoms !== undefined && data?.coin_type === normalizedCoin(coinType) && data.wallet_sync.status === "ready";
  const agreed = ready ? agreedPosition(data, address, atoms) : null;
  const mismatch = agreed === "mismatch";
  const asset = mismatch ? null : agreed;
  // A post-trade invalidation can beat the indexer. Retry once per balance
  // change. An unindexed transfer must never turn into an endless poll.
  useEffect(() => {
    if (!mismatch) return;
    const timer = setTimeout(() => { void refetch({ cancelRefetch: false }).finally(() => setRetried(balance)); }, spreadMs(5_000, Date.now()));
    return () => clearTimeout(timer);
  }, [mismatch, balance, refetch]);
  // Waiting until the index has a say on this balance: a wallet's first sync is read again, a mismatch once. A delayed
  // index can stay behind for as long as it likes, so its cost is unavailable until it catches up.
  const unread = data === undefined || data.wallet_sync.status === "syncing";
  const pending = enabled && !isError && (unread || (mismatch && retried !== balance));
  return { asset, pending, emptied: data !== undefined && !heldElsewhere(data, address) };
}

type PositionQuery = Parameters<typeof pollInterval>[1] & Parameters<typeof recheckFailed>[0] & Readonly<{ state: Readonly<{ data?: SocialPortfolioPosition }> }>;

/** A wallet still syncing or delayed has no cost basis to trust yet: read again until it is ready, at the portfolio's pace.
 * So is an index that still counts tokens this wallet sold while another wallet holds some: the card waits for it.
 * A viewer whose rail and index both say none has nothing to wait for; tokens a later sync finds show on the next read. */
function positionPoll(address: string, atoms: bigint | undefined, query: PositionQuery) {
  const recheck = recheckFailed(query);
  if (recheck !== false) return recheck;
  const data = query.state.data;
  if (atoms === ZERO_ATOMS && (data?.balance ?? "0") === "0") return false;
  const behind = data !== undefined && atoms === ZERO_ATOMS && heldElsewhere(data, address) && agreedPosition(data, address, atoms) === "mismatch";
  const status = data?.wallet_sync?.status ?? "ready";
  const every = NOT_READY_POLL_MS.get(behind && status === "ready" ? "stale" : status);
  return every === undefined ? false : pollInterval(every, query);
}

const heldElsewhere = (data: SocialPortfolioPosition, address: string) =>
  data.wallets.some((wallet) => !sameAddress(wallet.address, address) && wallet.balance !== "0");

/** The account's position once the index agrees with the active wallet's balance, a known zero included.
 * The position lists only wallets that hold the coin, so a wallet missing from it holds none. */
function agreedPosition(data: SocialPortfolioPosition, address: string, atoms: bigint): AccountPosition | "mismatch" | null {
  const indexed = data.wallets.find((wallet) => sameAddress(wallet.address, address))?.balance ?? "0";
  if (indexed !== atoms.toString()) return "mismatch";
  if (data.balance === "0") return null;
  return {
    tracked_balance: boughtAtoms(data).toString(),
    received_atoms: data.received_atoms,
    basis_usd: data.basis_complete ? data.basis_usd : null,
    basis_usd_exact: data.basis_usd_exact,
    wallets: data.wallets.length,
    elsewhere: atoms === ZERO_ATOMS,
  };
}

function canReadHolderPnl(viewer: SocialViewer, amountsHidden: boolean) {
  return viewer.signedIn && !viewer.sessionPending && viewer.getAccessToken !== undefined && !amountsHidden;
}

/**
 * The card's own read of the exact balance, for a phone after its trade sheet closes and for a panel that has not read
 * again. A swap form shares this query while open. As on the rail, the last read stands until a newer one: a refresh or
 * a lost connection never takes the card away. The trader's own trade makes it outdated until a read gets through.
 * `wallet`: the active wallet, when a panel has already named it.
 */
function useOwnHolderBalance(coinType: string, enabled: boolean, wallet: string | undefined): HeldBalance | null {
  const viewer = useSocialViewer();
  const getAccessToken = viewer.getAccessToken ?? noToken;
  const client = useAppQueryClient();
  const ownChanges = useWalletBalanceRevision();
  const checkBalance = enabled && isValidStructTag(coinType);
  const identity = useQuery({
    ...walletIdentityQuery(walletIdentityScope(viewer), getAccessToken),
    enabled: checkBalance && wallet === undefined,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, client);
  const address = wallet ?? identity.data?.address;
  const balance = useQuery({
    ...walletCoinBalanceQuery(address ?? "", coinType, getAccessToken),
    enabled: checkBalance && !!address,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }, client);
  return checkBalance && address && balance.data ? { address, atoms: balance.data.atoms, outdated: balance.data.revision !== ownChanges } : null;
}

function normalizedCoin(coinType: string) {
  return isValidStructTag(coinType) ? normalizeStructTag(coinType) : coinType;
}

function sameAddress(a: string, b: string) {
  return isValidSuiAddress(a) && isValidSuiAddress(b) ? normalizeSuiAddress(a) === normalizeSuiAddress(b) : a === b;
}
