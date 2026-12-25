"use client";

import { useQuery } from "@tanstack/react-query";

import { cappedFrom, everyonePhase, isOversubscribed, perWalletText, refundsBackers, teamUnlockState } from "@blast/core/modules/presale/presentation.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { vestingDurationText } from "@blast/core/web/contracts/vesting.ts";
import { NOT_OPEN_YET, NO_VALUE, bpsShare, opensAt, ppmPct } from "@blast/core/web/format.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { ClockIcon, CoinsIcon, LockIcon, PeopleIcon, PieIcon, RocketIcon, ShieldIcon, SwapIcon, WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { unlockSpan } from "#web/components/social/commit/presale-rows.tsx";
import { presaleDetailQuery } from "#web/components/social/queries.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { Row } from "./bits";
import { cx } from "./cx";
import { lastLaunchDay } from "./sale-screen";

type DetailProps = Readonly<{ detail: SocialPresaleDetail }>;

function teamUnlockRead(detail: SocialPresaleDetail, query: Readonly<{ isFetching: boolean; isError: boolean }>) {
  return query.isFetching && detail.terms === null ? "loading" : query.isError ? "error" : "ready";
}

/** A schedule from its length and its cliff: "12 mo, 3-mo cliff" or "6 mo". */
function vestText(durationMs: number, cliffMs: number): string {
  return `${vestingDurationText(durationMs)}${cliffMs ? `, ${vestingDurationText(cliffMs).replace(" ", "-")} cliff` : ""}`;
}

/**
 * How long the team's coins are locked: the confirmed schedule ("12 mo, 3-mo cliff"), or its explicit state: not
 * confirmed, no allocation, no lock, wallets that differ, loading, failed with a retry, unavailable. A cancelled sale
 * has no team unlocks.
 */
export function TeamVestingRow({ detail }: DetailProps) {
  const queries = useAppQueryClient();
  const query = useQuery({ ...presaleDetailQuery(detail.presale.presale_id), enabled: false }, queries);
  const state = teamUnlockState(detail, teamUnlockRead(detail, query));
  if (state.kind === "cancelled") return null;
  const value = {
    configured: state.kind === "configured" ? vestText(state.durationMs, state.cliffMs) : "",
    pending: "Not confirmed yet",
    none: "No team tokens",
    unlocked: "None, paid at launch",
    mixed: "Differs by wallet",
    loading: "",
    error: "Couldn’t load",
    unavailable: "Couldn’t load",
  }[state.kind];
  return (
    <div>
      <dt><LockIcon />Team lock</dt>
      <dd className="num">
        <span aria-busy={state.kind === "loading" || undefined} aria-label={state.kind === "loading" ? "Loading team schedule" : undefined} role={state.kind === "configured" ? undefined : state.kind === "error" ? "alert" : "status"}>
          {state.kind === "loading" ? <SkeletonText>12 mo, 3-mo cliff</SkeletonText> : value}
        </span>
        {state.kind === "error" || state.kind === "unavailable" ? <KitButton className={cx("row-retry")} onClick={() => void query.refetch()} size="xs" variant="text">Try again</KitButton> : null}
      </dd>
    </div>
  );
}

/** When an allowlist sale opens to everyone, or since when it is. */
function PublicOpeningRow({ at, start, opened }: Readonly<{ at: number; start: number; opened: boolean }>) {
  return <Row icon={<ClockIcon />} label="Open to everyone">{at <= start ? "From the start" : <>{opened ? "Since " : null}<DateStamp at={at} label="public opening time" /></>}</Row>;
}

/** An allowlist by its size, and when everyone may join after it, or since when they do. */
export function WhoCanJoinRows({ detail, now }: DetailProps & Readonly<{ now: number }>) {
  const { presale: sale, terms } = detail;
  const wallets = terms?.eligibility.kind === "allowlisted" ? terms.eligibility.wallets : null;
  if (!sale.allowlisted && wallets === null) return <Row icon={<PeopleIcon />} label="Who can join">Anyone</Row>;
  const opensMs = terms?.public_buy?.from_ms;
  const opened = everyonePhase(detail, now) !== null;
  const list = wallets === null ? "Allowlist" : `Allowlist, ${wallets.toLocaleString("en-US")} ${wallets === 1 ? "wallet" : "wallets"}`;
  return <>
    <Row icon={<PeopleIcon />} label="Who can join">{opened ? "Anyone" : list}</Row>
    {opensMs === undefined ? null : <PublicOpeningRow at={opensMs} opened={opened} start={sale.start_ms} />}
  </>;
}

/** Past the target everyone gets their share of the tokens, and the rest of their money comes back. */
const OVERFLOW = "Shared out, rest refunded";

/** Whether a sale stops at its target, and what happens to money past it. A full one may still run to its end: whether it closes early is another term, which the read leaves out. */
export function FundingRuleRows({ detail }: DetailProps) {
  const { presale: sale, terms } = detail;
  const capped = terms?.hard_cap ?? sale.hard_cap ?? null;
  const capFrom = cappedFrom(detail);
  const capStartsLater = capFrom !== null && capFrom > sale.start_ms;
  const overflows = isOversubscribed(sale) || capped === false;
  return (
    <>
      {capped === true && <Row icon={<ShieldIcon />} label="Stops at target">{capStartsLater ? <>From <DateStamp at={capFrom} label="time it starts to stop at its target" /></> : "Yes"}</Row>}
      {overflows ? <Row icon={<PieIcon />} label="Above target">{OVERFLOW}</Row> : null}
      {!overflows && capped === true && capStartsLater ? <Row icon={<PieIcon />} label="Above target before then">{OVERFLOW}</Row> : null}
    </>
  );
}

/** What a wallet may put in, when the read says. */
export function PerWalletRow({ detail, now }: DetailProps & Readonly<{ now: number }>) {
  const perWallet = perWalletText(detail, now);
  return perWallet === NO_VALUE ? null : <Row icon={<WalletIcon />} label="Per wallet">{perWallet}</Row>;
}

/** When it opens or opened, when it ends or ended, and its last day to launch. */
function TimeRows({ detail, refunds }: DetailProps & Readonly<{ refunds: boolean }>) {
  const { presale: sale } = detail;
  const pending = sale.phase === "pending";
  const opens = pending ? opensAt(sale.start_ms) : sale.opened_ms ?? sale.start_ms;
  const ended = sale.phase === "open" || pending ? null : sale.ended_ms ?? sale.end_ms;
  const launches = refunds ? null : lastLaunchDay(detail);
  return <>
    <Row icon={<ClockIcon />} label={pending ? "Opens" : "Opened"}>{opens === null || opens <= 0 ? NOT_OPEN_YET : <DateStamp at={opens} label="presale opening time" />}</Row>
    <Row icon={<ClockIcon />} label={ended === null ? "Closes" : "Closed"}><DateStamp at={ended ?? sale.end_ms} label="presale closing time" /></Row>
    {launches === null ? null : <Row icon={<RocketIcon />} label="Launches by"><DateStamp at={launches} label="last day to launch" /></Row>}
  </>;
}

/** When a buyer's money is free again and when their coins come. */
function LockRows({ detail }: DetailProps) {
  const vesting = detail.terms?.buyer_vesting;
  return <>
    <Row icon={<LockIcon />} label="Your money">Locked until launch</Row>
    {vesting === undefined ? null : <Row icon={<CoinsIcon />} label="Your coins">{vesting === null ? "At launch" : `${unlockSpan(vesting)} after you claim`}</Row>}
    <TeamVestingRow detail={detail} />
  </>;
}

/** What the coin is once it trades: where, its pool, its fees and its supply. */
function CoinRows({ detail: { presale: sale, terms } }: DetailProps) {
  return <>
    <Row icon={<SwapIcon />} label="Trades on"><DexIdentity venue={sale.venue} /></Row>
    {terms ? <Row icon={<ShieldIcon />} label="Pool liquidity">Locked forever</Row> : null}
    {terms?.trading_fee_ppm == null ? null : <Row icon={<SwapIcon />} label="Trading fee">{ppmPct(terms.trading_fee_ppm)}</Row>}
    {terms?.holder_fee_bps ? <Row icon={<PieIcon />} label="Holders get">{bpsShare(Math.floor(terms.holder_fee_bps / 10) * 10)} of the fees</Row> : null}
    {terms?.burnable == null ? null : <Row icon={<CoinsIcon />} label="Supply">{terms.burnable ? "Burnable" : "Fixed"}</Row>}
  </>;
}

/** The full addresses, to check against what the project says elsewhere. */
function AddressRows({ detail: { presale: sale, creator } }: DetailProps) {
  return <>
    {sale.sale_token ? <Row icon={<CoinsIcon />} label="Coin address"><CopyAddress copyLabel="Copy full coin address" fullValueTip inline value={sale.sale_token} /></Row> : null}
    {creator ? <Row icon={<PeopleIcon />} label="Creator wallet"><CopyAddress copyLabel="Copy creator address" fullValueTip inline value={creator.wallet} /></Row> : null}
    {sale.audited ? <Row icon={<ShieldIcon />} label="Audit">Checked by Blast</Row> : null}
  </>;
}

const plain = (name: string) => name.trim().replace(/^\$/, "").toLowerCase();

/** Everything a presale fixes that its first screen does not say, one figure a row. */
export function SaleFacts({ detail, now }: DetailProps & Readonly<{ now: number }>) {
  const { presale: sale } = detail;
  const refunds = refundsBackers(sale, now);
  return <dl className={cx("kv")}>
    {plain(sale.name) === plain(sale.symbol) ? null : <Row icon={<CoinsIcon />} label="Name">{sale.name}</Row>}
    <TimeRows detail={detail} refunds={refunds} />
    <WhoCanJoinRows detail={detail} now={now} />
    <PerWalletRow detail={detail} now={now} />
    {sale.phase === "pending" && sale.interested > 0 ? <Row icon={<PeopleIcon />} label="Interested">{sale.interested.toLocaleString("en-US")}</Row> : null}
    {refunds ? null : <>
      <FundingRuleRows detail={detail} />
      <LockRows detail={detail} />
      <CoinRows detail={detail} />
    </>}
    <AddressRows detail={detail} />
  </dl>;
}
