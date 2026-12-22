"use client";

import { RecentCoins } from "#web/components/social/recent-coins/RecentCoins.tsx";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PeopleIcon } from "#web/components/blast-ui/Icons.tsx";
import { coinPromotionSlot } from "#web/components/social/coin-promotion-slot.tsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { SolidActivity } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { isTestQuoteType } from "#web/lib/test-launches.ts";
import { useCommitmentCues } from "./use-commitment-cues.ts";

import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { fundingCap } from "./catalog-model";

import { CheckIcon, COIN_VERIFIED_LABEL, DotsIcon, PencilIcon } from "#web/components/blast-ui/Icons.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import { HOME_PATH } from "#web/components/blast-ui/nav.ts";
import { Button, ButtonLink, DisclosureButton, DisclosureSummary, IconButton, IconButtonLink } from "#web/components/blast-ui/Button.tsx";
import { CoinTypeTag } from "#web/components/blast-ui/CoinTypeTag.tsx";
import { coinNameSlot } from "#web/components/social/coin-names/CoinNameEntry.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { TradeSheet } from "#web/components/launchpad/trade/TradeSheet.tsx";
import { CoinTradePlacement, useNarrowCoin } from "#web/components/blast-ui/blocks/coin/CoinTerminal.tsx";
import { ChecksPanel, CoinCover, CoinIdentityHeader, CoinTradingActivity, Fact } from "#web/components/social/bonding/CoinPageParts.tsx";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { AllocationDonut, type AllocationPortion } from "#web/components/blast-ui/blocks/coin/AllocationDonut.tsx";
import { CoinAge } from "#web/components/blast-ui/blocks/coin/CoinAge.tsx";
import { BlastMenu, BlastMenuItem, BlastMenuLinkItem, BlastMenuTrigger } from "#web/components/blast-ui/BlastMenu.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useTabBarAutoHide } from "#web/components/blast-ui/use-tabbar-autohide.ts";
import { useChartClock } from "#web/components/launchpad/chart/use-chart-clock.ts";
import { useBoundaryClock } from "#web/components/social/use-boundary-clock.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useFeedbackReveal } from "#web/components/blast-ui/feedback-motion.ts";

import { vestingDurationText } from "@blast/core/web/contracts/vesting.ts";

import clsx from "clsx";
import { useSearchParams } from "next/navigation";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { presaleDetailQuery } from "#web/components/social/queries.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useLiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { SaleAccessCard } from "./SaleAccess";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { useEffect, useId, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { short } from "@blast/core/lib/format.ts";
import { NO_VALUE, NOT_OPEN_YET, ago, atomsGrouped, atomsValue, bpsShare, dollarsText, opensAt, personName, ppmPct, qm, qty, quoteOf, raisedAmount, readsInCoin, servedUsd, shortAddress, shortQty, usdc } from "@blast/core/web/format.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { bpsMultiple } from "@blast/core/lib/bps.ts";
import { IconButton as KitIconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { CoinPageWallet } from "#web/components/blast-ui/CoinPageWallet.tsx";
import { CoinDetailTabs } from "#web/components/blast-ui/blocks/coin/CoinDetailTabs.tsx";
import { CoinFollow, CoinProjectLinks } from "#web/components/blast-ui/blocks/coin/CoinMetadataRow.tsx";
import coinStyles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";
import { usePoolActivity } from "#web/components/social/bonding/PoolActivity.tsx";
import { SaleRewards } from "./SaleRewards.tsx";
import { SaleTradePanel } from "./SaleTradePanel";
import { CoinPositionProvider } from "#web/components/blast-ui/blocks/coin/CoinPosition.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { coinCount, wholeCount } from "#web/components/blast-ui/tween-num.ts";
import { CoinTweenNum, TweenNum } from "#web/components/blast-ui/use-tween-num.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { discussionQuery } from "#web/components/social/coin-home/home-client.ts";
import { splitShades } from "#web/components/social/create/create-colors.ts";
import { useSignInGate, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useHeldBlast, type HeldBlastTarget } from "#web/components/social/commit/use-held-blast.ts";
import { useViewerFollow, useViewerStateStore } from "#web/components/social/ViewerState.tsx";
import { presalePreviewUrl, presaleXIntent } from "#web/modules/presale/share/metadata.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { tradesInApp } from "@blast/core/web/contracts/trades.ts";
import type { PresaleMomentumWindow, SocialPresaleBacker, SocialPresaleDetail, SocialPresaleRecipient, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";

import { ProgressBar } from "#web/components/blast-ui/ProgressBar.tsx";
import { PersonAvatar } from "#web/components/social/PersonAvatar.tsx";
import { ArtworkMark } from "#web/components/blast-ui/ArtworkMark.tsx";
import { RelTag, TimeLeft, WalletAvatar } from "./bits";

import { dyn } from "#web/components/blast-ui/csp-style.ts";
import { cx, presaleSlots } from "./cx";
import { BuyerVestingCard } from "./BuyerVestingCard";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { hasSaleDue } from "./sale-claim-eligibility.ts";
import { heldTargetOfSale } from "./held-target";
import { BellIcon, RocketIcon, ShieldIcon, StarIcon } from "./PresaleIcons";
import { PHASE_LABEL, barStage, fundingState, isOversubscribed, teamUnlockState, tinySaleFunding, n, nextFigure, perWalletText, saleExact, saleMoney, saleShare, saleShort, vestPlain } from "@blast/core/modules/presale/presentation.ts";
import { saleChartMarks } from "./raise-geometry";
import { RaiseChart, type ChartMark, type ChartOverlays } from "./RaiseChart";
import { SaleMarket, useSaleMarketReads } from "./SaleMarket";
import { CoinOpenedAtProvider } from "./coin-opened-at.tsx";
import { checkStatsOf, type CheckSource } from "#web/components/social/bonding/coin-checks.ts";
import { useCheckLinks, useCheckVerdict } from "#web/components/social/bonding/use-coin-checks.ts";
import { CheckVerdict } from "#web/components/blast-ui/blocks/coin/CheckVerdict.tsx";
import { SaleTradeFeed, SaleTrades } from "./SaleTrades";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { HomeCoinMarket } from "@blast/core/web/contracts/coin-market.ts";
import { TradeListSkeleton } from "#web/components/launchpad/activity/CompactTradeList.tsx";
import type { VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import { fetchCoinMarket } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { IndexedPoolTrades, useIndexedPoolTradeView } from "#web/components/social/coins/IndexedPoolTrades.tsx";
import { indexedHistoryCue, useIndexedPoolSolid } from "#web/components/social/coins/use-indexed-pool-solid.ts";
import { latestCoinTapeCue, useSharedCoinTape } from "#web/components/social/coins/use-shared-coin-tape.ts";
import type { SocialSaleMetadata } from "@blast/core/web/contracts/sales.ts";
import { PresaleCover } from "./PresaleCover";
import { CoverButton, EditDetailsSheet, SaleLinks, useSaleDetails } from "./SaleDetails";
import { shareSale } from "./share-sale.ts";

/** The live page's cards share Home's surface; inside a graduated coin's tabs the same cards draw flat. */
const SALE_CARD = clsx(cx("card sale-card"), fade.surface);

/** "See all" in the right column asks the page to show the Backers tab with "Following only" on. */
export const SHOW_FOLLOWING_EVENT = "blast:presale-show-following";

/** The watchlist hook (a later section): the star shows only when a page passes it. */
export type SaleWatch = Readonly<{ on: boolean; pending?: boolean; waiting?: boolean; retry?: boolean; toggle: () => void }>;

/** The commit hook: the commit dialog (§4/§11) registers it once the presale contract is live. */
export type SaleCommit = Readonly<{ open: (presaleId: string) => void }>;

export function SaleBackBar({ listed }: Readonly<{ listed: boolean }>) {
  if (listed) return <PageBack header />;
  return <div className={cx("backbar")} data-page-head="">
    <PageBack parent={{ href: HOME_PATH, label: "Home" }} />
  </div>;
}

function FollowSale({ detail, compact, coinPage }: Readonly<{ detail: SocialPresaleDetail; compact: boolean; coinPage?: boolean }>) {
  const gate = useSignInGate();
  const store = useViewerStateStore();
  const sale = detail.presale;
  const target = { kind: "presale", presale_id: sale.presale_id } as const;
  const on = useViewerFollow(target) === true;
  const toast = useToast();
  async function toggle() {
    if (!store) return;
    // Shown at once; a refusal puts the button back.
    await store.setFollowing(target, !on)
      .then((result) => {
        if (result.status !== "ok") toast("That didn't save", { sub: "Nothing changed. Try again in a moment." });
      })
      .catch(() => toast("That didn't save", { sub: "Nothing changed. Try again in a moment." }));
  }
  if (coinPage) return gate.signedIn
    ? <CoinFollow following={on} onToggle={toggle} />
    : <KitButtonLink className={toolbar.filter} data-feel-follow="" href={gate.signInHref} onClick={gate.openSignIn} prefetch={false}>Follow</KitButtonLink>;
  const className = cx("follow", on && "on");
  const content = (
    <>
      <span className={cx("follow-label")}>
        <span className={cx("l-off")}>Follow</span>
        <span className={cx("l-on")}>Following</span>
        <span className={cx("l-hover")}>Unfollow</span>
      </span>
    </>
  );
  if (!gate.signedIn) {
    return (
      <ButtonLink data-feel-follow={compact ? "" : undefined} aria-label="Follow" className={className} href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} variant="secondary">
        {content}
      </ButtonLink>
    );
  }
  return (
    <Button
      aria-label="Follow"
      aria-pressed={on}
      data-feel-follow={compact ? "" : undefined}
      className={className}
      onClick={toggle}
      title={on ? "Unfollow" : "Follow"}
      variant="secondary"
    >
      {content}
    </Button>
  );
}

/**
 * The trust pills read the operator's flags. The pink Known deployer badge
 * sits beside the sale name.
 */
export function TrustBadges({ sale }: Readonly<{ sale: Pick<SocialPresaleDetail["presale"], "verified_team" | "audited"> }>) {
  return (
    <>
      {sale.verified_team ? null : <span className={cx("sale-pill warn")}><ShieldIcon />Project team unconfirmed</span>}
      {sale.audited ? <span className={cx("sale-pill")}>Audited</span> : null}
    </>
  );
}

/** The coin's name, ticker and Known deployer badge. */
function SaleName({ sale }: Readonly<{ sale: SocialPresaleDetail["presale"] }>) {
  const ticker = `$${sale.symbol.replace(/^\$/, "")}`;
  const distinct = sale.name.trim().replace(/^\$/, "").toLowerCase() !== ticker.slice(1).toLowerCase();
  return (
    <>
      <h1 className={cx("sale-name")}>{distinct ? sale.name : ticker} <span className={cx("sale-ticker")}>{distinct ? ticker : null}</span></h1>
      {sale.verified_team ? <span className="coinVerifiedPill"><CoinVerifiedMark decorative size="lg" />{COIN_VERIFIED_LABEL}</span> : null}
    </>
  );
}

/** `coinHeader`: a sale that trades names its creator as every coin page does. */
function SaleCreator({ creator, coinHeader = false }: Readonly<{ creator: SocialPresaleDetail["creator"]; coinHeader?: boolean }>) {
  if (!creator) return null;
  const { wallet, account } = creator;
  const name = account ? personName(account, "@") : undefined;
  return (
    <span className={coinHeader ? coinStyles.creator : cx("sale-creator")}>
      <CopyAddress inline={coinHeader} fullValueTip={coinHeader} value={wallet} label={coinHeader ? "Dev" : "Created by"} copyLabel={`Copy ${coinHeader ? "dev" : "creator"} wallet address`} name={name} />
      {account ? (
        <IconButtonLink
          aria-label={`View profile for ${name}`}
          href={`/@${account.callsign}`}
          prefetch={false}
          size="xs"
          title="View profile"
        >
          <PersonAvatar person={account} size={18} />
        </IconButtonLink>
      ) : null}
    </span>
  );
}

function SaleIdentityMeta({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  if (!detail.creator && !detail.presale.sale_token) return null;
  return <span className={cx("sale-meta")}>
    <SaleCreator creator={detail.creator} />
    <CoinTypeTag coinType={detail.presale.sale_token} />
    {coinNameSlot(saleNameCoin(detail.presale))}
  </span>;
}

/** A presale's name is keyed by its presale id, the key its page reads, from the first day of the raise. */
function saleNameCoin(sale: SocialPresaleDetail["presale"]) {
  return { key: sale.presale_id, symbol: sale.symbol, coinType: sale.sale_token || undefined, iconUrl: sale.icon_url };
}

/** The "…" menu also holds the watchlist action on a compact phone header. */
function SaleLinksMenu({ sale, metadata, watch, compact = false }: Readonly<{ sale: SocialPresaleDetail["presale"]; metadata: SocialSaleMetadata | null; watch?: SaleWatch; compact?: boolean }>) {
  const toast = useToast();
  // The menu mounts on open, so reading the width here cannot shift the server markup.
  const phone = usePhoneLayout();
  const folded = compact && phone;
  const watchLabel = watch?.pending
    ? saleWatchPendingLabel(watch)
    : saleWatchLabel(watch);
  const url = presalePreviewUrl({ ...sale, metadata });
  async function copy(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast(message);
    } catch {
      toast("Copying isn't allowed here");
    }
  }
  return (
    <span className={cx("sale-links-menu")}>
      <BlastMenu
        className={cx(presaleSlots.discoveryMenu)}
        label="Presale links"
        placement={() => ({ side: "bottom", align: "end", sideOffset: 6, avoid: "flip", originX: "calc(100% - 18px)" })}
        trigger={<BlastMenuTrigger aria-label="Presale links" render={<IconButton aria-label="Presale links" size="touch" variant="secondary"><DotsIcon /></IconButton>} />}
      >
        <BlastMenuItem className={cx(presaleSlots.discoveryOption)} closeOnClick onClick={() => copy(sale.sale_token, "Coin address copied")}>Copy address</BlastMenuItem>
        {folded && watch ? <BlastMenuItem
          aria-busy={watch.pending || undefined}
          className={cx(presaleSlots.discoveryOption)}
          closeOnClick
          disabled={watch.pending || watch.waiting}
          onClick={watch.toggle}
        >{watchLabel}</BlastMenuItem> : null}
        <BlastMenuItem className={cx(presaleSlots.discoveryOption)} closeOnClick onClick={() => void shareSale(url, sale.name, toast)}>Share…</BlastMenuItem>
        <BlastMenuItem className={cx(presaleSlots.discoveryOption)} closeOnClick onClick={() => copy(url, "Link copied")}>Copy link</BlastMenuItem>
        <BlastMenuLinkItem className={cx(presaleSlots.discoveryOption)} href={presaleXIntent({ ...sale, metadata })} rel="noopener noreferrer" target="_blank">Share on X</BlastMenuLinkItem>
      </BlastMenu>
    </span>
  );
}

function saleWatchLabel(watch?: SaleWatch): string {
  if (watch?.retry) return "Retry My coins";
  return watch?.on ? "Unfollow coin" : "Follow coin";
}

function saleWatchPendingLabel(watch: SaleWatch): string {
  return watch.on ? "Following coin" : "Unfollowing coin";
}

function SaleWatchButton({ watch, folds = false }: Readonly<{ watch?: SaleWatch; folds?: boolean }>) {
  if (!watch) return null;
  const label = saleWatchLabel(watch);
  const pendingLabel = saleWatchPendingLabel(watch);
  return <IconButton
    aria-label={watch.pending ? pendingLabel : label}
    aria-pressed={watch.on}
    data-blast-star=""
    className={cx(presaleSlots.watchlist, folds && presaleSlots.notPhone)}
    disabled={watch.waiting}
    loading={watch.pending === true}
    loadingLabel={pendingLabel}
    onClick={watch.toggle}
    size="touch"
    title={label}
    variant="secondary"
  >
    <StarIcon />
  </IconButton>;
}

/**
 * The identity's actions: Watchlist, links and Follow, all quiet beside the one primary (Commit); a creator gets the cover and details editing instead of Follow.
 * A compact phone head keeps Follow and the menu beside the coin name.
 */
function SaleActions({ detail, watch, details, onEdit, compact = false }: Readonly<{ detail: SocialPresaleDetail; watch?: SaleWatch; details: ReturnType<typeof useSaleDetails>; onEdit: () => void; compact?: boolean }>) {
  const sale = detail.presale;
  const { metadata, editable } = details;
  return (
    <span className={cx("sale-actions", compact && "sale-actions-compact")}>
      <SaleWatchButton folds={compact} watch={watch} />
      <SaleLinksMenu compact={compact} metadata={metadata} sale={sale} watch={watch} />
      {editable ? (
        <>
          <CoverButton details={details} sale={sale} />
          <IconButton aria-haspopup="dialog" aria-label="Edit details" onClick={onEdit} size="touch" title="Edit details" variant="secondary"><PencilIcon /></IconButton>
        </>
      ) : null}
      {sale.phase === "pending" || editable ? null : <FollowSale compact={compact} detail={detail} />}
    </span>
  );
}

/**
 * The Sale board's head: a band of the creator's cover (the sale's palette
 * until one loads; About shows it whole) with the coin mark over its
 * lower-left corner, then the name, ticker, stage and trust pills on one
 * line, the meta line and the actions.
 */
function SaleHead({ detail, watch, now }: Readonly<{ detail: SocialPresaleDetail; watch?: SaleWatch; now: number }>) {
  const sale = detail.presale;
  const phase = fundingState(detail, now).phase;
  const details = useSaleDetails(sale);
  const [editing, setEditing] = useState(false);
  const { metadata, editable } = details;
  return (
    <>
      <div className={cx("sale-cover")}>
        <PresaleCover className={cx("sale-cover-art")} cover={metadata?.cover} eager presaleId={sale.presale_id} />
        <ArtworkMark coinType={sale.coin_type} src={sale.icon_url} fallbackId={sale.presale_id} size={84} />
      </div>
      <div className={cx("sale-id")}>
        <div className={cx("sale-id-text")}>
          <div className={cx("sale-name-row")}>
            <SaleName sale={sale} />
            <span className={cx("sale-pills")}>
              <span className={cx("status sale-status")} data-tone={phase}>{PHASE_LABEL[phase]}</span>
              <TrustBadges sale={sale} />
            </span>
          </div>
          <SaleIdentityMeta detail={detail} />
        </div>
        <SaleActions details={details} detail={detail} onEdit={() => setEditing(true)} watch={watch} />
      </div>
      {editable ? <EditDetailsSheet details={details} onClose={() => setEditing(false)} open={editing} sale={sale} /> : null}
    </>
  );
}

function SaleCoinMetadata({ detail, details }: Readonly<{ detail: SocialPresaleDetail; details: ReturnType<typeof useSaleDetails> }>) {
  const sale = detail.presale;
  const { metadata, editable } = details;
  const [editing, setEditing] = useState(false);
  const links = [
    { label: "Website", url: metadata?.site },
    { label: "X", url: metadata?.x_handle && `https://x.com/${metadata.x_handle}` },
    { label: "Telegram", url: metadata?.telegram && `https://t.me/${metadata.telegram}` },
    { label: "Docs", url: metadata?.docs_url },
    { label: "Audit", url: metadata?.audit_url },
  ].flatMap(({ label, url }) => url ? [{ label, url }] : []);
  return <>
    <span className={coinStyles.stage}>Graduated</span>
    <span className={coinStyles.addresses}>
      <SaleCreator coinHeader creator={detail.creator} />
      <span className={coinStyles.coinAddress}><CoinTypeTag inline coinType={sale.sale_token} /></span>
      {coinNameSlot(saleNameCoin(sale))}
    </span>
    <CoinProjectLinks links={links}>
      {coinPromotionSlot({ coinKey: sale.presale_id, quoteType: sale.quote_type, quoteSymbol: sale.quote_symbol })}
      {editable ? <>
        <CoverButton details={details} sale={sale} />
        <KitIconButton aria-haspopup="dialog" aria-label="Edit details" onClick={() => setEditing(true)} size="sm" title="Edit details" hit><PencilIcon /></KitIconButton>
        <EditDetailsSheet details={details} onClose={() => setEditing(false)} open={editing} sale={sale} />
      </> : <FollowSale compact coinPage detail={detail} />}
    </CoinProjectLinks>
  </>;
}

/** The raise's clock as one pair: the date it opens, closes or closed, and how long is left. */
function raiseTime(sale: SocialPresaleDetail["presale"], open: boolean, now: number): Readonly<{ key: string; label: ReactNode; value: ReactNode }> | null {
  if (sale.phase === "pending") {
    const opens = opensAt(sale.start_ms);
    return opens === null
      ? { key: "Opens", label: "No date set", value: NOT_OPEN_YET }
      : { key: "Opens", label: <>Opens <DateStamp at={opens} label="presale opening time" /></>, value: <>In <TimeLeft now={now} to={opens} /></> };
  }
  if (open) return { key: "Closes", label: <>Closes <DateStamp at={sale.end_ms} label="presale closing time" /></>, value: <><TimeLeft now={now} to={sale.end_ms} /> left</> };
  const next = nextFigure(sale.phase === "open" ? { ...sale, phase: "closed" } : sale);
  return next.at === null ? null : { key: next.label, label: next.label, value: <DateStamp at={next.at} label={`presale ${next.label === "Closed" ? "closing" : "end"} time`} /> };
}

function RaiseTime({ detail, now }: Readonly<{ detail: SocialPresaleDetail; now: number }>) {
  const time = raiseTime(detail.presale, fundingState(detail, now).open, now);
  return time && <span className={cx("sale-raise-time")} data-raise-fact={time.key}><span>{time.label}</span><b className="num">{time.value}</b></span>;
}

/** What the raise's figure leaves out: who is in, where it trades next and the supply. Each is left out when the sale has no such fact. */
function RaiseFacts({ sale, terms }: Readonly<{ sale: SocialPresaleDetail["presale"]; terms: SocialPresaleDetail["terms"] }>) {
  // The gate's `[data-ppl]`: the backers count to the new figure after a commit (`paintRaise`).
  const backers = <TweenNum format={wholeCount} value={sale.participants} />;
  const venue = <DexIdentity venue={sale.venue} />;
  const facts: (readonly [string, ReactNode])[] = [sale.phase === "pending" ? ["Interested", sale.interested.toLocaleString("en-US")] : ["Backers", backers]];
  if (sale.phase !== "cancelled") facts.push(["Launches on", venue]);
  const supply = atomsValue(terms?.supply.total, sale.sale_decimals);
  const burnable = terms?.burnable ?? null;
  if (supply !== null) facts.push(["Total supply", burnable === null ? qty(supply) : `${qty(supply)} · ${burnable ? "Burnable" : "Fixed"}`]);
  return (
    <span className={cx("sale-facts")}>
      {facts.map(([label, value]) => <span data-raise-fact={label} key={label}><span>{label}</span><b className="num">{value}</b></span>)}
    </span>
  );
}

/** The raise's target, exact like the raise so the pair never reads past a target it missed, and the raise in dollars when it reads in a coin. */
function raiseFigures(sale: SocialPresaleDetail["presale"]): Readonly<{ target: string; dollars: string }> {
  const quote = quoteOf(sale);
  const inDollars = readsInCoin(quote) && sale.raised_usd !== null && sale.phase !== "pending";
  const target = tinySaleFunding(sale)?.target ?? saleExact(sale, sale.target_usd, sale.target_atoms);
  return {
    target: target === NO_VALUE ? "Unavailable" : target,
    dollars: inDollars ? ` · ≈ ${dollarsText(servedUsd(sale.raised_usd, sale.raised_atoms))}` : "",
  };
}

/**
 * The Sale board's main card: the raise in its own coin (R3-40) with its
 * target and, for a coin-quoted sale, its dollars, beside its clock; the
 * fill; the facts, with the state's line when it has one. An upcoming sale
 * leads with its target instead.
 */
function RaiseCard({ detail, now, timingPending }: Readonly<{ detail: SocialPresaleDetail; now: number; timingPending: boolean }>) {
  const sale = detail.presale;
  const funding = fundingState(detail, now);
  const { target, dollars } = raiseFigures(sale);
  const currency = coreCoin(sale.quote_type);
  const coin = { key: sale.quote_type, coinType: sale.quote_type, iconUrl: currency?.logoUrl ?? null, round: true, symbol: sale.quote_symbol };
  const pending = sale.phase === "pending";
  return (
    <section aria-label="Raise" className={clsx(cx("card sale-raise"), fade.surface)} data-phase={funding.phase} data-timing-state={timingPending ? "pending" : "settled"} data-timing-as-of={detail.as_of?.timestamp_ms ?? undefined}>
      <div className={cx("sale-raise-head")}>
        <span className={cx("sale-raised")}>
          <CoinMark coin={coin} size={28} />
          {/* The gate's `[data-raised0]`: it counts to the new figure after a commit, in the sale's own coin (R3-40). */}
          <b className="num">{pending ? target : tinySaleFunding(sale)?.raised ?? <RaisedTween sale={sale} />}</b>{" "}
          <span className="num">{pending ? "target" : `of ${target}${dollars}`}</span>
          {funding.open ? <RaiseCommitmentCue sale={sale} /> : null}
        </span>
        <RaiseTime detail={detail} now={now} />
      </div>
      {pending ? null : <RaiseProgress sale={sale} funding={funding} />}
      <div className={cx("sale-raise-foot")}>
        <RaiseFacts sale={sale} terms={detail.terms} />
        <SaleNotice detail={detail} now={now} />
      </div>
    </section>
  );
}

/** The raise and, once the sale has ended, the viewer's box where there is no right column: a refund to claim leads, anything else follows the raise. */
function RaiseAndPosition({ detail, ended, now, refund, timingPending }: Readonly<{ detail: SocialPresaleDetail; ended: ReactNode; now: number; refund: boolean; timingPending: boolean }>) {
  const { phase } = detail.presale;
  const raise = <RaiseCard detail={detail} key="raise" now={now} timingPending={timingPending} />;
  if (!ended || phase === "pending" || fundingState(detail, now).open) return raise;
  const position = <div className={cx("trading-mobile-claims sale-position")} key="position">{ended}</div>;
  return phase === "cancelled" && refund ? [position, raise] : [raise, position];
}

function RaiseCommitmentCue({ sale }: Readonly<{ sale: SocialPresaleDetail["presale"] }>) {
  const commitments = useCommitmentCues([sale]);
  return <SolidActivity cue={commitments.get(sale.presale_id) ?? null} />;
}

function RaiseProgress({ sale, funding }: Readonly<{ sale: SocialPresaleDetail["presale"]; funding: ReturnType<typeof fundingState> }>) {
  return <div className={cx("sale-raise-progress")}>
    <div aria-label="Committed toward target" aria-valuemin={0} aria-valuemax={100} aria-valuenow={funding.progress} aria-valuetext={`${funding.percentage} of target; ${funding.label}; ${funding.participation}`} className={cx("sale-raise-bar")} data-progress-bar="" data-stage={barStage(sale.phase) ?? undefined} role="progressbar">
      {/* `data-bar`: the gate's own attribute; a held blast's ball lands here (R3-13). */}
      <i data-bar={sale.presale_id} {...dyn({ width: `${funding.progress}%` })} />
    </div>
    {funding.relationship === "unknown" ? null : <span aria-hidden="true" className={clsx(cx("sale-raise-percent"), "num")}>{funding.percentage.replace(/\.00%$/, "%")} funded</span>}
  </div>;
}

/** What the raise's figures cannot say about a sale's state: nothing while it simply runs or waits to open. */
function saleNews(detail: SocialPresaleDetail, now: number): string | null {
  const sale = detail.presale;
  const funding = fundingState(detail, now);
  if (funding.phase === "cancelled") {
    const reason = funding.relationship === "below" ? "The target was missed." : "Sale cancelled.";
    return `${reason} Everyone can claim a full refund.`;
  }
  if (sale.phase === "pending") return null;
  if (funding.phase === "funded") return "Claims open when trading starts.";
  if (!funding.open) return "The result settles on chain shortly.";
  return funding.participation === "Commitments open" ? null : funding.participation;
}

/**
 * The state's one line, beside the facts so the card keeps its height. It
 * stays mounted, so a change of state is announced; while a sale simply runs
 * it holds the milestone the bar already shows, for screen readers alone.
 */
function SaleNotice({ detail, now }: Readonly<{ detail: SocialPresaleDetail; now: number }>) {
  const news = saleNews(detail, now);
  const funding = fundingState(detail, now);
  const milestone = funding.relationship === "reached" || funding.relationship === "oversubscribed" ? funding.label : null;
  return <p className={cx("sale-notice", news === null && "sr-only")} role="status">{news ?? milestone}</p>;
}

/** "5m ago" labels move on every 30 s, not with the countdown's second; `now` is the page's time until the first step. */
const AGO_STEP_MS = 30_000;
function useAgoClock(now: number): number {
  return Math.max(useChartClock(AGO_STEP_MS, true) ?? 0, now);
}

/** "People you follow" in this sale (the Sale board's card): the five largest, then "See all N". */
export function FriendsCard({
  detail,
  entry,
  narrow,
  onSeeAll,
}: Readonly<{ detail: SocialPresaleDetail; entry: SocialPresaleViewerEntry | null; narrow?: boolean; onSeeAll: () => void }>) {
  const sale = detail.presale;
  const list = entry?.following ?? [];
  if (sale.phase === "pending" || list.length === 0) return null;
  return (
    <section aria-label={`People you follow in ${sale.name}`} className={clsx(cx("card friends", narrow && "only-narrow"), fade.surface)}>
      <h2>People you follow</h2>
      <div className={cx("fr-list")}>
        {list.slice(0, 5).map((row) => (
          <Link className={cx(presaleSlots.followerRow)} href={`/@${row.account.callsign}`} key={row.account.callsign}>
            <PersonAvatar person={row.account} size={34} />
            <span className={cx("t")}>
              <b>{personName(row.account, "@")}</b>
              {row.why ? <span className={cx("fr-why")}>{row.why}</span> : null}
            </span>
            <b className={cx("fr-amt num")}>{qm(quoteOf(sale), { usd: row.commitment_usd, atoms: row.commitment_atoms }, readsInCoin(quoteOf(sale)) ? 2 : 0) ?? "Unavailable"}</b>
          </Link>
        ))}
      </div>
      {list.length > 5 ? (
        <Button className={cx(presaleSlots.moreFollowers)} onClick={onSeeAll} size="sm" variant="ghost">
          See all {list.length}
        </Button>
      ) : null}
    </section>
  );
}

const usdcCents = (value: number): string => usdc(value, 2);

/**
 * The raise counting to its new total (OA-28 M3) in the sale's own coin
 * (R3-40): a USDC sale's dollars, a coin-quoted sale's coins. At rest it is
 * the read's exact figure (`saleMoney`); only the frames in between are
 * rounded.
 */
function RaisedTween({ sale }: Readonly<{ sale: SocialPresaleDetail["presale"] }>) {
  const quote = quoteOf(sale);
  // Beside a target with cents the raise counts in whole cents too, never rounded up to one it missed.
  if (!readsInCoin(quote) && sale.raised_usd !== null && !Number.isInteger(n(sale.target_usd))) {
    return <TweenNum format={usdcCents} value={Math.floor(n(sale.raised_atoms) / 10 ** (sale.quote_decimals - 2)) / 100} />;
  }
  const raised = raisedAmount(quote, { usd: sale.raised_usd, atoms: sale.raised_atoms }, { usd: sale.target_usd, atoms: sale.target_atoms });
  if (!readsInCoin(quote)) return raised.usd === null ? <>Unavailable</> : <TweenNum format={usdc} value={servedUsd(raised.usd, raised.atoms)} />;
  const count = coinCount(quote, raised.atoms);
  return count === null ? <>{saleMoney(sale, raised.usd, raised.atoms)}</> : <CoinTweenNum count={count} />;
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
        {entry === null ? null : <Fact label="Backers’ entry MCap">{entry}</Fact>}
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

const WINDOWS: readonly (readonly [PresaleMomentumWindow, string])[] = [["5m", "5M"], ["1h", "1H"], ["4h", "4H"], ["1d", "1D"]];

function Momentum({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const [win, setWin] = useState<PresaleMomentumWindow>("1h");
  const m = detail.momentum[win];
  const money = (usd: string | null, atoms: string | null) => qm(quoteOf(detail.presale), { usd, atoms }, readsInCoin(quoteOf(detail.presale)) ? 2 : 0) ?? "Unavailable";
  const usdAvailable = !m.commits || m.average_usd !== null;
  return (
    <section className={SALE_CARD} id="momBox">
      <div className={cx("sec-title")}>
        <h3>Momentum</h3>
        <Segmented label="Window" onChange={setWin} options={WINDOWS} size="sm" value={win} />
      </div>
      <div className={cx("mtiles")}>
        <div><span>Commits</span><b className={cx("num")}>{m.commits}</b><em>{m.commits ? `${money(m.total_usd, m.total_atoms)} in` : "None yet"}</em></div>
        <div><span>New backers</span><b className={cx("num")}>{m.backers}</b><em>of {detail.presale.participants.toLocaleString("en-US")} in all</em></div>
        <div><span>Average commit</span><b className={cx("num")}>{m.commits ? money(m.average_usd, m.average_atoms) : NO_VALUE}</b><em>{m.commits ? `Median ${money(m.median_usd, m.median_atoms)}` : "No commits yet"}</em></div>
        <div>
          <span>Big vs small</span>
          {usdAvailable ? <><span className={cx("bs")}><i {...dyn({ width: `${m.big_bps / 100}%` })} /></span><em>{Math.round(m.big_bps / 100)}% from $1K+ commits</em></> : <em>USD breakdown unavailable</em>}
        </div>
      </div>
    </section>
  );
}

type TabKey = "backers" | "thesis" | "activity";

/** The backers table lists at most this many (the read's largest). */
const BACKERS_MAX = 25;
/** It shows this many until "Show N more" (OA-24). */
export const BACKERS_FIRST = 10;

/**
 * The followed backers as table rows: their share of the raise from the
 * atoms, exactly (one sale, one unit), as the read's own `share_bps`.
 */
function followedBackerRows(sale: SocialPresaleDetail["presale"], entry: SocialPresaleViewerEntry | null): SocialPresaleBacker[] {
  const raised = /^(0|[1-9][0-9]*)$/.test(sale.raised_atoms) ? BigInt(sale.raised_atoms) : 0n;
  return (entry?.following ?? []).map((row) => ({
    wallet: row.account.callsign,
    account: row.account,
    commitment_usd: row.commitment_usd,
    commitment_atoms: row.commitment_atoms,
    share_bps: raised > 0n ? Number((BigInt(row.commitment_atoms) * 10_000n) / raised) : 0,
    last_commit_ms: row.last_commit_ms,
    why: row.why,
  }));
}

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
    action={filtered && <Button onClick={reset}>Show all backers</Button>} />;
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
          <CheckIcon strong />
          Following only
        </ButtonBase>
        <ButtonBase aria-pressed={overOneK} className={cx(presaleSlots.overlay, overOneK && presaleSlots.on)} onClick={() => onFilter("big")}>
          <CheckIcon strong />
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
        <ButtonBase className={cx(presaleSlots.moreBacked)} onClick={() => setOpened(filterKey)}>
          Show {rows.length - BACKERS_FIRST} more
        </ButtonBase>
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
  const committed = qm(quote, { usd: row.commitment_usd, atoms: row.commitment_atoms }, readsInCoin(quote) ? 2 : 0) ?? "Unavailable";
  const share = `${(row.share_bps / 100).toFixed(2)}%`;
  const time = row.last_commit_ms === null ? NO_VALUE : ago(row.last_commit_ms, now);
  return <>
    <tr>
      <td className={cx("num muted backer-desktop")}>{rank}</td>
      <td>
        <span className={cx("bk")}>
          {row.account ? <PersonAvatar person={row.account} size={26} /> : <WalletAvatar address={name} />}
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

function ActivityRows({ detail, now, items, empty = "No activity yet" }: Readonly<{ detail: SocialPresaleDetail; now: number; items?: readonly FeedItem[]; empty?: string }>) {
  const agoNow = useAgoClock(now);
  const activity = items ?? detail.activity;
  if (activity.length === 0) return <EmptyState icon={<PeopleIcon />} title={empty} />;
  const sale = detail.presale;
  return (
    <div className={cx("fr-list act-list")}>
      {activity.map((item) => {
        const when = <span className={cx("when")}>{ago(item.occurred_at_ms, agoNow)}</span>;
        if (!item.actor) {
          return (
            <div className={cx("fr-row")} key={item.entry_id}>
              <ArtworkMark coinType={sale.coin_type} src={sale.icon_url} fallbackId={sale.presale_id} size={34} />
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
              : <WalletAvatar address={item.actor.short} size={34} />}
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

function AllocationRows({ parts }: Readonly<{ parts: readonly (readonly [string, number, string, string?])[] }>) {
  const visible = parts.filter(([, bps]) => bps > 0);
  const shades = splitShades(visible.map(([, bps]) => bps));
  return (
    <div className={cx("allocation-rows")}>
      {visible.map(([label, bps, amount, note], index) => (
        <div className={cx("sl")} key={label}>
          <span className={cx("dot")} {...dyn({ background: shades[index] })} />
          <span className={cx("t")}><b>{label}</b>{note ? <span>{note}</span> : null}</span>
          <span className={cx("v")}><b>{bpsShare(bps)}</b><span>{amount}</span></span>
        </div>
      ))}
    </div>
  );
}

function recipientLabel(recipient: SocialPresaleRecipient, index: number): readonly [string, string | undefined] {
  if (recipient.vesting) return ["Team", "Vesting"];
  return [index === 0 ? "Recipient" : `Recipient ${index + 1}`, shortAddress(recipient.address)];
}

/** The supply's caption: its size, then `burnable` or `fixed supply` once the terms read says which (R3-90). */
function supplyCaption(supply: string, burnable: boolean | null): string {
  return burnable === null ? supply : `${supply}, ${burnable ? "burnable" : "fixed supply"}`;
}

function teamUnlockRead(detail: SocialPresaleDetail, query: Readonly<{ isFetching: boolean; isError: boolean }>) {
  return query.isFetching && detail.terms === null ? "loading" : query.isError ? "error" : "ready";
}

/** The design's `vestNote` from a length and a cliff: "Vests 12 mo, 3-mo cliff" or "Vests 6 mo". */
function vestText(durationMs: number, cliffMs: number): string {
  return `Vests ${vestingDurationText(durationMs)}${cliffMs ? `, ${vestingDurationText(cliffMs).replace(" ", "-")} cliff` : ""}`;
}

/** One label and value row of a board card (`.kv`). */
function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return <div><dt>{label}</dt><dd className="num">{children}</dd></div>;
}

/**
 * The Terms card's team row: the confirmed schedule ("Vests 12 mo, 3-mo
 * cliff"), or its explicit state — not confirmed, no allocation, loading,
 * failed with a retry, unavailable. A cancelled sale has no team unlocks.
 */
export function TeamVestingRow({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const queries = useAppQueryClient();
  const query = useQuery({ ...presaleDetailQuery(detail.presale.presale_id), enabled: false }, queries);
  const state = teamUnlockState(detail, teamUnlockRead(detail, query));
  if (state.kind === "cancelled") return null;
  const value = {
    configured: state.kind === "configured" ? vestText(state.durationMs, state.cliffMs) : "",
    pending: "Team schedule not confirmed yet",
    none: "No team token allocation",
    loading: "",
    error: "Couldn't load the team schedule.",
    unavailable: "No confirmed team schedule available.",
  }[state.kind];
  return (
    <div>
      <dt>Team vesting</dt>
      <dd className="num">
        <span aria-busy={state.kind === "loading" || undefined} aria-label={state.kind === "loading" ? "Loading team schedule" : undefined} role={state.kind === "configured" ? undefined : state.kind === "error" ? "alert" : "status"}>
          {state.kind === "loading" ? <SkeletonText>Vests 12 mo, 3-mo cliff</SkeletonText> : value}
        </span>
        {state.kind === "error" || state.kind === "unavailable" ? <Button className={cx("row-retry")} onClick={() => void query.refetch()} size="xs" variant="ghost">Try again</Button> : null}
      </dd>
    </div>
  );
}

/** Rules: what a wallet may commit, what happens over and under the target, withdrawals and the commit fee. */
function RulesCard({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const { presale: sale, terms } = detail;
  const perWallet = perWalletText(sale);
  return (
    <section aria-labelledby={`rules-${sale.presale_id.slice(-6)}`} className={SALE_CARD}>
      <div className={cx("sec-title")}><h2 id={`rules-${sale.presale_id.slice(-6)}`}>Rules</h2></div>
      <dl className={cx("kv")}>
        {terms?.eligibility.kind === "allowlisted" ? <Row label="Allowlist">{terms.eligibility.wallets.toLocaleString("en-US")} {terms.eligibility.wallets === 1 ? "wallet" : "wallets"}, {perWallet}</Row>
          : sale.allowlisted ? <Row label="Allowlist">Any amount, {perWallet}</Row>
            : perWallet === NO_VALUE ? null : <Row label="Per wallet">{perWallet}</Row>}
        <FundingRuleRows detail={detail} />
        <Row label="Under target">Full refund</Row>
        <Row label="Withdrawals">Not allowed</Row>
        <Row label="Commit fee">None</Row>
      </dl>
    </section>
  );
}

function FundingRuleRows({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const { presale: sale, terms } = detail;
  const capped = terms?.hard_cap ?? sale.hard_cap ?? null;
  const capFrom = terms?.public_buy?.hard_cap_from_ms;
  const capStartsLater = capFrom != null && capFrom > sale.start_ms;
  const aboveTarget = isOversubscribed(sale);
  const overflowRule = "Split by share, excess refunded";
  return (
    <>
      {capped === true && <Row label="Funding cap">{fundingCap(sale) ?? "Amount unavailable"}{capStartsLater ? <> from <DateStamp at={capFrom} label="funding cap start time" /></> : null}</Row>}
      {aboveTarget ? (
        <Row label="Above target">{sale.phase === "cancelled" ? "Full refund. No tokens are allocated." : overflowRule}</Row>
      ) : (
        <OverflowRuleRow capped={capped} capStartsLater={capStartsLater} overflowRule={overflowRule} />
      )}
    </>
  );
}

function OverflowRuleRow({ capped, capStartsLater, overflowRule }: Readonly<{ capped: boolean | null; capStartsLater: boolean; overflowRule: string }>) {
  if (capped === false) return <Row label="Above target">{overflowRule}</Row>;
  if (capped === true && capStartsLater) return <Row label="Before the cap starts">Can pass the target. {overflowRule}</Row>;
  return null;
}

/** Buyers without a schedule get everything at claim: a Terms row says so, and no empty card does. */
function paidAtClaim(detail: SocialPresaleDetail): boolean {
  return detail.terms?.buyer_vesting === null && !detail.buyer_vesting?.schedules;
}

/** A cancelled sale pays no tokens: its card shows only schedules that already exist. */
function hasBuyerSchedule(detail: SocialPresaleDetail): boolean {
  return detail.presale.phase === "cancelled" ? Boolean(detail.buyer_vesting?.schedules) : !paidAtClaim(detail);
}

/**
 * The Sale board's terms in pairs: Tokenomics beside Where the money goes,
 * Rules beside Terms, then Buyer vesting when buyers have a schedule (or it
 * could not be read). Without terms (the projection unreadable) the
 * allocations are left out, and so are a cancelled sale's Terms, which would
 * hold nothing.
 */
function TermsCards({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const { presale: sale, terms } = detail;
  const phone = usePhoneLayout();
  const allocations = terms ? <><TokenomicsCard sale={sale} terms={terms} showSupply={phone} /><MoneyCard sale={sale} terms={terms} /></> : null;
  return (
    <div className={cx("sale-grid")}>
      {phone ? null : allocations}
      <RulesCard detail={detail} />
      {sale.phase === "cancelled" && !terms ? null : <SaleTermsCard detail={detail} />}
      {hasBuyerSchedule(detail) ? <BuyerVestingCard detail={detail} /> : null}
      {phone && allocations ? (
        <details className={cx("sale-disclosure")}>
          <DisclosureSummary className={cx(presaleSlots.card)}><b>Tokenomics and allocations</b></DisclosureSummary>
          {allocations}
        </details>
      ) : null}
    </div>
  );
}

/** Tokenomics: the supply and how it splits (presale buyers, the locked pool, recipients, Blast). */
export function TokenomicsCard({ sale, terms, showSupply = false }: Readonly<{ sale: SocialPresaleDetail["presale"]; terms: NonNullable<SocialPresaleDetail["terms"]>; showSupply?: boolean }>) {
  const decimals = sale.sale_decimals;
  const tokens = (atoms: string) => {
    const count = atomsValue(atoms, decimals);
    return count === null ? "—" : `${qty(count)} ${sale.symbol}`;
  };
  return (
    <section aria-labelledby={`tok-${sale.presale_id.slice(-6)}`} className={SALE_CARD}>
      <div className={cx("sec-title")}>
        <h2 id={`tok-${sale.presale_id.slice(-6)}`}>Tokenomics</h2>
        {showSupply || sale.phase === "trading" ? <span>{supplyCaption(tokens(terms.supply.total), terms.burnable)}</span> : null}
      </div>
      <AllocationRows
        parts={[
          ["Presale buyers", terms.supply.participants.bps, tokens(terms.supply.participants.amount)],
          ["Liquidity pool", terms.supply.liquidity.bps, tokens(terms.supply.liquidity.amount), sale.phase === "cancelled" ? "Planned allocation" : sale.phase === "trading" ? undefined : "Locked forever"],
          ...terms.supply.recipients.map((recipient, index) => {
            const [label, note] = recipientLabel(recipient, index);
            return [label, recipient.bps, tokens(recipient.amount), note] as const;
          }),
          ["Blast", terms.supply.protocol.bps, tokens(terms.supply.protocol.amount)],
        ]}
      />
    </section>
  );
}

/** Where the money goes: the raise target's split (the pool, recipients, the Blast fee). */
function MoneyCard({ sale, terms }: Readonly<{ sale: SocialPresaleDetail["presale"]; terms: NonNullable<SocialPresaleDetail["terms"]> }>) {
  const cash = (bps: number) => saleShare(sale, sale.target_usd, sale.target_atoms, bps);
  return (
    <section aria-labelledby={`money-${sale.presale_id.slice(-6)}`} className={SALE_CARD}>
      <div className={cx("sec-title")}>
        <h2 id={`money-${sale.presale_id.slice(-6)}`}>Where the money goes</h2>
        <span>At target</span>
      </div>
      <AllocationRows
        parts={[
          ["Liquidity pool", terms.raise.pool_bps, cash(terms.raise.pool_bps)],
          ...terms.raise.recipients.map((recipient, index) => {
            const [label] = recipientLabel(recipient, index);
            return [label, recipient.bps, cash(recipient.bps), recipient.vesting ? "Vests" : shortAddress(recipient.address)] as const;
          }),
          ["Blast fee", terms.raise.protocol.bps, cash(terms.raise.protocol.bps)],
        ]}
      />
    </section>
  );
}

/** The phases between a sale's opening and its trading. */
const RAISED_PHASES: ReadonlySet<SocialPresaleDetail["presale"]["phase"]> = new Set(["open", "closed", "funded"]);

function OpenedRow({ sale }: Readonly<{ sale: SocialPresaleDetail["presale"] }>) {
  const opened = sale.opened_ms ?? sale.start_ms;
  if (!RAISED_PHASES.has(sale.phase) || opened <= 0) return null;
  return <Row label="Opened"><DateStamp at={opened} label="presale opening time" /></Row>;
}

function PaidAtClaimRow({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const { phase } = detail.presale;
  if (phase === "trading" || phase === "cancelled" || !paidAtClaim(detail)) return null;
  return <Row label="Buyer vesting">None, paid in full at claim</Row>;
}

/**
 * Terms: when it opened, backers' entry and launch market caps in the raise coin (owner
 * ruling, 2026-12-17: never lead with tiny per-token prices), when buyers
 * and the team get their tokens, and the pool's trading fee. The raise's
 * target is the main card's.
 */
export function SaleTermsCard({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const { presale: sale, terms } = detail;
  const entry = saleMcap(detail, terms?.presale_price_quote ?? null);
  // The indexed FDV at the opening price when there is one, else the opening price times the supply.
  const launch = terms?.launch_fdv_quote ? `${shortQty(Number(terms.launch_fdv_quote))}\u00a0${sale.quote_symbol}` : saleMcap(detail, terms?.launch_price_quote ?? null);
  // The migration pool's swap fee; an Aftermath sale, or a tier not indexed yet, has none and the row is omitted.
  const fee = terms?.trading_fee_ppm ?? null;
  const planned = sale.phase === "cancelled" ? "Planned launch MCap" : "Launch MCap";
  return (
    <section aria-labelledby={`terms-${sale.presale_id.slice(-6)}`} className={SALE_CARD}>
      <div className={cx("sec-title")}><h2 id={`terms-${sale.presale_id.slice(-6)}`}>Terms</h2></div>
      <dl className={cx("kv")}>
        <OpenedRow sale={sale} />
        {entry && sale.phase !== "trading" ? <Row label="Backers’ entry MCap">{entry}</Row> : null}
        {launch ? <Row label={planned}>{launch}</Row> : null}
        <PaidAtClaimRow detail={detail} />
        {sale.phase !== "trading" && <TeamVestingRow detail={detail} />}
        {fee === null ? null : <Row label="Trading fee">{ppmPct(fee)}</Row>}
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

/** The whole 3:1 cover; the sale page's head shows only a band of it. */
function aboutArtwork(sale: SocialPresaleDetail["presale"], cover: SocialSaleMetadata["cover"] | undefined) {
  if (!cover) return null;
  if (sale.phase === "trading") return /^(https:|data:image\/)/.test(cover.url) ? <CoinCover cover={cover} /> : null;
  return <PresaleCover className={cx("sale-about-cover")} cover={cover} presaleId={sale.presale_id} />;
}

/** About: the creator's tagline, artwork and links; on a trading coin's phone page, also the creator. */
function AboutCard({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const sale = detail.presale;
  const { metadata } = useSaleDetails(sale);
  const artwork = aboutArtwork(sale, metadata?.cover);
  const tagline = metadata?.tagline?.trim();
  const hasLinks = Boolean(metadata?.site || metadata?.x_handle || metadata?.telegram || metadata?.docs_url || metadata?.audit_url);
  const creatorByline = sale.phase === "trading" && detail.creator != null;
  const content = Boolean(tagline || hasLinks || artwork);
  if (!content && !creatorByline) return null;
  return (
    <section aria-labelledby={`about-${sale.presale_id.slice(-6)}`} className={clsx(SALE_CARD, cx("sale-about", !content && "phone-only"))}>
      <h2 id={`about-${sale.presale_id.slice(-6)}`}>About</h2>
      {creatorByline ? <span className={cx("sale-meta phone-only")}><SaleCreator creator={detail.creator} /></span> : null}
      {tagline && <p className={cx("sale-tag")}>{tagline}</p>}
      {artwork}
      {hasLinks && <span className={cx("links")}><SaleLinks about metadata={metadata} sale={sale} /></span>}
    </section>
  );
}

/** The action follows the lifecycle; reaching a target alone never closes this flow. */
function LifecycleBar({ detail, now, commit }: Readonly<{ detail: SocialPresaleDetail; now: number; commit?: SaleCommit }>) {
  const sale = detail.presale;
  const funding = fundingState(detail, now);
  const gate = useSignInGate();
  const store = useViewerStateStore();
  const target = { kind: "presale", presale_id: sale.presale_id } as const;
  const on = useViewerFollow(target) === true;
  if (funding.open) {
    return (
      <div className={cx("m-commitbar onSale")}>
        <span className={cx("t")}>
          <b className={cx("num")}>{funding.label}</b>
          <span>Closes in <TimeLeft now={now} to={sale.end_ms} /></span>
        </span>
        <BlastButton commit={commit} gate={gate} held={heldTargetOfSale(sale)} presaleId={sale.presale_id} label={`Commit ${sale.quote_symbol}`} />
      </div>
    );
  }
  if (sale.phase !== "pending") return null;
  return (
    <div className={cx("m-commitbar onSale")}>
      <span className={cx("t")}>
        {opensAt(sale.start_ms) === null ? (
          <>
            <b>{NOT_OPEN_YET}</b>
            <span>No date set</span>
          </>
        ) : (
          <>
            <b className={cx("num")}>Opens in <TimeLeft now={now} to={sale.start_ms} /></b>
            <DateStamp at={sale.start_ms} label="presale opening time" />
          </>
        )}
      </span>
      <ButtonBase
        aria-pressed={on}
        className={cx(presaleSlots.notify, on && presaleSlots.on)}
        onClick={async (event: MouseEvent) => {
          if (!gate.signedIn) {
            gate.openSignIn(event);
            if (!event.defaultPrevented) window.location.assign(gate.signInHref);
            return;
          }
          await store?.setFollowing(target, !on);
        }}
      >
        <BellIcon />
        {on ? "Notifying" : "Notify me"}
      </ButtonBase>
    </div>
  );
}

/**
 * The commit action. A visitor signs in first (the design's gate). A
 * signed-in viewer gets the commit dialog once one is registered (`commit`);
 * until the presale contract is live there is none, and the button stays
 * disabled with a plain reason, so nothing pretends to commit.
 *
 * Under the commit host it is also a hold-to-blast button (R3-13, `held`): a
 * tap opens the dialog as before; a hold charges $50 → $1,000 within the
 * wallet's USDC and commits on release through the one commit module.
 */
export function BlastButton({
  commit,
  gate,
  presaleId,
  label,
  large,
  describedBy,
  held: heldTarget,
}: Readonly<{
  commit?: SaleCommit;
  gate: ReturnType<typeof useSignInGate>;
  presaleId: string;
  label: string;
  large?: boolean;
  describedBy?: string;
  /** The sale, for hold to blast (`heldTargetOfSale`); without it the button only taps. */
  held?: HeldBlastTarget;
}>) {
  const held = useHeldBlast(gate.signedIn && !gate.sessionPending && commit && heldTarget ? heldTarget : null);
  if (!gate.signedIn && !commit && !gate.sessionPending) {
    return (
      <Link className={cx(presaleSlots.primary, large && presaleSlots.largeBlock)} href={gate.signInHref} onClick={gate.openSignIn}>
        {large ? "Sign in to commit" : label}
      </Link>
    );
  }
  return (
    <ButtonBase
      aria-busy={held.blasting || undefined}
      aria-describedby={commit ? undefined : describedBy}
      aria-label={held.ariaLabel}
      className={clsx(cx(presaleSlots.primary, large && presaleSlots.largeBlock), held.className)}
      disabled={!commit}
      onClick={() => commit?.open(presaleId)}
      data-charge-level={held.chargeLevel}
      {...held.holdProps}
    >
      {held.label(label)}
    </ButtonBase>
  );
}

/** The Coin board's range switch: the price windows the read serves, named as the board names them. */
const COIN_WINDOWS = [["1h", "1H"], ["24h", "1D"], ["7d", "1W"], ["30d", "1M"], ["launch", "All"]] as const;

/** The coin's posts: the entries with an authored why. */
function CoinPosts({ detail, nowMs }: Readonly<{ detail: SocialPresaleDetail; nowMs: number }>) {
  const query = useInfiniteQuery(discussionQuery(detail.presale.presale_id), useAppQueryClient());
  // The tab is Theses on both boards, so every state of it says theses: a tab and its empty state
  // that disagree is the same screen calling one thing two names (`CoinFocusContext` says the same).
  if (query.isPending) return <p aria-busy="true" aria-label="Loading theses" className={cx("plain")} role="status"><SkeletonText>Reading the latest theses</SkeletonText></p>;
  if (query.isError) return <EmptyState action={<Button onClick={() => void query.refetch()} size="sm">Try again</Button>} role="alert" title="Theses couldn’t load" />;
  return <ActivityRows detail={detail} empty="No theses yet" items={query.data.pages.flatMap((page) => page.items)} now={nowMs} />;
}

/** The team's schedule once trading: in words, with its first unlock and its end. */
function TradingVesting({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const vesting = detail.team_vesting ?? detail.vesting;
  if (!vesting) return null;
  return <section className={cx("card sale-card trading-vesting")}>
    <div className={cx("sec-title")}><h2>{detail.team_vesting ? "Team vesting" : "Vesting window"}</h2></div>
    <p className={cx("plain")}>{detail.team_vesting ? vestPlain(vesting.end_ms - vesting.start_ms, vesting.cliff_end_ms - vesting.start_ms) : "Recipients may have different vesting schedules."}</p>
    <dl className={cx("kv")}><Row label={detail.team_vesting ? "First unlock" : "Earliest unlock"}><DateStamp at={vesting.cliff_end_ms} label="first unlock time" /></Row><Row label={detail.team_vesting ? "Fully vested" : "Latest vesting end"}><DateStamp at={vesting.end_ms} label="vesting end time" /></Row></dl>
  </section>;
}

type TradingProps = Readonly<{
  detail: SocialPresaleDetail;
  viewerEntry: SocialPresaleViewerEntry | null;
  claims?: ReactNode;
  position?: ReactNode;
  nowMs: number;
}>;

const NO_MARKS: readonly ChartMark[] = [];
const NO_OVERLAYS: ChartOverlays = { mine: false, following: false, big: false, thesis: false };

/** The Presale tab of a graduated coin: what the sale did, how the coin has done since, and where the raise went. */
function PresaleRecord({ detail, nowMs }: TradingProps) {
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
      <RaiseChart detail={detail} nowMs={nowMs} marks={NO_MARKS} overlays={NO_OVERLAYS} />
    </section>}
  </section>;
}

type SaleTerms = NonNullable<SocialPresaleDetail["terms"]>;

/** A share in the legend, its amount one tap away. */
function shareValue(bps: number, amount: string, what: string) {
  return <CopyValue value={amount} label={what}>{bpsShare(bps)}</CopyValue>;
}

/** A recipient as the ring names it, with a visible copy action: the team by role, anyone else by wallet, as a curve coin's ring does. */
function recipientName(recipient: SocialPresaleRecipient) {
  return <CopyAddress inline value={recipient.address} name={recipient.vesting ? "Team" : shortAddress(recipient.address)}
    copyLabel={recipient.vesting ? "Copy team wallet address" : "Copy recipient address"} />;
}

/** The raise target's split as the same ring a coin's supply uses: the pool, then recipients, then Blast. */
function RaiseSplit({ sale, terms }: Readonly<{ sale: SocialPresaleDetail["presale"]; terms: SaleTerms }>) {
  const cash = (bps: number) => saleShare(sale, sale.target_usd, sale.target_atoms, bps);
  const portions = ([
    { key: "pool", label: "Liquidity pool", tone: "pool", bps: terms.raise.pool_bps, value: shareValue(terms.raise.pool_bps, cash(terms.raise.pool_bps), "Liquidity pool share of the raise") },
    ...terms.raise.recipients.map((recipient, index): AllocationPortion => ({
      key: `recipient-${index}`, label: recipientName(recipient), tone: "other", bps: recipient.bps,
      value: shareValue(recipient.bps, cash(recipient.bps), "Recipient share of the raise"),
    })),
    { key: "blast", label: "Blast fee", tone: "blast", bps: terms.raise.protocol.bps, value: shareValue(terms.raise.protocol.bps, cash(terms.raise.protocol.bps), "Blast fee") },
  ] satisfies AllocationPortion[]).filter(portion => portion.bps > 0);
  return <>
    <p className={coinStyles.coinAge}><span>Split of the target</span><span>{saleShort(sale, sale.target_usd, sale.target_atoms)}</span></p>
    <AllocationDonut label="Where the money goes" total={bpsShare(portions.reduce((sum, part) => sum + part.bps, 0))} portions={portions} />
  </>;
}

/**
 * The Supply tab of a graduated coin, built as a curve coin's is (Jose, 2026-12-17: "one way of doing
 * things"): when it launched, the supply, the split as a ring, then About.
 */
function SaleSupply({ sale, terms, about }: Readonly<{ sale: SocialPresaleDetail["presale"]; terms: SaleTerms; about: ReactNode }>) {
  const symbol = sale.symbol.replace(/^\$/, "");
  const tokens = (atoms: string) => {
    const count = atomsValue(atoms, sale.sale_decimals);
    return count === null ? NO_VALUE : `${qty(count)} ${symbol}`;
  };
  const launch = nextFigure(sale);
  const now = useChartClock(60_000, true);
  const exact = /^(0|[1-9][0-9]*)$/.test(terms.supply.total) ? `${atomsGrouped(BigInt(terms.supply.total), sale.sale_decimals)} ${symbol}` : NO_VALUE;
  const supply = terms.supply;
  const portions = ([
    { key: "buyers", label: "Presale buyers", tone: "public", bps: supply.participants.bps, value: shareValue(supply.participants.bps, tokens(supply.participants.amount), "Presale buyers' tokens") },
    { key: "pool", label: "Liquidity pool", tone: "pool", bps: supply.liquidity.bps, value: shareValue(supply.liquidity.bps, tokens(supply.liquidity.amount), "Liquidity pool tokens") },
    ...supply.recipients.map((recipient, index): AllocationPortion => ({
      key: `recipient-${index}`, label: recipientName(recipient), tone: "other", bps: recipient.bps,
      value: shareValue(recipient.bps, tokens(recipient.amount), recipient.vesting ? "Team tokens" : "Recipient tokens"),
    })),
    { key: "blast", label: "Blast", tone: "blast", bps: supply.protocol.bps, value: shareValue(supply.protocol.bps, tokens(supply.protocol.amount), "Blast tokens") },
  ] satisfies AllocationPortion[]).filter(portion => portion.bps > 0);
  return <section className={coinStyles.card}>
    <h2>Tokenomics</h2>
    {launch.at != null && <CoinAge at={launch.at} now={now} />}
    <dl className={coinStyles.facts}>
      <Fact label="Total supply">
        <CopyValue value={supplyCaption(exact, terms.burnable)} label="token amount">
          <span className={coinStyles.supplyAmount}>{tokens(supply.total)}</span>
        </CopyValue>
      </Fact>
      <Fact label="Sold in the presale">{tokens(supply.participants.amount)}</Fact>
    </dl>
    <p className={coinStyles.splitTitle}>Initial allocation</p>
    <AllocationDonut label="Initial allocation" total={bpsShare(portions.reduce((sum, part) => sum + part.bps, 0))} portions={portions} />
    {about}
  </section>;
}

type DetailTab = Readonly<{ value: string; label: string; panel: ReactNode; coin?: boolean }>;

/** Supply leads, as it does on every graduated coin; the presale's own record follows it. */
function saleDetailTabs(props: TradingProps, about: ReactNode): DetailTab[] {
  const { detail, claims, viewerEntry } = props;
  const { presale: sale, terms } = detail;
  const buyers = terms?.buyer_vesting || detail.buyer_vesting ? <BuyerVestingCard detail={detail} /> : null;
  const vesting = detail.team_vesting ?? detail.vesting;
  const tabs: (DetailTab | null | undefined | false)[] = [
    terms && { value: "supply", label: "Supply", coin: true, panel: <SaleSupply sale={sale} terms={terms} about={about} /> },
    { value: "history", label: "Presale", coin: true, panel: <PresaleRecord {...props} /> },
    viewerEntry?.mine && claims ? { value: "allocation", label: `Your ${sale.symbol.replace(/^\$/, "")}`, panel: claims } : null,
    vesting && { value: "team", label: detail.team_vesting ? "Team vesting" : "Vesting", panel: <TradingVesting detail={detail} /> },
    { value: "terms", label: "Terms", panel: <>
      <SaleTermsCard detail={detail} />
      <RulesCard detail={detail} />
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
  const [selected, select] = useState<string | null>(null);
  const historyLink = useSearchParams()?.get("tab") === "activity";
  // About sits at the foot of Supply, as on a curve coin; without a Supply tab it stays under the tabs.
  const about = <SaleAbout name={sale.name} tagline={metadata?.tagline?.trim()} />;
  const tabs = saleDetailTabs(props, about);
  const fallback = tabs[0]!.value;
  // An activity link lands on the sale's record; otherwise Supply leads.
  const preferred = selected ?? (historyLink ? "history" : fallback);
  const active = tabs.some(tab => tab.value === preferred) ? preferred : fallback;
  return <section className={coinStyles.card} data-coin-surface="" aria-label="Coin details">
    {aboutArtwork(sale, metadata?.cover)}
    {position}
    <CoinDetailTabs scrollable value={active} onChange={select} tabs={tabs.map(({ coin, ...tab }) => ({
      ...tab, panel: coin ? tab.panel : <div className={cx("presale-panel sale-card")}>{tab.panel}</div>,
    }))} />
    {!terms && about}
  </section>;
}

type Sale = SocialPresaleDetail["presale"];

function poolKeyOf(pool: HomeCoinMarket["pool"] | undefined): VenuePoolKey | null {
  if (!pool) return null;
  const key = `${pool.venue}:${pool.id}`;
  return MIGRATOR_POOL_KEY.test(key) ? key as VenuePoolKey : null;
}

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
  const poolKey = poolKeyOf(market?.pool);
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
  return <IndexedPoolTrades trades={trades} units={units} entering={cue?.fresh ? cue.cursor : null} />;
}

/**
 * The Checks card's source on a graduated sale: the reads the sale's market already makes (Home's
 * row with its trader stats, the pool market, the pool's frame), so the card's figures add no
 * request. Its New-to-Blast row reads only while in view; the linked-wallets read starts once for the
 * verdict beside Buy and polls while its row is in view.
 */
function useSaleCheckSource(sale: Sale): { source: CheckSource | null; loading: boolean } {
  const { coin, market, live, stats, query, statsRetry } = useSaleMarketReads(sale);
  return { source: coin ? { coin, streamed: stats, latest: live.stats, liquidityUsd: market?.liquidity_usd ?? coin.pool_liquidity?.usd ?? null, statsRetry } : null, loading: query.isLoading };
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
  // What is still owed leads: beside the chart under the ticket, or under the chart without that column. Settled, it is the "Your" tab.
  const due = hasSaleDue(sale, viewerEntry?.mine ?? null) ? claims : null;
  const besideChart = supported && !narrow;
  const ticker = sale.symbol.replace(/^\$/, "");
  const activity = usePoolActivity(sale.sale_token, ticker, sale.presale_id);
  const identity = <CoinIdentityHeader
    coin={{ key: sale.presale_id, coinType: sale.sale_token, iconUrl: sale.icon_url, round: false }}
    name={sale.name} symbol={ticker} status="" graduated compact metadataInChart
    mark={sale.verified_team ? <CoinVerifiedMark /> : null} />;
  return <div className={coinStyles.page} data-coin-page="" data-graduated-presale="" data-timed-page="coin" data-sale-content="">
    <PageBack header />
    <CoinPageWallet />
    <CoinPositionProvider>
    <div className={coinStyles.layout} data-graduated="" data-no-trade={!supported || undefined}>
      <div className={coinStyles.market}>
        <SaleTradeFeed key={sale.presale_id} sale={sale}>
          <SaleMarket sale={sale} terms={detail.terms} nowMs={nowMs} windows={COIN_WINDOWS}
            header={{ identity, claim: besideChart ? null : due, metadata: <SaleCoinMetadata detail={detail} details={details} />,
              recentCoins: <RecentCoins tabs coinType={sale.sale_token} quoteType={sale.quote_type} presaleId={sale.presale_id} symbol={sale.symbol} iconUrl={sale.icon_url} /> }}
            activity={() => <>
              {/* A phone has no side panel: the Checks sit above the activity tabs, as on a bonding coin. */}
              {phone && supported && <SaleChecks sale={sale} ticker={ticker} creator={detail.creator?.wallet ?? null} />}
              <CoinTradingActivity {...activity} trades={<SalePoolTrades sale={sale} />}
                holderMap={{ coinType: sale.sale_token, expected: null, units: { symbol: ticker, decimals: sale.sale_decimals ?? null }, dev: detail.creator?.wallet ?? null }}
                posts={<CoinPosts detail={detail} nowMs={nowMs} />} />
            </>} />
        </SaleTradeFeed>
        {!supported && <SaleTradePanel sale={sale} />}
      </div>
      {supported && <CoinTradePlacement claim={besideChart ? due : null} resumeWallet sheet={TradeSheet} verdict={<SaleCheckVerdict sale={sale} ticker={ticker} creator={detail.creator?.wallet ?? null} />}
        checks={<><SaleChecks sale={sale} ticker={ticker} creator={detail.creator?.wallet ?? null} /><SaleRewards coinType={sale.sale_token} source={sale} /></>}
        execution={<SaleTradePanel sale={sale} />} symbol={ticker} />}
      <div className={coinStyles.details} id="coin-details" tabIndex={-1}>
        {phone && supported && <SaleRewards coinType={sale.sale_token} source={sale} />}
        <PresaleDetails {...props} claims={due ? null : claims} metadata={details.metadata} />
      </div>
    </div>
    </CoinPositionProvider>
  </div>;
}

function useLinkedSaleTab(trading: boolean): TabKey {
  const activityLink = useSearchParams()?.get("tab") === "activity";
  useEffect(() => {
    if (!activityLink) return;
    document.getElementById(trading ? "coin-details" : "saleTabs")?.scrollIntoView({ block: "start" });
  }, [activityLink, trading]);
  return activityLink ? "activity" : "backers";
}

function SaleAnalytics({ detail, viewerEntry, me, now }: Readonly<{
  detail: SocialPresaleDetail;
  viewerEntry: SocialPresaleViewerEntry | null;
  me: Readonly<{ avatar_url: string | null }> | null;
  now: number;
}>) {
  const phone = usePhoneLayout();
  const viewer = useSocialViewer();
  const [overlays, setOverlays] = useState<ChartOverlays>({ mine: true, following: true, big: true, thesis: false });
  const marks = useMemo<ChartMark[]>(
    () => saleChartMarks({ detail, viewerEntry, overlays, me, viewerCallsign: viewer.callsign }),
    [detail, viewerEntry, overlays, me, viewer.callsign],
  );
  const sale = detail.presale;
  // An open sale's chart runs to the current minute.
  const plotNow = Math.max(useChartClock(60_000, sale.phase === "open") ?? 0, now);
  const hasMomentum = sale.phase === "open" && detail.backers.top.length > 0;
  const hasRaise = detail.raise.points.length > 0;
  if (!hasMomentum && !hasRaise) return null;
  const charts = <>
    {hasRaise ? (
      <section className={SALE_CARD}>
        <div className={cx("sec-title")}>
          <h2>Raise</h2>
          <div aria-label="Show on chart" className={cx("overlays")} role="group">
            {([["mine", "My commits"], ["following", "Following"], ["big", "Big commits"], ["thesis", "Thesis"]] as const).map(([key, label]) => (
              <ButtonBase
                aria-pressed={overlays[key]}
                className={cx(presaleSlots.overlay, overlays[key] && presaleSlots.on)}
                key={key}
                onClick={() => setOverlays((current) => ({ ...current, [key]: !current[key] }))}
                onFocus={(event) => {
                  if (event.currentTarget.matches(":focus-visible")) event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
                }}
              >
                <CheckIcon strong />
                {label}
              </ButtonBase>
            ))}
          </div>
        </div>
        <RaiseChart detail={detail} marks={marks} nowMs={plotNow} overlays={overlays} />
      </section>
    ) : null}
    {hasMomentum ? <Momentum detail={detail} /> : null}
  </>;
  return phone ? (
    <details className={cx("sale-disclosure")}>
      <DisclosureSummary className={cx(presaleSlots.card)}><b>{hasMomentum ? "Raise and momentum" : "Raise history"}</b></DisclosureSummary>
      {charts}
    </details>
  ) : charts;
}

/** Everything the sale page shows in its main column (FEATURE-MAP §10.1–§10.3), as the Sale board (live) or the Coin board (trading) draws it. */
export function SaleView({
  detail,
  viewerEntry,
  nowMs,
  watch,
  commit,
  me,
  tradingClaims,
  ended,
  position,
  timingPending = false,
}: Readonly<{
  timingPending?: boolean;
  tradingClaims?: ReactNode;
  /** The viewer's box once a sale has ended, for widths without the right column. */
  ended?: ReactNode;
  /** The viewer's position read state; it sits in the body so the page keeps the shell's two rows (head, then body beside the column). */
  position?: ReactNode;
  detail: SocialPresaleDetail;
  viewerEntry: SocialPresaleViewerEntry | null;
  nowMs: number;
  watch?: SaleWatch;
  commit?: SaleCommit;
  me?: Readonly<{ avatar_url: string | null }> | null;
}>) {
  const sale = detail.presale;
  // The page's time moves only when an open sale ends (`fundingState` closes it then); the countdowns,
  // "ago" labels and chart read their own clocks. Opening waits for the server's read.
  const now = useBoundaryClock(sale.phase === "open" ? sale.end_ms : null, nowMs);
  const trading = sale.phase === "trading";
  useTabBarAutoHide(!trading);
  const initialTab = useLinkedSaleTab(trading);
  const [tab, setTab] = useState<TabKey>(initialTab);
  const tabBody = useRef<HTMLDivElement>(null);
  useFeedbackReveal(tab, tabBody);
  const [filters, setFilters] = useState({ following: false, big: false });
  useEffect(() => {
    const show = () => {
      setTab("backers");
      setFilters({ following: true, big: false });
      document.getElementById("saleTabs")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    window.addEventListener(SHOW_FOLLOWING_EVENT, show);
    return () => window.removeEventListener(SHOW_FOLLOWING_EVENT, show);
  }, []);
  if (trading) return <CoinOpenedAtProvider key={sale.presale_id}><TradingSale detail={detail} claims={tradingClaims} position={position}
    nowMs={now} viewerEntry={viewerEntry} /></CoinOpenedAtProvider>;
  const seeAll = () => window.dispatchEvent(new Event(SHOW_FOLLOWING_EVENT));
  const hasBackers = detail.backers.top.length > 0;
  const record = (<>
      <SaleAnalytics detail={detail} me={me ?? null} now={now} viewerEntry={viewerEntry} />
      {hasBackers ? (
        <section className={SALE_CARD} id="saleTabs">
          <div className={cx("sec-title")}>
            <Segmented
              id="saleTabList"
              label="Sale details"
              onChange={setTab}
              options={[["backers", "Backers"], ["thesis", "Thesis"], ["activity", "Activity"]] as const}
              size="sm"
              tabs
              value={tab}
            />
          </div>
          <div aria-labelledby="saleTabList" className={cx("tabBody")} id="tabBody" ref={tabBody} role="tabpanel">
            {tab === "thesis" ? <Theses detail={detail} />
              : tab === "activity" ? <ActivityRows detail={detail} now={now} />
                : (
                  <BackersTable
                    detail={detail}
                    entry={viewerEntry}
                    followingOnly={filters.following}
                    now={now}
                    onFilter={(key) => setFilters((current) => ({ ...current, [key]: !current[key] }))}
                    overOneK={filters.big}
                  />
                )}
          </div>
        </section>
      ) : null}
  </>);
  // The Sale board's column: the raise, the paired terms and About.
  const board = (<>
      <RaiseAndPosition detail={detail} ended={ended} now={now} refund={Boolean(viewerEntry?.mine)} timingPending={timingPending} />
      <SaleAccessCard detail={detail} nowMs={now} />
      <TermsCards detail={detail} />
      <AboutCard detail={detail} />
      <FriendsCard detail={detail} entry={viewerEntry} narrow onSeeAll={seeAll} />
      {record}
  </>);
  return (
    <div className={cx("sale-page")} data-sale-page="" data-timed-page="coin" data-shell-aside="wide" onFocusCapture={(event) => {
      const bar = event.currentTarget.querySelector<HTMLElement>(".m-commitbar");
      if (!bar || bar.contains(event.target)) return;
      const boundary = bar.getBoundingClientRect();
      const focused = event.target.getBoundingClientRect();
      if (boundary.height > 0 && focused.bottom > boundary.top && focused.top < boundary.bottom) event.target.scrollIntoView({ block: "center", behavior: "instant" });
    }}>
      {/* The way back and the recent coins share the row above both columns; the buy box starts beside the cover. */}
      <div className={cx("sale-top")}>
        <SaleBackBar listed={false} />
        <RecentCoins coinType={sale.sale_token} quoteType={sale.quote_type} presaleId={sale.presale_id} symbol={sale.symbol} iconUrl={sale.icon_url} />
      </div>
      <div className={cx("sale-main")}>
        <div className={cx("sale-head")}>
          <SaleHead detail={detail} now={now} watch={isTestQuoteType(sale.quote_type) && !watch?.on && !watch?.pending ? undefined : watch} />
        </div>
        <div className={cx("sale-body")} data-sale-content="">
          {position}
          {board}
          <LifecycleBar commit={commit} detail={detail} now={now} />
        </div>
      </div>
    </div>
  );
}
