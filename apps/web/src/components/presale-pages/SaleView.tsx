"use client";

import { RecentCoins } from "#web/components/social/recent-coins/RecentCoins.tsx";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CoinsIcon, LockIcon, PeopleIcon, RefundIcon, RocketIcon, SwapIcon } from "#web/components/blast-ui/Icons.tsx";
import { CoinPromoteLink, LiveCoinPromotions } from "#web/components/social/promotions/LiveCoinPromotions.tsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { SolidActivity } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { useCommitmentCues } from "./use-commitment-cues.ts";

import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";

import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { CoinTypeTag } from "#web/components/blast-ui/CoinTypeTag.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { TradeSheet } from "#web/components/launchpad/trade/TradeSheet.tsx";
import { CoinTradePlacement, useNarrowCoin } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { ChecksPanel, CoinCover, CoinTradingActivity, Fact } from "#web/components/social/bonding/CoinPageParts.tsx";
import { CoinIdentityHeader } from "#web/components/social/bonding/CoinHeaderParts.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { AllocationDonut } from "#web/components/blast-ui/blocks/coin/AllocationDonut.tsx";
import { CoinAge } from "#web/components/blast-ui/blocks/coin/CoinAge.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useTabBarAutoHide } from "#web/components/blast-ui/use-tabbar-autohide.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { useBoundaryClock } from "#web/components/social/use-boundary-clock.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { SegTabs, type SegItem } from "#web/components/blast-ui/kit/Seg.tsx";
import { useFeedbackReveal } from "#web/components/blast-ui/feedback-motion.ts";

import clsx from "clsx";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useLiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { SaleButton } from "./SaleButton";
import { FundingRuleRows, PerWalletRow, WhoCanJoinRows } from "./SaleFacts";
import { SaleFirstScreen } from "./SaleFirstScreen";
import { SaleEdit, SaleHead, SaleShareMenu } from "./SaleHead";
import { SaleRows } from "./SaleRows";
import { raisePortions, supplyCaption, supplyPortions, supplyText, type SaleTerms } from "./sale-splits";
import { useAgoClock, useSaleScreen } from "./use-sale-screen";
import { followedBackerRows } from "./followed-backers.ts";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { useEffect, useId, useMemo, useRef, useState, type FocusEvent, type ReactNode } from "react";

import { short } from "@blast/core/lib/format.ts";
import { NO_VALUE, ago, atomsGrouped, atomsValue, bpsShare, dollarsText, personName, ppmPct, qm, qty, quoteOf, readsInCoin, servedUsd, shortAddress, shortQty } from "@blast/core/web/format.ts";
import { bpsMultiple } from "@blast/core/lib/bps.ts";
import { CoinDetailTabs } from "#web/components/blast-ui/blocks/coin/CoinDetailTabs.tsx";
import { useOrdersExpected } from "#web/components/social/bonding/orders-expected.ts";
import { PoolCoinLinks } from "#web/components/social/bonding/PoolCoinLinks.tsx";
import coinStyles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { usePoolActivity } from "#web/components/social/bonding/PoolActivity.tsx";
import { SaleRewards } from "./SaleRewards.tsx";
import { SaleTheses } from "./SaleTheses.tsx";
import { SaleTradePanel } from "./SaleTradePanel";
import { CoinPositionProvider } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { FollowCoin } from "#web/components/social/watchlist/FollowCoin.tsx";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { tradesInApp } from "@blast/core/web/contracts/trades.ts";
import type { SocialPresaleBacker, SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";

import { ProgressBar } from "#web/components/blast-ui/ProgressBar.tsx";
import { CreatorProfileLink } from "#web/components/social/CreatorProfileLink.tsx";
import { PersonAvatar } from "#web/components/social/PersonAvatar.tsx";
import { ArtworkMark } from "#web/components/blast-ui/ArtworkMark.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { RelTag, Row } from "./bits";
import { cx, presaleSlots } from "./cx";
import { BuyerVestingCard } from "./BuyerVestingCard";
import { TeamVesting } from "./TeamVesting.tsx";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { hasSaleDue } from "./sale-claim-eligibility.ts";
import { fundingState, n, nextFigure, nextSaleTurn, saleShort, vestPlain } from "@blast/core/modules/presale/presentation.ts";
import { RaiseChart } from "./RaiseChart";
import { SaleMarket, useSaleMarketReads } from "./SaleMarket";
import { chartedPoolKey } from "#web/components/launchpad/coin/coin-chart-options.ts";
import { usePresalePoolRead } from "./presale-pool-read.ts";
import { CoinOpenedAtProvider } from "./coin-opened-at.tsx";
import { checkStatsOf, type CheckSource } from "#web/components/social/bonding/coin-checks.ts";
import { useCheckLinks, useCheckVerdict } from "#web/components/social/bonding/use-coin-checks.ts";
import { CheckVerdict } from "#web/components/blast-ui/blocks/coin/CheckVerdict.tsx";
import { SaleTradeFeed, SaleTrades } from "./SaleTrades";
import type { HomeCoinMarket } from "@blast/core/web/contracts/coin-market.ts";
import { TradeListSkeleton } from "#web/components/launchpad/activity/CompactTradeList.tsx";
import type { VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { fetchCoinMarket } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { IndexedPoolTrades, useIndexedPoolTradeView } from "#web/components/social/coins/IndexedPoolTrades.tsx";
import { indexedHistoryCue, useIndexedPoolSolid } from "#web/components/social/coins/use-indexed-pool-solid.ts";
import { latestCoinTapeCue, useSharedCoinTape } from "#web/components/social/coins/use-shared-coin-tape.ts";
import type { SocialSaleMetadata } from "@blast/core/web/contracts/sales.ts";
import { useSaleDetails, type SaleDetailsState } from "./SaleDetails";
import { saleLinkRows } from "./sale-link-rows.ts";
import { promotedSale, useSaleLink } from "./use-sale-link.ts";
import { CoinLink } from "#web/components/blast-ui/blocks/coin/coin-link-context.ts";

/** The live page's cards share Home's surface; inside a graduated coin's tabs the same cards draw flat. */
const SALE_CARD = clsx(cx("card sale-card"), fade.surface);

/** The commit hook: the commit dialog (§4/§11) registers it once the presale contract is live. */
export type SaleCommit = Readonly<{ open: (presaleId: string) => void }>;

/** The sale's creator, named "Dev" as on every coin page. */
function SaleCreator({ creator }: Readonly<{ creator: SocialPresaleDetail["creator"] }>) {
  if (!creator) return null;
  const { wallet, account } = creator;
  const name = account ? personName(account, "@") : undefined;
  return (
    <span className={coinStyles.creator}>
      <CopyAddress inline fullValueTip value={wallet} label="Dev" copyLabel="Copy dev wallet address" name={name} />
      {account ? <CreatorProfileLink person={account} /> : null}
    </span>
  );
}

/** A launched coin's Share, follow, project links and the creator's edits. It shares the same card as every other coin; in a pool with no chart no market cap can fill a card, so Share sends the presale's page. */
function SaleHeaderLinks({ sale, details }: Readonly<{ sale: Sale; details: SaleDetailsState }>) {
  const { metadata } = details;
  const { market, marketReading } = useSaleMarketReads(sale);
  const uncharted = !marketReading && chartedPoolKey(market?.pool) === null;
  return <PoolCoinLinks links={saleLinkRows(metadata)} read={usePresalePoolRead(market?.pool)} reading={marketReading}
    follow={<FollowCoin coinType={sale.sale_token} symbol={sale.symbol} quoteType={sale.quote_type} sale={sale} />}
    shareMenu={uncharted ? <SaleShareMenu metadata={metadata} sale={sale} /> : null}
    units={market && { memeDecimals: market.decimals, quoteDecimals: market.quote.decimals }}
    coin={{ coinType: sale.sale_token, symbol: sale.symbol.replace(/^\$/, ""), name: sale.name, iconUrl: sale.icon_url, quoteSymbol: sale.quote_symbol,
      graduated: true, note: metadata?.tagline }}><SaleEdit details={details} sale={sale} /></PoolCoinLinks>;
}

/** The coin header's row: Coin, Promote and Dev, then `SaleHeaderLinks`. */
function SaleCoinMetadata({ detail, details }: Readonly<{ detail: SocialPresaleDetail; details: SaleDetailsState }>) {
  const sale = detail.presale;
  return <>
    <span className={coinStyles.addresses}>
      {sale.sale_token ? <span className={coinStyles.coinAddress}><CoinTypeTag inline coinType={sale.sale_token} /></span> : null}
      <CoinPromoteLink coin={promotedSale(sale)} />
      <SaleCreator creator={detail.creator} />
    </span>
    <SaleHeaderLinks sale={sale} details={details} />
  </>;
}

/** A launched sale's mark, name and ticker, drawn by the coin pages' own header. */
function SaleIdentity({ sale }: Readonly<{ sale: Sale }>) {
  return <CoinIdentityHeader coin={{ key: sale.presale_id, coinType: sale.sale_token || undefined, iconUrl: sale.icon_url, round: false }}
    name={sale.name} symbol={sale.symbol.replace(/^\$/, "")} status="" graduated compact metadataInChart
    mark={sale.verified_team ? <CoinVerifiedMark /> : null} />;
}

/**
 * "Since launch": the backers' entry market cap, the market cap now, the
 * multiple, and where it trades. Market caps, not per-token prices (Jose,
 * 2026-12-17: a price like $0.00056 cannot be read at a glance), both in
 * dollars so the two compare directly. A figure that cannot be valued is
 * left out with its label.
 */
function SinceLaunch({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const sale = detail.presale;
  if (sale.phase !== "trading") return null;
  const entry = dollarMcap(detail, sale.presale_price_usd);
  const now = dollarMcap(detail, sale.price_usd);
  if (entry === null && now === null) return null;
  const multipleValue = n(sale.multiple);
  // Laid out as a curve coin's Launch history: a heading over one hairline, then label and value rows.
  return (
    <section aria-label="Since launch" className={coinStyles.launchHistory}>
      <h3 className={coinStyles.splitTitle}>Since launch</h3>
      <dl className={coinStyles.facts}>
        {entry === null ? null : <Fact label="Entry MCap">{entry}</Fact>}
        {now === null ? null : <Fact label="MCap now">{now}</Fact>}
        {sale.multiple != null && <Fact label="Since the presale"><span className={cx(multipleValue >= 1 ? "up" : "down")}>{multipleValue.toFixed(1)}×</span></Fact>}
        <Fact label="Trading on"><DexIdentity size={18} venue={sale.venue} /></Fact>
      </dl>
    </section>
  );
}

/** A dollar price times the coin's total supply, compact ("$1.2M"); null without either. */
function dollarMcap(detail: SocialPresaleDetail, priceUsd: string | null): string | null {
  const supply = atomsValue(detail.terms?.supply.total ?? null, detail.presale.sale_decimals);
  const price = priceUsd === null ? NaN : Number(priceUsd);
  return supply === null || !(price > 0) ? null : short(price * supply);
}

type TabKey = "backers" | "thesis" | "activity";
const SALE_TABS: readonly SegItem<TabKey>[] = [
  { value: "backers", label: "Backers", id: "saleTab-backers", "aria-controls": "tabBody" },
  { value: "thesis", label: "Thesis", id: "saleTab-thesis", "aria-controls": "tabBody" },
  { value: "activity", label: "Activity", id: "saleTab-activity", "aria-controls": "tabBody" },
];

/** The backers table lists at most this many (the read's largest). */
const BACKERS_MAX = 25;
/** It shows this many until "Show N more" (OA-24). */
export const BACKERS_FIRST = 10;

function BackersEmpty({ followingOnly, overOneK, onFilter }: Readonly<{
  followingOnly: boolean;
  overOneK: boolean;
  onFilter: (key: "following" | "big") => void;
}>) {
  const filtered = followingOnly || overOneK;
  const reset = () => {
    if (followingOnly) onFilter("following");
    if (overOneK) onFilter("big");
  };
  return <EmptyState compact icon={<PeopleIcon />} role="status" title={filtered ? "No backers fit these filters" : "No backers to show"}
    action={filtered && <KitButton onClick={reset}>Show all backers</KitButton>} />;
}

function BackersTable({
  detail,
  entry,
  now,
  followingOnly,
  overOneK,
  onFilter,
}: Readonly<{
  detail: SocialPresaleDetail;
  entry: SocialPresaleViewerEntry | null;
  now: number;
  followingOnly: boolean;
  overOneK: boolean;
  onFilter: (key: "following" | "big") => void;
}>) {
  const agoNow = useAgoClock(now);
  const followed = new Set(entry?.following.map((row) => row.account.callsign) ?? []);
  let rows: readonly SocialPresaleBacker[] = followingOnly ? followedBackerRows(detail.presale, entry) : detail.backers.top;
  if (overOneK) rows = rows.filter((row) => n(row.commitment_usd) >= 1_000);
  rows = rows.slice(0, BACKERS_MAX);
  // OA-24: ten rows first, then "Show N more"; a new filter starts clipped again, as the gate redraws the table.
  const filterKey = `${followingOnly}:${overOneK}`;
  const [opened, setOpened] = useState<string | null>(null);
  const clipped = opened !== filterKey && rows.length > BACKERS_FIRST;
  const shown = clipped ? rows.slice(0, BACKERS_FIRST) : rows;
  const top10 = detail.backers.top10_bps / 100;
  return (
    <>
      <div className={cx("conc")}>
        <span>Top 10 backers hold <b className={cx("num")}>{top10.toFixed(1)}%</b> of the raise</span>
        <ProgressBar pct={top10} small />
      </div>
      <div className={cx("bfilters")}>
        <ButtonBase aria-pressed={followingOnly} className={cx(presaleSlots.overlay, followingOnly && presaleSlots.on)} onClick={() => onFilter("following")}>
          Following only
        </ButtonBase>
        <ButtonBase aria-pressed={overOneK} className={cx(presaleSlots.overlay, overOneK && presaleSlots.on)} onClick={() => onFilter("big")}>
          Over $1K
        </ButtonBase>
      </div>
      <div className={cx("tbl-wrap")}>
        <table className={cx("tbl")}>
          <thead>
            <tr>
              <th className={cx("backer-desktop")}>#</th>
              <th>Backer</th>
              <th className={cx("r")}>Committed</th>
              <th className={cx("r backer-desktop")}>Of raise</th>
              <th className={cx("backer-desktop")}>When</th>
              <th className={cx("backer-desktop")}>Thesis</th>
              <th className={cx("backer-expand")}><span className="sr-only">Details</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={7}>
                <BackersEmpty followingOnly={followingOnly} overOneK={overOneK} onFilter={onFilter} />
              </td></tr>
            ) : shown.map((row, index) => (
              <BackerRow following={!!row.account && followed.has(row.account.callsign)} key={row.wallet} now={agoNow} rank={index + 1} row={row} sale={detail.presale} />
            ))}
          </tbody>
        </table>
      </div>
      {clipped ? (
        <KitButton className={cx(presaleSlots.moreBacked)} onClick={() => setOpened(filterKey)} size="xs">
          Show {rows.length - BACKERS_FIRST} more
        </KitButton>
      ) : null}
      {!followingOnly && !overOneK && detail.presale.participants > BACKERS_MAX && rows.length >= BACKERS_MAX ? (
        <p className={cx("tbl-note")}>The 25 largest of {detail.presale.participants.toLocaleString("en-US")} backers</p>
      ) : null}
    </>
  );
}

function BackerRow({ following, now, rank, row, sale }: Readonly<{
  following: boolean;
  now: number;
  rank: number;
  row: SocialPresaleBacker;
  sale: SocialPresaleDetail["presale"];
}>) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const name = row.account ? personName(row.account, "@") : shortAddress(row.wallet);
  const quote = quoteOf(sale);
  const committed = qm(quote, { usd: row.commitment_usd, atoms: row.commitment_atoms }, readsInCoin(quote) ? 2 : 0) ?? "Couldn’t load";
  const share = `${(row.share_bps / 100).toFixed(2)}%`;
  const time = row.last_commit_ms === null ? NO_VALUE : ago(row.last_commit_ms, now);
  return <>
    <tr>
      <td className={cx("num muted backer-desktop")}>{rank}</td>
      <td>
        <span className={cx("bk")}>
          {row.account ? <PersonAvatar person={row.account} size={26} /> : <AvatarBall decorative name={row.wallet} size="xs" />}
          {row.account ? <Link href={`/@${row.account.callsign}`}>{name}</Link> : <span className="mono">{name}</span>}
          {following ? <RelTag>Following</RelTag> : null}
        </span>
      </td>
      <td className={cx("num r")}>{committed}</td>
      <td className={cx("num r muted backer-desktop")}>{share}</td>
      <td className={cx("num muted backer-desktop")}>{time}</td>
      <td className={cx("th backer-desktop")}>{row.why ?? <span className={cx("muted")}>{NO_VALUE}</span>}</td>
      <td className={cx("backer-expand")}>
        <DisclosureButton aria-controls={expanded ? id : undefined} aria-expanded={expanded} aria-label={`Details for ${name}`} iconOnly onClick={() => setExpanded((open) => !open)} variant="ghost" />
      </td>
    </tr>
    {expanded ? <tr className={cx("backer-expanded")} id={id}>
      <td colSpan={3}>
        <dl className={cx("kv")}>
          <Row label="Rank">{rank}</Row>
          <Row label="Of raise">{share}</Row>
          <Row label="Last commit">{time}</Row>
          {following ? <Row label="Connection">Following</Row> : null}
          {row.why ? <Row label="Thesis">{row.why}</Row> : null}
        </dl>
      </td>
    </tr> : null}
  </>;
}

function Theses({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  if (detail.theses.length === 0) return <EmptyState icon={<PeopleIcon />} title="No thesis yet" />;
  return (
    <div className={cx("theses")}>
      {detail.theses.map((thesis) => (
        <article className={cx("thesis")} key={thesis.why_id}>
          <div className={cx("th-h")}>
            <PersonAvatar person={thesis.account} size={30} />
            <b>{personName(thesis.account, "@")}</b>
            <span className={cx("th-amt num")}>{thesis.commit_usd === null ? "" : `${dollarsText(servedUsd(thesis.commit_usd, thesis.commit_atoms))} in`}</span>
            <span role="img" aria-label={`${thesis.rockets.toLocaleString("en-US")} ${thesis.rockets === 1 ? "rocket" : "rockets"}`} className={cx("th-r")}>
              <RocketIcon />
              {thesis.rockets.toLocaleString("en-US")}
            </span>
          </div>
          <p>{thesis.text}</p>
        </article>
      ))}
    </div>
  );
}

/** A post's headline in the Activity tab, for lifecycle and milestone items (the design's copy). */
function headline(item: FeedItem, detail: SocialPresaleDetail): ReactNode {
  const name = detail.presale.name;
  const value = item.milestone_value ? Number(item.milestone_value) : 0;
  switch (item.kind) {
    case "presale_opened": return `${name} is open`;
    case "presale_funded": return `${name} is funded`;
    case "presale_migrated": return <>{name} is trading on <DexIdentity venue={detail.presale.venue} /></>;
    case "presale_cancelled": return `${name} was cancelled`;
    case "milestone_participants": return `${value.toLocaleString("en-US")} people are in`;
    // The raise milestone's value is the target in quote atoms (`milestones/generate.ts`); it read as dollars of atoms before R3-40.
    case "milestone_raise": return `${saleShort(detail.presale, detail.presale.target_usd, item.milestone_value)} raised`;
    case "milestone_holders": return `${value.toLocaleString("en-US")} holders`;
    default: return name;
  }
}

/** A post's second line in the Activity tab (the design's post copy), or null. */
function subline(item: FeedItem, detail: SocialPresaleDetail): string | null {
  const sale = detail.presale;
  if (item.kind === "milestone_participants" && item.milestone_value) {
    const hours = Math.round((sale.end_ms - item.occurred_at_ms) / 3_600_000);
    const left = sale.phase === "open" && hours > 0 ? ` with ${hours} ${hours === 1 ? "hour" : "hours"} left` : "";
    return `${sale.name} passed ${Number(item.milestone_value).toLocaleString("en-US")} backers${left}.`;
  }
  if (item.kind === "presale_funded" && sale.fill_bps > 10_000) {
    return `${bpsMultiple(sale.fill_bps)} oversubscribed. Claims open when the pool launches.`;
  }
  if (item.kind === "presale_migrated" && sale.multiple !== null) {
    return `It now trades at ${n(sale.multiple).toFixed(1)}× the presale price. Backers can claim their tokens.`;
  }
  return null;
}

function ActivityRows({ detail, now }: Readonly<{ detail: SocialPresaleDetail; now: number }>) {
  const agoNow = useAgoClock(now);
  const { activity } = detail;
  if (activity.length === 0) return <EmptyState icon={<PeopleIcon />} title="No activity yet" />;
  const sale = detail.presale;
  return (
    <div className={cx("fr-list act-list")}>
      {activity.map((item) => {
        const when = <span className={cx("when")}>{ago(item.occurred_at_ms, agoNow)}</span>;
        if (!item.actor) {
          return (
            <div className={cx("fr-row")} key={item.entry_id}>
              <ArtworkMark coinType={sale.coin_type} symbol={sale.symbol} src={sale.icon_url} fallbackId={sale.presale_id} size={34} />
              <span className={cx("t")}>
                <span className={cx("fr-top")}><b>{headline(item, detail)}</b>{when}</span>
                {subline(item, detail) ? <span className={cx("fr-why")}>{subline(item, detail)}</span> : null}
              </span>
            </div>
          );
        }
        const claim = item.kind === "presale_claim";
        const tokens = atomsValue(item.amounts?.tokens, sale.sale_decimals) ?? 0;
        // Dollars for every sale (`dollarsText`): a SUI commit's at its own time.
        const amount = claim ? `${qty(tokens)} ${sale.symbol}` : item.amounts?.usd ? dollarsText(servedUsd(item.amounts.usd, item.amounts.quote)) : "";
        const name = item.actor.type === "account" ? personName(item.actor, "@") : <span className="mono">{item.actor.short}</span>;
        const inner: ReactNode = (
          <>
            {item.actor.type === "account"
              ? <PersonAvatar person={{ callsign: item.actor.callsign, avatar_url: item.actor.avatar_url }} size={34} />
              : <AvatarBall decorative name={item.actor.address} size="sm" />}
            <span className={cx("t")}>
              <span className={cx("fr-top")}>
                <b>{name}</b>
                <span className={cx("verb")}>{claim ? "claimed" : "blasted"}</span>
                {when}
                <span className={cx("fr-amt num")}>{amount}</span>
              </span>
              {item.why ? <span className={cx("fr-why")}>{item.why.text}</span> : null}
            </span>
          </>
        );
        return item.actor.type === "account" ? (
          <Link className={cx(presaleSlots.followerRow)} href={`/@${item.actor.callsign}`} key={item.entry_id}>{inner}</Link>
        ) : (
          <div className={cx("fr-row")} key={item.entry_id}>{inner}</div>
        );
      })}
    </div>
  );
}

/** Rules: who could join and with how much, what came back over and under the target, and how long the money was locked. The buy form says each in the same words. */
function RulesCard({ detail, now }: Readonly<{ detail: SocialPresaleDetail; now: number }>) {
  const sale = detail.presale;
  return (
    <section aria-labelledby={`rules-${sale.presale_id.slice(-6)}`} className={SALE_CARD}>
      <div className={cx("sec-title")}><h2 id={`rules-${sale.presale_id.slice(-6)}`}>Rules</h2></div>
      <dl className={cx("kv")}>
        <WhoCanJoinRows detail={detail} now={now} />
        <PerWalletRow detail={detail} now={now} />
        <FundingRuleRows detail={detail} />
        <Row icon={<RefundIcon />} label="If target missed">Full refund</Row>
        <Row icon={<LockIcon />} label="Locked">Until launch</Row>
        <Row icon={<CoinsIcon />} label="Commit fee">None</Row>
      </dl>
    </section>
  );
}

/** Terms: the launch market cap in the raise coin (owner ruling, 2026-12-17: never lead with tiny per-token prices) and the pool's trading fee. */
export function SaleTermsCard({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const { presale: sale, terms } = detail;
  // The indexed FDV at the opening price when there is one, else the opening price times the supply.
  const launch = terms?.launch_fdv_quote ? `${shortQty(Number(terms.launch_fdv_quote))}\u00a0${sale.quote_symbol}` : saleMcap(detail, terms?.launch_price_quote ?? null);
  // The migration pool's swap fee; an Aftermath sale, or a tier not indexed yet, has none and the row is omitted.
  const fee = terms?.trading_fee_ppm ?? null;
  return (
    <section aria-labelledby={`terms-${sale.presale_id.slice(-6)}`} className={SALE_CARD}>
      <div className={cx("sec-title")}><h2 id={`terms-${sale.presale_id.slice(-6)}`}>Terms</h2></div>
      <dl className={cx("kv")}>
        {launch ? <Row icon={<RocketIcon />} label="Launch MCap">{launch}</Row> : null}
        {fee === null ? null : <Row icon={<SwapIcon />} label="Trading fee">{ppmPct(fee)}</Row>}
      </dl>
    </section>
  );
}

/** A per-token price in the raise coin times the total supply, compact in that coin ("556K USDC"); null without either. */
function saleMcap(detail: SocialPresaleDetail, priceQuote: string | null): string | null {
  const supply = atomsValue(detail.terms?.supply.total ?? null, detail.presale.sale_decimals);
  const price = priceQuote === null ? NaN : Number(priceQuote);
  return supply === null || !(price > 0) ? null : `${shortQty(price * supply)}\u00a0${detail.presale.quote_symbol}`;
}

/** The Coin board's range switch: the price windows the read serves, named as the board names them. */
const COIN_WINDOWS = [["1h", "1H"], ["24h", "1D"], ["7d", "1W"], ["30d", "1M"], ["launch", "All"]] as const;

/** The team's schedule once trading, drawn as its vesting page draws it; in words, with its dates, when no schedule can be read. */
function TradingVesting({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const vesting = detail.team_vesting ?? detail.vesting;
  if (!vesting) return null;
  return <section className={cx("card sale-card trading-vesting")}>
    <div className={cx("sec-title")}><h2>{detail.team_vesting ? "Team vesting" : "Vesting window"}</h2></div>
    <TeamVesting detail={detail} fallback={<>
      <p className={cx("plain")}>{detail.team_vesting ? vestPlain(vesting.end_ms - vesting.start_ms, vesting.cliff_end_ms - vesting.start_ms) : "Recipients may have different vesting schedules."}</p>
      <dl className={cx("kv")}><Row label={detail.team_vesting ? "First unlock" : "Earliest unlock"}><DateStamp at={vesting.cliff_end_ms} label="first unlock time" /></Row><Row label={detail.team_vesting ? "Fully vested" : "Latest vesting end"}><DateStamp at={vesting.end_ms} label="vesting end time" /></Row></dl>
    </>} />
  </section>;
}

type TradingProps = Readonly<{
  detail: SocialPresaleDetail;
  viewerEntry: SocialPresaleViewerEntry | null;
  claims?: ReactNode;
  position?: ReactNode;
  nowMs: number;
}>;

/** The Presale tab of a graduated coin: what the sale did, how the coin has done since, and where the raise went. */
function PresaleRecord({ detail }: Pick<TradingProps, "detail">) {
  const sale = detail.presale;
  const launch = nextFigure(sale);
  return <section className={coinStyles.card} aria-label="Presale">
    <dl className={coinStyles.facts}>
      <Fact label="Raised">{saleShort(sale, sale.raised_usd, sale.raised_atoms)}</Fact>
      {!detail.raise.points.length && <Fact label="Target">{saleShort(sale, sale.target_usd, sale.target_atoms)}</Fact>}
      {sale.fill_bps > 10_000 && <Fact label="Over target">{bpsShare(sale.fill_bps - 10_000)}</Fact>}
      <Fact label="Backers">{sale.participants.toLocaleString("en-US")}</Fact>
      {launch.at != null && <Fact label={launch.label}><DateStamp at={launch.at} label="Launch time" /></Fact>}
    </dl>
    <SinceLaunch detail={detail} />
    {detail.terms && <section aria-label="Where the money goes" className={coinStyles.launchHistory}>
      <h3 className={coinStyles.splitTitle}>Where the money goes</h3>
      <RaiseSplit sale={sale} terms={detail.terms} />
    </section>}
    {detail.raise.points.length > 0 && <section aria-label="Raise" className={coinStyles.launchHistory}>
      <h3 className={coinStyles.splitTitle}>Raise</h3>
      <RaiseChart detail={detail} />
    </section>}
  </section>;
}

/** The raise target's split as the same ring a coin's supply uses. */
function RaiseSplit({ sale, terms }: Readonly<{ sale: SocialPresaleDetail["presale"]; terms: SaleTerms }>) {
  return <>
    <p className={coinStyles.coinAge}><span>Split of the target</span><span>{saleShort(sale, sale.target_usd, sale.target_atoms)}</span></p>
    <div className={coinStyles.breakdown}><AllocationDonut label="Where the money goes" portions={raisePortions(sale, terms)} /></div>
  </>;
}

/**
 * The Supply tab of a graduated coin, built as a curve coin's is (Jose, 2026-12-17: "one way of doing
 * things"): when it launched, the supply, the split as a ring, then About.
 */
function SaleSupply({ sale, terms, about }: Readonly<{ sale: SocialPresaleDetail["presale"]; terms: SaleTerms; about: ReactNode }>) {
  const launch = nextFigure(sale);
  const now = useChartClock(60_000, true);
  const exact = /^(0|[1-9][0-9]*)$/.test(terms.supply.total) ? `${atomsGrouped(BigInt(terms.supply.total), sale.sale_decimals)} ${sale.symbol.replace(/^\$/, "")}` : NO_VALUE;
  return <section className={coinStyles.card}>
    <h2>Tokenomics</h2>
    {launch.at != null && <CoinAge at={launch.at} now={now} />}
    <dl className={coinStyles.facts}>
      <Fact label="Total supply">
        <CopyValue value={supplyCaption(exact, terms.burnable)} label="token amount">
          <span className={coinStyles.supplyAmount}>{supplyText(sale, terms.supply.total)}</span>
        </CopyValue>
      </Fact>
      <Fact label="Sold in the presale">{supplyText(sale, terms.supply.participants.amount)}</Fact>
    </dl>
    <p className={coinStyles.splitTitle}>Initial allocation</p>
    <div className={coinStyles.breakdown}><AllocationDonut label="Initial allocation" portions={supplyPortions(sale, terms)} /></div>
    {about}
  </section>;
}

/** `lazy`: the panel reads data of its own, so it mounts only while its tab is open. */
type DetailTab = Readonly<{ value: string; label: string; panel: ReactNode; coin?: boolean; lazy?: boolean }>;

/** Supply leads, as it does on every graduated coin; the presale's own record follows it. */
function saleDetailTabs(props: TradingProps, about: ReactNode): DetailTab[] {
  const { detail, claims, nowMs, viewerEntry } = props;
  const { presale: sale, terms } = detail;
  const buyers = terms?.buyer_vesting || detail.buyer_vesting ? <BuyerVestingCard detail={detail} /> : null;
  const vesting = detail.team_vesting ?? detail.vesting;
  const tabs: (DetailTab | null | undefined | false)[] = [
    terms && { value: "supply", label: "Supply", coin: true, panel: <SaleSupply sale={sale} terms={terms} about={about} /> },
    { value: "history", label: "Presale", coin: true, panel: <PresaleRecord {...props} /> },
    viewerEntry?.mine && claims ? { value: "allocation", label: `Your ${sale.symbol.replace(/^\$/, "")}`, panel: claims } : null,
    vesting && { value: "team", label: detail.team_vesting ? "Team vesting" : "Vesting", lazy: !!detail.team_vesting, panel: <TradingVesting detail={detail} /> },
    { value: "terms", label: "Terms", panel: <>
      <SaleTermsCard detail={detail} />
      <RulesCard detail={detail} now={nowMs} />
      {buyers}
    </> },
  ];
  return tabs.filter((tab): tab is DetailTab => Boolean(tab));
}

/** About, built as a curve coin's: a heading over one hairline, then the creator's words. */
function SaleAbout({ name, tagline }: Readonly<{ name: string; tagline: string | undefined }>) {
  if (!tagline) return null;
  return <section className={coinStyles.projectDescription}>
    <h3 className={coinStyles.splitTitle}>About {name}</h3>
    <p>{tagline}</p>
  </section>;
}

function PresaleDetails(props: TradingProps & { metadata: SocialSaleMetadata | null }) {
  const { detail, metadata, position } = props;
  const { presale: sale, terms } = detail;
  const cover = metadata?.cover;
  const [selected, select] = useState<string | null>(null);
  const historyLink = useActivityLink("coin-details");
  // About sits at the foot of Supply, as on a curve coin; without a Supply tab it stays under the tabs.
  const about = <SaleAbout name={sale.name} tagline={metadata?.tagline?.trim()} />;
  const tabs = saleDetailTabs(props, about);
  const fallback = tabs[0]!.value;
  // An activity link lands on the sale's record; otherwise Supply leads.
  const preferred = selected ?? (historyLink ? "history" : fallback);
  const active = tabs.some(tab => tab.value === preferred) ? preferred : fallback;
  return <section className={coinStyles.card} data-coin-surface="" aria-label="Coin details">
    {cover && /^(https:|data:image\/)/.test(cover.url) ? <CoinCover cover={cover} /> : null}
    {position}
    <CoinDetailTabs scrollable value={active} onChange={select} tabs={tabs.map(({ coin, lazy, ...tab }) => {
      const panel = lazy && tab.value !== active ? null : tab.panel;
      return { ...tab, panel: coin ? panel : <div className={cx("presale-panel sale-card")}>{panel}</div> };
    })} />
    {!terms && about}
  </section>;
}

type Sale = SocialPresaleDetail["presale"];

/**
 * A graduated presale's Trades tab: the pool's whole trade history, paged with Show more, through the
 * same list a graduated curve coin and a listed coin use. The sale's own 24-hour feed (`SaleTrades`)
 * stays for a venue the indexer cannot key, and keeps feeding the chart's last trade and markers.
 *
 * The market read shares the chart's cache entry, so opening Trades adds only the pool's trade pages.
 */
function SalePoolTrades({ sale }: Readonly<{ sale: Sale }>) {
  const read = useQuery({
    queryKey: [...queryKeys.home.all, "market", sale.sale_token],
    queryFn: ({ signal }) => fetchCoinMarket(sale.sale_token, signal),
    staleTime: PUBLIC_STALE_MS,
  }, useAppQueryClient());
  const market = read.data?.coin_type === sale.sale_token ? read.data : null;
  const poolKey = chartedPoolKey(market?.pool);
  if (read.isPending) return <TradeListSkeleton />;
  if (!market || !poolKey) return <SaleTrades sale={sale} />;
  return <PoolTrades key={poolKey} sale={sale} market={market} poolKey={poolKey} />;
}

function PoolTrades({ sale, market, poolKey }: Readonly<{ sale: Sale; market: HomeCoinMarket; poolKey: VenuePoolKey }>) {
  const liveScreen = useLiveScreen();
  const poolKeys = useMemo(() => [poolKey], [poolKey]);
  const quote = useMemo(() => ({ coinType: market.quote.type, symbol: market.quote.symbol, decimals: market.quote.decimals }),
    [market.quote.type, market.quote.symbol, market.quote.decimals]);
  const tape = useSharedCoinTape(sale.sale_token, poolKey, liveScreen);
  const trades = useIndexedPoolTradeView(poolKeys, poolKey, tape);
  const solid = useIndexedPoolSolid(sale.sale_token, poolKeys, quote, liveScreen && !tape.live);
  const cue = latestCoinTapeCue(tape, indexedHistoryCue(trades.historyHead, quote), solid);
  const units = {
    coinType: sale.sale_token, symbol: sale.symbol.replace(/^\$/, ""), iconUrl: sale.icon_url, memeDecimals: market.decimals,
    quoteType: quote.coinType, quoteSymbol: quote.symbol, quoteDecimals: quote.decimals,
  };
  return <IndexedPoolTrades trades={trades} units={units} cue={cue} />;
}

/**
 * The Checks card's source on a graduated sale: the reads the sale's market already makes (Home's
 * row with its trader stats, the pool market, the pool's frame), so the card's figures add no
 * request. Its New-to-Blast row reads only while in view; the linked-wallets read starts once for the
 * verdict beside Buy and polls while its row is in view.
 */
function useSaleCheckSource(sale: Sale): { source: CheckSource | null; loading: boolean } {
  const { coin, market, live, stats, query, statsRetry } = useSaleMarketReads(sale);
  return { source: coin ? { coin, streamed: stats, latest: live.stats, liquidityUsd: market?.liquidity_usd ?? coin.pool_liquidity?.usd ?? null, statsRetry } : null, loading: query.isLoading && !query.isFetched };
}

function SaleChecks({ sale, ticker, creator }: Readonly<{ sale: Sale; ticker: string; creator: string | null }>) {
  const { source } = useSaleCheckSource(sale);
  const { rowRef, read, open, onOpenChange } = useCheckLinks(sale.sale_token, null, creator);
  if (!source) return null;
  return <ChecksPanel stats={checkStatsOf(source)} coinType={sale.sale_token}
    linked={{ read, rowRef, open, onOpenChange, units: { symbol: ticker, decimals: sale.sale_decimals ?? null } }} />;
}

function SaleCheckVerdict({ sale, ticker, creator }: Readonly<{ sale: Sale; ticker: string; creator: string | null }>) {
  const { source, loading } = useSaleCheckSource(sale);
  const { verdict, ...linked } = useCheckVerdict(source, loading, sale.sale_token, null, creator);
  return <CheckVerdict verdict={verdict} linked={{ ...linked, units: { symbol: ticker, decimals: sale.sale_decimals ?? null } }} />;
}

function TradingSale(props: TradingProps) {
  const { detail, claims, viewerEntry } = props;
  const sale = detail.presale;
  const details = useSaleDetails(sale);
  const nowMs = useAgoClock(props.nowMs);
  const phone = usePhoneLayout();
  const narrow = useNarrowCoin();
  const supported = tradesInApp(sale.venue);
  const ordersExpected = useOrdersExpected();
  // What is still owed leads: beside the chart under the ticket, or under the chart without that column. Settled, it is the "Your" tab.
  const due = hasSaleDue(sale, viewerEntry?.mine ?? null) ? claims : null;
  const besideChart = supported && !narrow;
  const ticker = sale.symbol.replace(/^\$/, "");
  const activity = usePoolActivity(sale.sale_token, ticker, sale.presale_id);
  const link = useSaleLink(sale, details.metadata);
  return <CoinLink value={link}><div className={coinStyles.page} data-coin-page="" data-graduated-presale="" data-timed-page="coin" data-sale-content="">
    <PageBack header />
    <CoinPositionProvider ordersExpected={ordersExpected}>
    <div className={coinStyles.layout} data-graduated="" data-no-trade={!supported || undefined}>
      <div className={coinStyles.market}>
        <SaleTradeFeed key={sale.presale_id} sale={sale}>
          <SaleMarket sale={sale} terms={detail.terms} nowMs={nowMs} windows={COIN_WINDOWS}
            header={{ identity: <SaleIdentity sale={sale} />, claim: besideChart || !due ? null : <div className={cx("sale-due")}>{due}</div>, metadata: <><span className={coinStyles.stage}>Graduated</span><SaleCoinMetadata detail={detail} details={details} /></>,
              recentCoins: <RecentCoins coinType={sale.sale_token} quoteType={sale.quote_type} presaleId={sale.presale_id} symbol={sale.symbol} iconUrl={sale.icon_url} /> }}
            activity={() => <>
              {/* A phone has no side panel: the Checks sit above the activity tabs, as on a bonding coin. */}
              {phone && supported && <SaleChecks sale={sale} ticker={ticker} creator={detail.creator?.wallet ?? null} />}
              <CoinTradingActivity {...activity} trades={<SalePoolTrades sale={sale} />}
                holderMap={{ coinType: sale.sale_token, expected: null, units: { symbol: ticker, decimals: sale.sale_decimals ?? null }, dev: detail.creator?.wallet ?? null }}
                posts={<SaleTheses presaleId={sale.presale_id} coinType={sale.sale_token} symbol={ticker} nowMs={nowMs} />} />
            </>} />
        </SaleTradeFeed>
        {!supported && <SaleTradePanel sale={sale} />}
      </div>
      {supported && <CoinTradePlacement claim={besideChart ? due : null} resumeWallet sheet={TradeSheet} verdict={<SaleCheckVerdict sale={sale} ticker={ticker} creator={detail.creator?.wallet ?? null} />}
        checks={<><SaleChecks sale={sale} ticker={ticker} creator={detail.creator?.wallet ?? null} /><SaleRewards coinType={sale.sale_token} source={detail} /></>}
        execution={<SaleTradePanel sale={sale} />} symbol={ticker} />}
      <div className={coinStyles.details} id="coin-details" tabIndex={-1}>
        {phone && supported && <SaleRewards coinType={sale.sale_token} source={detail} />}
        <PresaleDetails {...props} claims={due ? null : claims} metadata={details.metadata} />
        <LiveCoinPromotions coin={promotedSale(sale)} />
      </div>
    </div>
    </CoinPositionProvider>
  </div></CoinLink>;
}

/** An activity link lands on the sale's record, wherever the page keeps it. */
function useActivityLink(id: string): boolean {
  const linked = useSearchParams()?.get("tab") === "activity";
  useEffect(() => {
    if (linked) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [linked, id]);
  return linked;
}

const BUYERS_ID = "saleTabs";

/** Who bought and with how much, why, and what happened in the sale. */
function SaleBuyers({ detail, entry, now, linked }: Readonly<{ detail: SocialPresaleDetail; entry: SocialPresaleViewerEntry | null; now: number; linked: boolean }>) {
  const [tab, setTab] = useState<TabKey>(linked ? "activity" : "backers");
  const [filters, setFilters] = useState({ following: false, big: false });
  const body = useRef<HTMLDivElement>(null);
  useFeedbackReveal(tab, body);
  return <div className={cx("sale-buyers")} id={BUYERS_ID}>
    <SegTabs aria-label="Sale details" fit items={SALE_TABS} onValueChange={setTab} value={tab} />
    <div aria-labelledby={`saleTab-${tab}`} className={cx("tabBody")} id="tabBody" ref={body} role="tabpanel">
      {tab === "thesis" ? <Theses detail={detail} /> : null}
      {tab === "activity" ? <ActivityRows detail={detail} now={now} /> : null}
      {tab === "backers" ? <BackersTable detail={detail} entry={entry} followingOnly={filters.following} now={now} overOneK={filters.big}
        onFilter={(key) => setFilters((current) => ({ ...current, [key]: !current[key] }))} /> : null}
    </div>
  </div>;
}

/** The purchase that just came in. */
function CommitmentCue({ sale }: Readonly<{ sale: Sale }>) {
  const commitments = useCommitmentCues([sale]);
  return <SolidActivity cue={commitments.get(sale.presale_id) ?? null} />;
}

/** A control reached by keyboard never hides behind the phone's button. A press must not scroll: it would end on something else and open nothing. */
function keepAboveBar(event: FocusEvent<HTMLElement>) {
  if (!event.target.matches(":focus-visible")) return;
  const bar = event.currentTarget.querySelector<HTMLElement>(".m-commitbar");
  if (!bar || bar.contains(event.target)) return;
  const boundary = bar.getBoundingClientRect();
  const focused = event.target.getBoundingClientRect();
  if (boundary.height > 0 && focused.bottom > boundary.top && focused.top < boundary.bottom) event.target.scrollIntoView({ block: "center", behavior: "instant" });
}

/**
 * A presale until it launches (Jose, 2026-12-25: "The line", "super minimalist and clean"): the head, a first screen that
 * answers whether I can buy, at what market cap, where trading starts and how full it is, then quiet rows for the rest.
 */
function RaisingSale({ detail, entry, now, commit, ended, position, timingPending }: Readonly<{
  detail: SocialPresaleDetail;
  entry: SocialPresaleViewerEntry | null;
  now: number;
  timingPending: boolean;
}> & Pick<Parameters<typeof SaleView>[0], "commit" | "ended" | "position">) {
  const sale = detail.presale;
  const details = useSaleDetails(sale);
  const read = useSaleScreen(detail, now, entry);
  const linked = useActivityLink(BUYERS_ID);
  const { open } = fundingState(detail, now);
  const over = sale.phase !== "pending" && !open;
  return (
    <div className={cx("sale-page")} data-sale-page="" data-timed-page="coin" data-shell-aside="wide" onFocusCapture={keepAboveBar}>
      <PageBack header />
      {/* The recent coins stand above both columns; the buy box starts beside the name. */}
      <div className={cx("sale-top")}>
        <RecentCoins raising coinType={sale.sale_token} quoteType={sale.quote_type} presaleId={sale.presale_id} symbol={sale.symbol} iconUrl={sale.icon_url} />
      </div>
      <div className={cx("sale-main")}>
        <SaleHead detail={detail} details={details} />
        <div className={cx("sale-body")} data-sale-content="" data-timing-as-of={detail.as_of?.timestamp_ms ?? undefined} data-timing-state={timingPending ? "pending" : "settled"}>
          {position}
          <SaleFirstScreen coin={sale.presale_id} cue={open ? <CommitmentCue sale={sale} /> : null} now={now} screen={read.screen} />
          {over && ended ? <div className={cx("trading-mobile-claims sale-position")}>{ended(now)}</div> : null}
          <SaleRows buyers={<SaleBuyers detail={detail} entry={entry} linked={linked} now={now} />} buyersOpen={linked} detail={detail} details={details} entry={entry} now={now} />
          {commit ? <SaleButton holds={open && !timingPending} now={now} onOpen={() => commit.open(sale.presale_id)} read={read} sale={sale} /> : null}
        </div>
      </div>
    </div>
  );
}

/** Everything the sale page shows in its main column: a presale until it launches, then the coin's own page. */
export function SaleView({
  detail,
  viewerEntry,
  nowMs,
  commit,
  tradingClaims,
  ended,
  position,
  timingPending = false,
}: Readonly<{
  timingPending?: boolean;
  tradingClaims?: ReactNode;
  /** The viewer's box once a sale has ended, for widths without the right column. It starts at the page's own time, or it would open as the buy form. */
  ended?: (now: number) => ReactNode;
  /** The viewer's position read state; it sits in the body so the page keeps the shell's two rows (head, then body beside the column). */
  position?: ReactNode;
  detail: SocialPresaleDetail;
  viewerEntry: SocialPresaleViewerEntry | null;
  nowMs: number;
  commit?: SaleCommit;
}>) {
  // The page's time moves only when an open sale turns: anyone may buy, its limits lift, it ends. The countdowns and
  // "ago" labels read their own clocks. Opening waits for the server's read.
  const now = useBoundaryClock((clockMs) => nextSaleTurn(detail, clockMs), nowMs);
  const trading = detail.presale.phase === "trading";
  useTabBarAutoHide(!trading);
  if (trading) return <CoinOpenedAtProvider key={detail.presale.presale_id}><TradingSale detail={detail} claims={tradingClaims} position={position}
    nowMs={now} viewerEntry={viewerEntry} /></CoinOpenedAtProvider>;
  return <RaisingSale commit={commit} detail={detail} ended={ended} entry={viewerEntry} now={now} position={position} timingPending={timingPending} />;
}
