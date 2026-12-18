"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { CreatorCapRow } from "#web/components/blast-ui/blocks/profile/CreatorCaps.tsx";
import { ClaimsSection, ClaimsTallyProvider, useClaimsPartsTotal, useClaimsReport, useHasClaimsTally } from "#web/components/blast-ui/blocks/profile/ClaimsSection.tsx";
import { BoltIcon } from "#web/components/blast-ui/Icons.tsx";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { watchClaimSettlement } from "#web/components/social/claim/claim-settlement.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { NO_VALUE, shortAddress as shortId } from "@blast/core/web/format.ts";
import Link from "next/link";
import { useEffect, useEffectEvent, useId, useMemo, useState, type ReactNode } from "react";

import type { PendingCreatorClaim, Share, WalletLaunchReward } from "#web/modules/launchpad-contract/browser-rewards.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { AmountUnit, type AmountUnitCoin } from "#web/components/blast-ui/blocks/coin/AmountUnit.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ClaimButton } from "#web/components/social/claim/ClaimButton.tsx";

import { browserMarketDependencies } from "../../launchpad/blast-infra-browser";
import { shiftDecimal } from "../../launchpad/coin/coin-format";
import { describeReason } from "../../launchpad/coin/coin-view";
import { LIFECYCLE_LABELS, quoteSymbol } from "../../launchpad/discovery/discovery-model";
import { creatorCapsClaimTarget, launchClaimTarget, type ClaimTarget } from "../claim/claims";
import type { Claims } from "../claim/use-claims";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import styles from "../creator-earnings/CreatorEarnings.module.css";
import { earningAmount } from "../creator-earnings/earning-amount";
import { readAccountCreatorClaimsPage, readLaunchFeesPage, readWalletCreatorClaimsPage } from "./launch-rewards-client";
import own from "./LaunchRewards.module.css";
import { CreatorRightsSkeleton, LaunchRewardsSkeleton } from "./LaunchRewardsSkeleton";
import { useWalletPages, type WalletPages } from "./use-wallet-pages";

/** A coin type's last segment, the symbol a payout names its coin by. */
function typeName(coinType: string): string {
  return coinType.split("::").at(-1) ?? coinType;
}

/** Atomic `atoms` in whole units, never a positive amount shown as zero. */
function amount(atoms: bigint, decimals: number | null, hidden: boolean): string {
  if (hidden) return "••••";
  return decimals === null ? NO_VALUE : earningAmount(shiftDecimal(atoms.toString(), -decimals));
}

function Pair({ meme, quote, row, hidden }: Readonly<{ meme: bigint; quote: bigint; row: Units; hidden: boolean }>) {
  return (
    <span className={styles.amounts}>
      <span className="num">
        <span className={styles.quantity}>{amount(meme, row.memeDecimals, hidden)}</span><AmountUnit unit={row.memeUnit} />
      </span>
      <span className="num">
        <span className={styles.quantity}>{amount(quote, row.quoteDecimals, hidden)}</span><AmountUnit unit={row.quoteUnit} />
      </span>
    </span>
  );
}

type Units = Readonly<{ memeSymbol: string; memeDecimals: number | null; quoteSymbol: string; quoteDecimals: number | null; memeUnit: AmountUnitCoin; quoteUnit: AmountUnitCoin }>;

function unitsOf(row: Readonly<{ coin: string; quote: string; memeDecimals: number | null; quoteDecimals: number | null }> & Partial<{ symbol: string | null; iconUrl: string | null }>): Units {
  const memeSymbol = row.symbol ?? typeName(row.coin);
  const quote = quoteSymbol(row.quote);
  return {
    memeSymbol, memeDecimals: row.memeDecimals, quoteSymbol: quote, quoteDecimals: row.quoteDecimals ?? createQuoteOf(row.quote)?.decimals ?? null,
    // Logos stand in for tickers, one width each, so the figures line up.
    memeUnit: { id: row.coin, symbol: memeSymbol, iconUrl: row.iconUrl ?? null, coinType: row.coin },
    quoteUnit: { id: row.quote, symbol: quote, coinType: row.quote },
  };
}

/** The words for a share's three figures, the same on the coin page's fees. */
const FIGURES = { accrued: "Earned", claimed: "Claimed", outstanding: "Unclaimed" } as const;

/** Creator fee ledger with an inline refusal when the claim fails. */
function LedgerClaim({
  claims,
  target,
  ariaLabel,
  label = "Claim",
}: Readonly<{ claims: Claims; target: ClaimTarget; ariaLabel: string; label?: string }>) {
  const view = claims.view(target.key, undefined, target.collection?.received);
  return (
    <div className={styles.control}>
      <div aria-live="polite">
        <ClaimButton ariaLabel={ariaLabel} claims={claims} label={label} small target={target} />
      </div>
      {view.state === "failed" ? (
        <p className={styles.refusal} role="alert">
          {view.message}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Whom a launch row's claims are for: the shared claim path and the wallet it signs with. A
 * ledger is claimable from here when its row is that wallet's, the wallet holds the launch's cap
 * (a launch whose caps were never claimed has none to claim with), and something is unclaimed.
 */
type LaunchClaiming = Readonly<{ claims: Claims; wallet: string }> | null;

type LedgerShare = Readonly<{ meme: Share; quote: Share }>;

/** Nothing left to claim from a ledger. Kept outside components: the React Compiler can't read bigint literals. */
function settled(share: LedgerShare): boolean {
  return share.meme.outstanding === 0n && share.quote.outstanding === 0n;
}

/**
 * Which of two claims this press is, when a coin's fees sit before and after bonding: the curve's
 * first ("1/2"), then the vault's ("2/2") right after the first lands. Each is its own transaction.
 */
function claimStep(claiming: LaunchClaiming, row: WalletLaunchReward, next: Readonly<{ vault: boolean }>): "1/2" | "2/2" | null {
  if (claiming === null || !row.vault || settled(row.vault)) return null;
  if (!next.vault) return "1/2";
  return claiming.claims.view(`launch-fees:${row.launchId}`).state === "done" ? "2/2" : null;
}

function ledgerClaim(claiming: LaunchClaiming, row: WalletLaunchReward, share: Readonly<{ meme: Share; quote: Share }>, vault: boolean, units: Units, step: "1/2" | "2/2" | null = null): ReactNode {
  if (claiming === null || row.entitledBy !== "curve_fee_cap" || settled(share)) return null;
  const target = launchClaimTarget({ launchId: row.launchId, name: row.name ?? units.memeSymbol }, { vault, claimed: `${share.meme.claimed}:${share.quote.claimed}` });
  const ledger = vault ? "migration vault" : "bonding curve";
  const of = step ? `, step ${step.replace("/", " of ")}` : "";
  return <LedgerClaim claims={claiming.claims} label={step ? `Claim ${step}` : "Claim"} target={target} ariaLabel={`Claim ${units.memeSymbol} creator fees from the ${ledger}${of}`} />;
}

/** Both ledgers as one: before and after migration add up, as a trader reads their fees. Kept outside components for the bigint sums. */
function combined(row: WalletLaunchReward): LedgerShare {
  const add = (a: Share, b: Share | undefined): Share => b ? { accrued: a.accrued + b.accrued, claimed: a.claimed + b.claimed, outstanding: a.outstanding + b.outstanding } : a;
  return { meme: add(row.curve.meme, row.vault?.meme), quote: add(row.curve.quote, row.vault?.quote) };
}

/** The ledger the one Claim takes next: the bonding curve's, then the migration vault's. Each is its own transaction. */
function nextLedger(row: WalletLaunchReward): Readonly<{ share: LedgerShare; vault: boolean }> | null {
  if (!settled(row.curve)) return { share: row.curve, vault: false };
  if (row.vault && !settled(row.vault)) return { share: row.vault, vault: true };
  return null;
}

/**
 * One launch's creator fees, read in a second: the coin, then Earned, Claimed and Unclaimed across
 * the row, and one Claim. The curve and pool ledgers are summed; the explorer has the split.
 * `wallet` names the linked wallet the fees belong to when the reader has several.
 */
function LaunchFee({ row, hidden, claiming, wallet }: Readonly<{ row: WalletLaunchReward; hidden: boolean; claiming: LaunchClaiming; wallet: string | null }>) {
  const units = unitsOf(row);
  const total = combined(row);
  const [open, setOpen] = useState(false);
  const figuresId = useId();
  const next = nextLedger(row);
  return (
    <div className={own.fee}>
      <Link className={styles.name} href={coinPagePath(row.coin)}>
        <CoinMark coin={{ key: row.launchId, coinType: row.coin, iconUrl: row.iconUrl ?? "", round: false, symbol: units.memeSymbol }} size={40} />
        <span>
          <b>{row.name ?? "Unnamed coin"}</b>
          <span className={own.sub}>
            {LIFECYCLE_LABELS[row.lifecycle]}
            {wallet ? <> · <span className="sr-only">wallet </span>{shortId(wallet)}</> : null}
          </span>
        </span>
      </Link>
      {/* On phones Unclaimed leads and Earned and Claimed wait behind a tap; desktop shows all three across the row. */}
      <dl className={own.figures} data-open={open || undefined} id={figuresId}>
        {(["accrued", "claimed", "outstanding"] as const).map((figure) => (
          <div data-figure={figure} key={figure}>
            <dt>
              <span className={figure === "outstanding" ? own.wideLabel : undefined}>{FIGURES[figure]}</span>
              {/* On phones the Unclaimed label is the tap that opens Earned and Claimed under it. */}
              {figure === "outstanding" ? <DisclosureButton aria-controls={figuresId} aria-expanded={open} className={own.more} onClick={() => setOpen((value) => !value)} size="sm" variant="ghost">
                {FIGURES.outstanding}<span className="sr-only">, show earned and claimed</span>
              </DisclosureButton> : null}
            </dt>
            <dd>
              {figure === "outstanding" && next === null
                ? <span className={styles.localState}>All claimed</span>
                : <Pair meme={total.meme[figure]} quote={total.quote[figure]} row={units} hidden={hidden} />}
            </dd>
          </div>
        ))}
      </dl>
      <div className={own.feeClaim}>
        {/* Fees from before and after bonding are two transactions: the button says which one this is. */}
        {next ? ledgerClaim(claiming, row, next.share, next.vault, units, claimStep(claiming, row, next)) : null}
      </div>
    </div>
  );
}

/** Whether the reader can claim a launch's fees from here right now: one coin is one thing to claim, whichever ledgers hold them. */
function claimableLedgers(claiming: LaunchClaiming, row: WalletLaunchReward): number {
  if (claiming === null || row.entitledBy !== "curve_fee_cap") return 0;
  return nextLedger(row) === null ? 0 : 1;
}

/** A wallet's list in its honest state: skeleton, rows or a retry. Its section shows one empty state for every wallet. */
function List<Row>({
  pages,
  subject,
  errorTitle,
  skeleton,
  more,
  retry,
  children,
}: Readonly<{
  pages: WalletPages<Row>;
  subject: string;
  errorTitle?: string;
  /** The pending row's shape, and the read's name for its status label. */
  skeleton: Readonly<{ label: string }>;
  more: () => void;
  retry: () => void;
  children: (row: Row) => ReactNode;
}>) {
  if (pages.status === "loading") return <LaunchRewardsSkeleton {...skeleton} />;
  if (pages.status === "error") {
    return (
      <EmptyState action={<Button onClick={retry}>Try again</Button>} role="alert" title={errorTitle ?? `${subject} could not load`}>
        {errorTitle ? null : <>Nothing changed: {describeReason(pages.failed ?? "unreachable")}. Try again in a moment.</>}
      </EmptyState>
    );
  }
  return (
    <>
      {pages.rows.map(children)}
      {pages.failed ? (
        <p className={styles.note} role="alert">
          More could not be loaded: {describeReason(pages.failed)}. Try again.
        </p>
      ) : null}
      {/* The busy Load more names the read; its pending row stays silent. */}
      {pages.loadingMore ? <LaunchRewardsSkeleton {...skeleton} silent /> : null}
      {pages.next ? (
        <Button loading={pages.loadingMore} loadingLabel={`Loading more ${subject.toLowerCase()}`} onClick={more}>
          Load more
        </Button>
      ) : null}
    </>
  );
}

/** Each launchpad list's words: its heading, what it is, its pending shape and its empty state. */
const LISTS = {
  fees: {
    title: "Launch fees",
    skeleton: { label: "Loading launch fees" },
    empty: { title: "No launch fees yet", hint: "Trading fees from your launches appear here." },
  },
  rights: {
    title: "Creator caps",
    note: "Claim both caps to collect trading fees and edit coin details.",
    loading: "Loading creator caps",
    loadingMore: "Loading more creator caps",
  },
} as const;

/** A section's one empty state, once every linked wallet's read has answered with no rows. */
function ListEmpty({ list, rows }: Readonly<{ list: "fees"; rows: number | undefined }>) {
  if (rows !== 0) return null;
  const { title, hint } = LISTS[list].empty;
  return <EmptyState compact icon={<BoltIcon />} title={title}>{hint}</EmptyState>;
}

/** Reports a wallet's list to its section: rows read (for the one empty state) and, for fees, ledgers to claim now. */
function ReportList({ part, address, rows, ready }: Readonly<{ part: "fees"; address: string; rows: number | undefined; ready?: number | undefined }>) {
  useClaimsReport(`${part}-rows:${address}`, rows);
  return <ReportReady address={address} ready={ready} />;
}

function ReportReady({ address, ready }: Readonly<{ address: string; ready: number | undefined }>) {
  useClaimsReport(`fees:${address}`, ready);
  return null;
}

function listRows<Row>(pages: WalletPages<Row>): number | undefined {
  if (pages.status === "loading") return undefined;
  // A failed read shows its own retry; it is not "no rows", so it never adds the empty state.
  if (pages.status === "error") return 1;
  return pages.rows.length + (pages.next === null ? 0 : 1);
}

function answeredClaims(claiming: LaunchClaiming, rows: readonly WalletLaunchReward[]): string {
  if (claiming === null) return "";
  return rows.flatMap((row) => [
    [false, row.curve] as const,
    ...(row.vault ? [[true, row.vault] as const] : []),
  ].map(([vault, share]) => {
    const target = launchClaimTarget({ launchId: row.launchId, name: row.name ?? typeName(row.coin) }, { vault, claimed: `${share.meme.claimed}:${share.quote.claimed}` });
    return `${target.key}=${claiming.claims.view(target.key, undefined, target.collection?.received).state}`;
  })).filter((entry) => entry.endsWith("=done") || entry.endsWith("=failed")).join("|");
}

function WalletFees({
  address,
  heading,
  dependencies,
  active,
  hidden,
  claiming,
  refreshOn = "",
  rightsAwaitingFees = [],
}: Readonly<{
  address: string;
  heading: boolean;
  dependencies: MarketDataDependencies;
  active: boolean;
  hidden: boolean;
  claiming: LaunchClaiming;
  /** Answered creator-rights claims of this wallet: once their caps are indexed here, their fees become this list's rows. */
  refreshOn?: string;
  rightsAwaitingFees?: readonly string[];
}>) {
  const fees = useWalletPages(readLaunchFeesPage, (row) => row.launchId, address, dependencies, active);
  const wallet = heading ? address : null;
  const claimsAnswered = answeredClaims(claiming, fees.state.rows);
  const answered = [claimsAnswered, refreshOn].filter(Boolean).join("#");
  const missingFees = rightsAwaitingFees.filter((launchId) => !fees.state.rows.some((row) => row.launchId === launchId && row.entitledBy === "curve_fee_cap")).join("|");
  const settling = [claimsAnswered.split("|").filter((entry) => entry.endsWith("=done")).join("|"), missingFees].filter(Boolean).join("#");
  const refresh = useEffectEvent(() => fees.refresh());
  useEffect(() => {
    if (!answered) return undefined;
    refresh();
  }, [answered]);
  useEffect(() => settling ? watchClaimSettlement(refresh) : undefined, [settling]);
  const ready = fees.state.status === "loading" ? undefined : fees.state.rows.reduce((sum, row) => sum + claimableLedgers(claiming, row), 0);
  return (
    <>
      <ReportList part="fees" address={address} rows={listRows(fees.state)} ready={ready} />
      <List pages={fees.state} subject={LISTS.fees.title} skeleton={LISTS.fees.skeleton} more={fees.more} retry={fees.retry}>
        {(row) => <LaunchFee key={row.launchId} row={row} hidden={hidden} claiming={claiming} wallet={wallet} />}
      </List>
    </>
  );
}

/** Whether the account's creator commitment (LP-16) is known yet, for its pending creator claims. */
export type CreatorAccountRead =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "ready"; commitment: string | null; assigned?: RightsList }>
  | Readonly<{ status: "failed"; retry: () => void }>;

/** Whether the Blast wallet (`/me/wallet`) is known yet; a ready null address is an account without one. */
export type CreatorWalletRead =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "ready"; address: string | null }>
  | Readonly<{ status: "failed"; retry: () => void }>;

/** One launch whose creator rights the reader can claim: its identity, and the claim. */
function CreatorRight({ row, claims, wallet }: Readonly<{ row: CreatorRow; claims: Claims | null; wallet: string | null }>) {
  const action = useShellActions();
  const symbol = row.symbol ?? typeName(row.coin);
  const target = creatorCapsClaimTarget({ launchId: row.launchId, name: symbol }, wallet ?? undefined);
  return <CreatorCapRow row={row} wallet={wallet} action={wallet
    ? claims && <ClaimButton small claims={claims} target={target} label="Claim caps" ariaLabel={`Claim ${symbol} creator caps`} />
    : <KitButton size="lg" variant="primary" onClick={() => action("openFund")}>Set up wallet</KitButton>} />;
}

/** The creator-rights claims of `listed` launches that have answered, as one value that changes when another answers. */
function answeredRights(claims: Claims | null, listed: readonly string[]): string {
  if (claims === null) return "";
  return listed
    .map((launchId) => `creator-caps:${launchId}`)
    .map((key) => `${key}=${claims.view(key).state}`)
    .filter((entry) => entry.endsWith("=done") || entry.endsWith("=failed"))
    .join("|");
}

type CreatorRow = Pick<PendingCreatorClaim, "launchId" | "coin" | "iconUrl" | "symbol">;
type RightsList = Readonly<{ state: WalletPages<CreatorRow>; retry: () => void; refresh: () => void; more: () => void }>;

/** Where the creator-rights reads stand together: the first failure, whether any is pending, paging, and one retry for every failed read. */
function rightsReads(account: CreatorAccountRead, wallet: CreatorWalletRead, lists: readonly RightsList[]) {
  const recipientFailed = account.status === "failed" || wallet.status === "failed";
  return {
    failure: recipientFailed ? "unreachable" : (lists.find((list) => list.state.status === "error")?.state.failed ?? null),
    pending: account.status === "loading" || wallet.status === "loading" || lists.some((list) => list.state.status === "loading"),
    moreFailure: lists.find((list) => list.state.status === "ready" && list.state.failed)?.state.failed ?? null,
    loadingMore: lists.some((list) => list.state.loadingMore),
    more: lists.some((list) => list.state.next !== null),
    retry: () => {
      if (account.status === "failed") account.retry();
      if (wallet.status === "failed") wallet.retry();
      lists.filter((list) => list.state.status === "error").forEach((list) => list.retry());
    },
  };
}

/**
 * The launches whose creator rights the reader can still claim (LP-17), from blast-infra's
 * `/v1/creator-claims` for the Blast wallet (`recipient=`) and for the account's commitment
 * (`account=`): plus individually verified X assignments from the private inbox.
 * Another linked wallet's launches are not offered here. While any read is pending and nothing
 * is listed, the section shows a pending row; a failed read (the wallet's, the commitment's or a
 * list's) offers a retry; only when every read answered empty is there no section. Rows keep the
 * order they arrived in, so a later page never lands above rows already shown. After a
 * claim answers, both lists and the Blast wallet's fees read again until
 * blast-infra shows where the caps went; the client never moves a row on its own.
 */
type CreatorRightsInput = Readonly<{
  wallet: CreatorWalletRead;
  account: CreatorAccountRead;
  dependencies: MarketDataDependencies;
  active: boolean;
  claims: Claims | null;
}>;

function useCreatorRightsReads({ wallet, account, dependencies, active, claims }: CreatorRightsInput) {
  const commitment = account.status === "ready" ? account.commitment : null;
  const address = wallet.status === "ready" ? wallet.address : null;
  const byWallet = useWalletPages(readWalletCreatorClaimsPage, (row) => row.launchId, address ?? "", dependencies, active && address !== null);
  const byAccount = useWalletPages(readAccountCreatorClaimsPage, (row) => row.launchId, commitment ?? "", dependencies, active && commitment !== null);
  // The lists this reader has: an account without a Blast wallet has no wallet list to read.
  const lists: RightsList[] = [];
  if (commitment !== null) lists.push(byAccount);
  if (address !== null) lists.push(byWallet);
  if (account.status === "ready" && account.assigned) lists.push(account.assigned);
  const answeredRows = new Map(lists.flatMap((list) => list.state.rows).map((row) => [row.launchId, row] as const));

  // Every launch this section has listed, in the order it arrived and kept after it leaves: rows
  // show in that order, and a claim's answer still drives the reads that move its row (adjusted
  // during render, React's pattern for derived state).
  const { rows, listed } = useListedRights(answeredRows);
  const completed = claims === null ? [] : listed.filter((launchId) => claims.view(`creator-caps:${launchId}`).state === "done");
  const answered = answeredRights(claims, rows.map((row) => row.launchId));
  const settling = answered.split("|").filter((entry) => entry.endsWith("=done")).join("|");
  const refresh = useEffectEvent(() => lists.forEach((list) => list.refresh()));
  useEffect(() => {
    if (!answered) return undefined;
    refresh();
  }, [answered]);
  useEffect(() => settling ? watchClaimSettlement(refresh) : undefined, [settling]);

  const { failure, pending, moreFailure, loadingMore, more, retry } = rightsReads(account, wallet, lists);
  return { rows: wallet.status === "ready" ? rows : [], address, answered, completed, failure, pending, moreFailure, loadingMore, more, retry, lists };
}

function useListedRights(answeredRows: ReadonlyMap<string, CreatorRow>) {
  const [listed, setListed] = useState<readonly string[]>([]);
  const listedIds = new Set(listed);
  const added = [...answeredRows.keys()].filter((launchId) => !listedIds.has(launchId));
  if (added.length > 0) setListed([...listed, ...added]);
  const rows = [...listed, ...added].flatMap((launchId) => answeredRows.get(launchId) ?? []);
  return { rows, listed };
}

function CreatorRights({ reads, claims }: Readonly<{ reads: ReturnType<typeof useCreatorRightsReads>; claims: Claims | null }>) {
  const { rows, failure, pending, moreFailure, loadingMore, more, retry, lists } = reads;
  // Only every read answering empty means there is nothing to claim.
  if (rows.length === 0 && failure === null && !pending && !more) return null;
  return (
    <ClaimsSection id="caps" title={LISTS.rights.title} ready={rows.length === 0 && pending ? undefined : rows.length}>
      <p className={styles.note}>{LISTS.rights.note}</p>
      {rows.map((row) => <CreatorRight key={row.launchId} row={row} claims={claims} wallet={reads.address} />)}
      {rows.length === 0 && failure === null && pending ? <CreatorRightsSkeleton label={LISTS.rights.loading} /> : null}
      {failure !== null ? (
        <EmptyState action={<Button onClick={retry}>Try again</Button>} role="alert" title={`${LISTS.rights.title} could not load`}>
          Nothing changed: {describeReason(failure)}. Try again in a moment.
        </EmptyState>
      ) : null}
      {moreFailure ? (
        <p className={styles.note} role="alert">
          More could not be loaded: {describeReason(moreFailure)}. Try again.
        </p>
      ) : null}
      {/* The busy Load more names the read; its pending row stays silent. */}
      {loadingMore ? <CreatorRightsSkeleton label={LISTS.rights.loadingMore} silent /> : null}
      {more ? (
        <Button loading={loadingMore} loadingLabel={LISTS.rights.loadingMore} onClick={() => lists.forEach((list) => list.more())}>
          Load more
        </Button>
      ) : null}
    </ClaimsSection>
  );
}

/**
 * The portfolio's launchpad rewards: for each linked wallet, the creator fees of the launches it
 * can claim for — the launch's `CurveFeeCap` as blast-infra follows it, so a cap moved to another
 * wallet moves the launch there — both ledgers summed, one collapsed Claims section across every linked wallet. Holder payouts
 * are Holder rewards' (the same vault payouts), so they are not listed twice. Read in the
 * browser while signed in, through this app's private market routes; never in the server's HTML.
 * `addresses` null is a reader whose wallets are not known yet: both lists show as pending.
 * With `claims` (the shell's claim path), the rows of `claimWallet` — the Blast wallet, which
 * signs — can be claimed in place; the other wallets' rows are shown, not claimed, here.
 * `creatorAccount` (the account's creator commitment) adds the launches whose creator rights the
 * Blast wallet or the account can claim (LP-17), above the fees they lead to; `creatorWallet` is
 * the Blast wallet's read state (by default pending while `claimWallet` is null).
 */
export function LaunchRewards({
  addresses,
  active,
  hidden,
  market,
  claims,
  claimWallet = null,
  creatorAccount,
  creatorWallet,
  children,
}: Readonly<{
  /** Sections the page shows after launch fees. */
  children?: ReactNode;
  addresses: readonly string[] | null;
  active: boolean;
  hidden: boolean;
  market?: MarketDataDependencies;
  claims?: Claims;
  claimWallet?: string | null;
  creatorAccount?: CreatorAccountRead;
  creatorWallet?: CreatorWalletRead;
}>) {
  const browser = useMemo(() => browserMarketDependencies(null), []);
  const dependencies = market ?? browser;
  const availableClaims = claims?.available ? claims : null;
  const creatorReads = useCreatorRightsReads({
    wallet: creatorWallet ?? (claimWallet === null ? { status: "loading" } : { status: "ready", address: claimWallet }),
    account: creatorAccount ?? { status: "loading" },
    dependencies,
    active: active && creatorAccount !== undefined,
    claims: availableClaims,
  });
  const rights = creatorAccount ? <CreatorRights reads={creatorReads} claims={availableClaims} /> : null;
  const wallets = addresses ?? [];
  const pending = addresses === null;
  const tallied = useHasClaimsTally();
  const body = (
    <>
      {rights}
      {pending || wallets.length > 0 ? (
        <FeesSection pending={pending}>
          {wallets.map((address) => (
            <WalletFees
              key={address}
              address={address}
              heading={wallets.length > 1}
              dependencies={dependencies}
              active={active}
              hidden={hidden}
              claiming={claims?.available && address === claimWallet ? { claims, wallet: address } : null}
              refreshOn={address === claimWallet ? creatorReads.answered : ""}
              rightsAwaitingFees={address === claimWallet ? creatorReads.completed : []}
            />
          ))}
        </FeesSection>
      ) : null}
      {children}
    </>
  );
  // Alone (outside the Claims page), the sections still sum their wallets for one empty state.
  return tallied ? body : <ClaimsTallyProvider>{body}</ClaimsTallyProvider>;
}

/** Launch fees across every linked wallet: one section, one count to claim, one empty state. */
function FeesSection({ pending, children }: Readonly<{ pending: boolean; children: ReactNode }>) {
  const ready = useClaimsPartsTotal("fees:");
  const rows = useClaimsPartsTotal("fees-rows:");
  return (
    <ClaimsSection id="fees" title={LISTS.fees.title} ready={pending ? undefined : ready}>
      {pending ? <LaunchRewardsSkeleton {...LISTS.fees.skeleton} /> : children}
      <ListEmpty list="fees" rows={pending ? undefined : rows} />
    </ClaimsSection>
  );
}
