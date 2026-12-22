"use client";

import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import clsx from "clsx";
import { useCallback, useState, type MouseEvent, type ReactNode } from "react";

import { dollarsText, opensAt, qty, quoteOf, readsInCoin } from "@blast/core/web/format.ts";
import { atLeastPow10, exactAtoms, exactNumber, groupedExact, shortFloorExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { claimDone } from "#web/components/social/claim/claim-projection.ts";
import { saleClaimTarget, type ClaimPath } from "#web/components/social/claim/claims.ts";
import { NO_CLAIMS } from "#web/components/social/claim/claim-runner.ts";
import type { Claims } from "#web/components/social/claim/use-claims.tsx";
import type { CommitKit } from "#web/components/social/commit/commit-kit.ts";
import { InlineCommit } from "#web/components/social/commit/InlineCommit.tsx";
import { useCommitKit, useSaleCommit, useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";
import { useSignInGate } from "#web/components/social/SignInGate.tsx";
import { useBoundaryClock } from "#web/components/social/use-boundary-clock.ts";
import { useViewerFollow, useViewerStateStore } from "#web/components/social/ViewerState.tsx";
import type { SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";

import { ClaimButton, usePresaleClaims } from "#web/components/social/claim/ClaimButton.tsx";
import { CspStyles } from "./csp-style";
import { cx, presaleSlots } from "./cx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { presaleDetailQuery } from "#web/components/social/queries.ts";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { hasOverflowClaim, overflowRefund, owedToAnotherWallet } from "./sale-claim-eligibility.ts";
import { heldTargetOfSale } from "./held-target";
import { BellIcon } from "./PresaleIcons";
import { SaleAccessContent, SignInToCheck } from "./SaleAccess";
import type { SaleAccess } from "./sale-access";
import { useSaleAccess } from "./use-sale-access";
import { claimableTokenText, fundingState, n, saleMoney } from "@blast/core/modules/presale/presentation.ts";
import { useSaleDetail, useViewerPresalesRead } from "./presales-client";
import { BlastButton, FriendsCard, SHOW_FOLLOWING_EVENT, type SaleCommit } from "./SaleView";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SaleTransition } from "./SaleTransition";
import { CreatorStepCard } from "#web/components/blast-ui/blocks/launch/CreatorStepCard.tsx";
import { presalePreviewUrl } from "#web/modules/presale/share/metadata.ts";
import { creatorNextStep } from "./creator-next-step.tsx";
import { useSaleDetails } from "./SaleDetails";
import { shareSale } from "./share-sale.ts";

/** The right column's box, on Home's card surface. */
const SIDE_BOX = clsx(cx("card side-box"), fade.surface);

/** Tokens a commitment buys at the presale price after the oversubscription refund, as whole tokens (both in the sale's coin). */
function tokensFor(committed: number, fill: number, presalePrice: number | null): number | null {
  return presalePrice && presalePrice > 0 ? Math.round((committed * fill) / presalePrice) : null;
}

function QuoteAmount({ sale, atoms, prominent = false }: Readonly<{
  sale: SocialPresaleDetail["presale"];
  atoms: string | bigint;
  prominent?: boolean;
}>) {
  const amount = exactAtoms(atoms, sale.quote_decimals);
  if (!amount) return "Unavailable";
  const value = groupedExact(amount, amount.scale);
  const coinAmount = <CoinAmount amount={value} coinType={sale.quote_type} symbol={sale.quote_symbol} />;
  return prominent ? <AmountFit value={`${value} ${sale.quote_symbol}`}>{coinAmount}</AmountFit> : coinAmount;
}

function SaleTokenAmount({ sale, amount }: Readonly<{ sale: SocialPresaleDetail["presale"]; amount: string }>) {
  return <CoinAmount amount={amount} coinType={sale.coin_type} iconUrl={sale.icon_url} symbol={sale.symbol} />;
}

function NotifyMe({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const sale = detail.presale;
  const gate = useSignInGate();
  const store = useViewerStateStore();
  const toast = useToast();
  const target = { kind: "presale", presale_id: sale.presale_id } as const;
  const on = useViewerFollow(target) === true;
  return (
    <ButtonBase
      aria-pressed={on}
      className={cx(presaleSlots.largeNotify, on && presaleSlots.on)}
      disabled={gate.sessionPending}
      onClick={async (event: MouseEvent) => {
        if (!gate.signedIn) {
          gate.openSignIn(event);
          if (!event.defaultPrevented) window.location.assign(gate.signInHref);
          return;
        }
        if (!store) return;
        // Shown at once; a refusal puts the button back.
        const result = await store.setFollowing(target, !on);
        if (result.status !== "ok") toast("That didn't save", { sub: "Nothing changed. Try again in a moment." });
      }}
    >
      <BellIcon />
      {on ? "You’ll be notified" : "Notify me"}
    </ButtonBase>
  );
}

/**
 * The sale's side box (FEATURE-MAP §10.4) for its phase: Blast in (open; the
 * commit panel itself under the commit host, OA-43), the opening countdown (upcoming), the funded split, the viewer's tokens or
 * the price (trading), or the refund (cancelled).
 */
/** Use the same units for the commitment and price when estimating token allocations. */
function sideMoney(sale: SocialPresaleDetail["presale"], mine: SocialPresaleViewerEntry["mine"] | null) {
  const coin = readsInCoin(quoteOf(sale));
  const inCoin = (usdValue: string | null | undefined, atoms: string | null | undefined) => (coin ? n(atoms) / 10 ** sale.quote_decimals : n(usdValue));
  const price = coin ? sale.presale_price_quote : sale.presale_price_usd;
  return {
    inCoin,
    committed: inCoin(mine?.commitment_usd, mine?.commitment_atoms),
    /** The refund as its toast says it, the gate's `usd(amt, 2)` (P-16): `$250.00 refund claimed`. */
    refundToastText: saleMoney(sale, mine?.commitment_usd, mine?.commitment_atoms, 2),
    presalePrice: price === null ? null : n(price),
  };
}

function useSideBoxContext({
  detail,
  entry,
  now,
  commit,
  kit = null,
  onCommitted,
  claims = NO_CLAIMS,
  position = "ready",
}: Readonly<{
  detail: SocialPresaleDetail;
  entry: SocialPresaleViewerEntry | null;
  /** The read behind `entry`: an ended sale says the viewer has no commitment only once it has answered. */
  position?: ReturnType<typeof useViewerPresalesRead>["status"];
  now: number;
  commit?: SaleCommit;
  /** The commit host's kit: with it, an open sale's box draws the commit panel inline (OA-43). */
  kit?: CommitKit | null;
  /** A blast from the inline panel landed: the page reads the viewer's position again. */
  onCommitted?: () => void;
  claims?: SaleClaims;
}>) {
  const gate = useSignInGate();
  const sale = detail.presale;
  const mine = gate.signedIn ? entry?.mine ?? null : null;
  const money = sideMoney(sale, mine);
  const noteId = `commit-note-${sale.presale_id.slice(-6)}`;
  return { detail, sale, mine, gate, position, now, commit, kit, onCommitted, claims, noteId, ...money };
}

type SideBoxContext = ReturnType<typeof useSideBoxContext>;
/** The page's claims, with the viewer's wallet read when it can fail. */
type SaleClaims = Claims & Partial<Pick<ReturnType<typeof usePresaleClaims>, "retryWallet" | "walletRetrying">>;

/** An ended sale without a commitment to show: the viewer has none, has yet to sign in, or it could not be read. */
function NoCommitmentBox({ gate, position }: Pick<SideBoxContext, "gate" | "position">) {
  const ready = !gate.sessionPending && position === "ready";
  if (!gate.signedIn && !gate.sessionPending) return (
    <div className={SIDE_BOX}>
      <div className={cx("side-h")}><h2>Did you back this sale?</h2></div>
      <SignInToCheck primary />
    </div>
  );
  // The main column owns the failed read's alert and its one Try again.
  if (position === "error") return <div className={SIDE_BOX}><p className={cx("plain flush")}>Your commitment is unavailable.</p></div>;
  return (
    <div aria-busy={!ready || undefined} className={SIDE_BOX}>
      <p className={cx("plain flush")} role="status">{ready ? "You didn’t back this sale." : <SkeletonText>You didn’t back this sale.</SkeletonText>}</p>
    </div>
  );
}

function CommitSideBox({ detail, sale, mine, gate, position, noteId, now, commit, kit, onCommitted }: SideBoxContext) {
  const funding = fundingState(detail, now);
  const blastIn = (
    <>
      <BlastButton
        commit={commit}
        describedBy={noteId}
        gate={gate}
        held={heldTargetOfSale(sale)}
        label={`Commit ${sale.quote_symbol}`}
        large
        presaleId={sale.presale_id}
      />
      {gate.signedIn && !commit ? (
        <p className={cx("side-note-muted")} id={noteId}>Commits open here once the sale contract is live on Sui.</p>
      ) : null}
    </>
  );
  // The main card says a sale has closed and what happens next: the box then holds only the viewer's commitment.
  if (!funding.open) return mine ? (
    <div className={SIDE_BOX}>
      <div className={cx("side-h")}><h2>You committed</h2></div>
      <div className={cx("cd-big num")}><QuoteAmount atoms={mine.commitment_atoms} prominent sale={sale} /></div>
    </div>
  ) : <NoCommitmentBox gate={gate} position={position} />;
  // The Sale board's ticket: the commit panel, which starts at its amount; the time left is the main card's.
  return (
    <div className={SIDE_BOX}>
      <h2 className="sr-only">Commit {sale.quote_symbol}</h2>
      {/* OA-43: signed in under the commit host, the box is the commit panel itself (the dialog's, the same flow);
          a visitor gets "Sign in to blast in", and the button stays until the panel's first quote answers. */}
      {kit ? <InlineCommit fallback={blastIn} key={sale.presale_id} kit={kit} onCommitted={onCommitted} presaleId={sale.presale_id} /> : blastIn}
      {mine ? <div className={cx("side-pos")}>You&apos;ve committed <b><QuoteAmount atoms={mine.commitment_atoms} sale={sale} /></b></div> : null}
    </div>
  );
}

/** When a listed or open-sale viewer can buy; the countdown itself is the main card's. */
function opensNote(access: SaleAccess, startMs: number): string | null {
  if (access.kind !== "listed" && access.kind !== "open") return null;
  return opensAt(startMs) === null ? "You can buy once the creator opens the sale." : "You can buy when the sale opens.";
}

function PendingSideBox({ sale, detail }: SideBoxContext) {
  // The main card carries the opening time; the box says whether, and how much, the viewer can buy.
  const { access, retry, retrying } = useSaleAccess(detail);
  const note = opensNote(access, sale.start_ms);
  return (
    <div className={SIDE_BOX}>
      <h2 className="sr-only">Your access</h2>
      <SaleAccessContent access={access} detail={detail} retry={retry} retrying={retrying} />
      {note ? <p className={cx("access-note")}>{note}</p> : null}
      {access.kind === "signed_out" ? <SignInToCheck primary /> : <NotifyMe detail={detail} />}
    </div>
  );
}

function TradingSideBox(context: SideBoxContext) {
  if (!context.mine) return null;
  if (context.detail.terms?.buyer_vesting || context.mine.buyer_vesting) return <BuyerVestingHolding {...context} />;
  return <WalletTokenHolding {...context} />;
}

function compactTokens(value: Exact) {
  if (atLeastPow10(value, 3)) return shortFloorExact(value);
  if (value.n > 0n && !atLeastPow10(value, -2)) return "<0.01";
  return groupedExact(value, Math.min(2, value.scale), "floor");
}

function WalletTokenHolding({ sale, mine, inCoin, committed, presalePrice, claims, refundToastText }: SideBoxContext) {
  if (!mine) return null;
  const refund = inCoin(mine.refund_usd, mine.refund_atoms);
  const indexedTokens = mine.claimed ? mine.claimed_tokens : mine.claimable_tokens;
  const tokens = indexedTokens == null ? tokensFor(committed - refund, 1, presalePrice) : n(indexedTokens) / 10 ** sale.sale_decimals;
  const exactTokens = exactAtoms(indexedTokens, sale.sale_decimals);
  const allocation = exactTokens ?? (tokens === null ? null : exactNumber(tokens));
  const value = sale.price_usd !== null && tokens !== null ? dollarsText(tokens * n(sale.price_usd)) : null;
  const amount = <AllocationAmount amount={allocation} exact={exactTokens !== null} sale={sale} />;
  if (owedToAnotherWallet(sale, mine)) return <OtherWalletBox />;
  if (mine.claimed || mine.claimable_tokens === "0") return <ClaimedTokens claims={claims} sale={sale} mine={mine} amount={amount} value={value} />;
  return (
    <ClaimBox amount={amount} claims={claims} label="Claim tokens" note={dueNote(value, hasOverflowClaim(sale, mine))} sale={sale}
      target={saleClaimTarget("claim_tokens", sale, refundToastText, claimableTokenText(sale, mine))} title="Ready to claim" />
  );
}

type Mine = NonNullable<SocialPresaleViewerEntry["mine"]>;

/** What the tokens are worth, and that an oversubscribed sale's refund arrives in the same claim. */
function dueNote(first: string | null, refund: boolean): string | null {
  if (!refund) return first;
  return first === null ? "Refund included" : `${first} · Refund included`;
}

/** The allocation once claimed, or with no tokens in it: then only an overflow refund can be left. */
function ClaimedTokens({ sale, mine, claims, amount, value }: Readonly<{
  sale: SocialPresaleDetail["presale"]; mine: Mine; claims: SaleClaims; amount: ReactNode; value: string | null;
}>) {
  if (!mine.claimed && hasOverflowClaim(sale, mine)) return <OverflowRefundDue claims={claims} sale={sale} />;
  return (
    <div className={SIDE_BOX}>
      <dl className={cx("kv")}>
        <div><dt>Allocation</dt><dd className="num">{amount}</dd></div>
        {value === null ? null : <div><dt>Current value</dt><dd className="num">{value}</dd></div>}
      </dl>
      {mine.claimed ? <p className={cx("plain side-note")}>Presale tokens claimed.</p> : null}
    </div>
  );
}

/** What a launched sale still owes the viewer, with its one action on the same line. A claim that completes in place is announced. */
function DueBox({ title, amount, note, children }: Readonly<{ title: string; amount?: ReactNode; note?: ReactNode; children?: ReactNode }>) {
  return (
    <section aria-label={title} className={clsx(SIDE_BOX, cx("due-box"))}>
      <div className={cx("due-what")} role="status">
        <h2>{title}</h2>
        {amount ? <b className="num">{amount}</b> : null}
        {note ? <span className="num">{note}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** A claim to make now, or its confirmation until the position is read again. */
function ClaimBox({ claims, sale, label, target, title, amount, note }: Readonly<{
  claims: SaleClaims; sale: SocialPresaleDetail["presale"]; label: string; target: ReturnType<typeof saleClaimTarget>;
  title: string; amount?: ReactNode; note?: ReactNode;
}>) {
  if (claimDone(claims, sale.presale_id, "claim_tokens")) return <DueBox amount={amount} note="Updating balances" title="Claim confirmed" />;
  return <DueBox amount={amount} note={note} title={title}><SaleClaimButton claims={claims} label={label} target={target} /></DueBox>;
}

/** The claim's button, or a way to read the viewer's wallet again when that failed. */
function SaleClaimButton(props: Omit<Parameters<typeof ClaimButton>[0], "claims"> & Readonly<{ claims: SaleClaims }>) {
  const { retryWallet, walletRetrying } = props.claims;
  // While the wallet loads, the button holds its place.
  if (!retryWallet) return <ClaimButton keepVisible={props.claims.available} {...props} />;
  return (
    <>
      <KitButton loading={walletRetrying === true} loadingLabel="Loading your wallet" onClick={retryWallet} size="lg">Try again</KitButton>
      <p className={cx("plain flush")} role="alert">Your wallet didn’t load.</p>
    </>
  );
}

/** A zero token allocation can still leave quote to claim on a migrated sale. */
function OverflowRefundDue({ sale, claims }: Readonly<{ sale: SocialPresaleDetail["presale"]; claims: SaleClaims }>) {
  const target = { ...saleClaimTarget("claim_tokens", sale, ""), done: { title: "Refund claimed", sub: `${sale.name} · now in your wallet` } };
  return <ClaimBox claims={claims} label="Claim refund" sale={sale} target={target} title="Your refund is ready" />;
}

function OtherWalletBox() {
  return <div className={SIDE_BOX}><p className={cx("plain flush")}>Another linked wallet still has a claim here. Switch to it to claim.</p></div>;
}

function BuyerVestingHolding({ sale, mine, claims, refundToastText }: SideBoxContext) {
  if (!mine) return null;
  const other = owedToAnotherWallet(sale, mine) ? <OtherWalletBox /> : null;
  if (mine.buyer_vesting) return <><VestingSchedule sale={sale} vesting={mine.buyer_vesting} />{other}</>;
  if (other) return other;
  // A claim that held no tokens starts no schedule.
  if (mine.claimed && mine.claimed_tokens === "0") return <div className={SIDE_BOX}><p className={cx("plain flush")}>Refund claimed.</p></div>;
  if (mine.claim_wallet_claimed ?? mine.claimed) return <div className={SIDE_BOX}><p className={cx("plain flush")} role="status">Your vesting has started. Its balances are updating.</p></div>;
  if (mine.claimable_tokens === "0") return hasOverflowClaim(sale, mine) ? <OverflowRefundDue claims={claims} sale={sale} /> : null;
  if (mine.claimable_tokens == null) return <div className={SIDE_BOX}><p className={cx("plain flush")}>Your vesting amount is unavailable.</p></div>;
  return (
    <ClaimBox amount={<AllocationAmount amount={exactAtoms(mine.claimable_tokens, sale.sale_decimals)} sale={sale} />} claims={claims} label="Start vesting"
      note={dueNote("Claiming starts your vesting", hasOverflowClaim(sale, mine))} sale={sale}
      target={saleClaimTarget("claim_tokens", sale, refundToastText, claimableTokenText(sale, mine), true)} title="Ready to vest" />
  );
}

/** A started schedule: what is left in it and the way to claim what has unlocked. */
function VestingSchedule({ sale, vesting }: Readonly<{ sale: SocialPresaleDetail["presale"]; vesting: NonNullable<Mine["buyer_vesting"]> }>) {
  const href = vestingPath(vesting.schedule_id);
  const claimed = <AllocationAmount amount={exactAtoms(vesting.claimed, sale.sale_decimals)} label="claimed tokens" sale={sale} />;
  if (vesting.remaining === "0") {
    return <DueBox amount={claimed} title="Vesting complete"><KitButtonLink href={href}>View schedule</KitButtonLink></DueBox>;
  }
  return (
    <DueBox amount={<AllocationAmount amount={exactAtoms(vesting.remaining, sale.sale_decimals)} label="vesting tokens" sale={sale} />} note={<>{claimed} claimed</>} title="Still vesting">
      <KitButtonLink href={href} size="lg" variant="primary">View vesting</KitButtonLink>
    </DueBox>
  );
}

/** Short on screen; an amount read from the chain copies in full, an estimate does not. */
function AllocationAmount({ sale, amount, exact = true, label = "allocation" }: Readonly<{
  sale: SocialPresaleDetail["presale"]; amount: Exact | null; exact?: boolean; label?: string;
}>) {
  if (amount === null) return "Unavailable";
  const short = <SaleTokenAmount amount={compactTokens(amount)} sale={sale} />;
  return exact ? <CopyValue label={label} value={`${groupedExact(amount, amount.scale)} ${sale.symbol}`}>{short}</CopyValue> : short;
}

/**
 * How much of a commitment buys tokens, from the amounts the refund uses. The percentage rounds down to a tenth, so a
 * sale just over its target never promises the whole amount beside a refund; null when nothing comes back.
 */
function allocationShare(sale: SocialPresaleDetail["presale"]): Readonly<{ fill: number; share: string | null }> {
  const raised = BigInt(sale.raised_atoms);
  const target = BigInt(sale.target_atoms);
  if (raised <= target) return { fill: 1, share: null };
  const tenths = Number((target * 1000n) / raised);
  return { fill: Number(target) / Number(raised), share: tenths === 0 ? "<0.1%" : `${tenths / 10}%` };
}

function FundedSideBox({ sale, mine, committed, presalePrice }: SideBoxContext) {
  const { fill, share } = allocationShare(sale);
  const tokens = mine ? tokensFor(committed, fill, presalePrice) : null;
  return (
    <div className={SIDE_BOX}>
      <div className={cx("side-h")}><h2>Allocation</h2></div>
      <p className={cx("plain flush")}>
        {share === null ? "Everyone gets tokens for their full amount." : `Everyone gets ${share} of their amount in tokens and the rest back.`}
      </p>
      {mine ? (
        <dl className={cx("terms")}>
          <div><dt>You committed</dt><dd className={cx("num")}><QuoteAmount atoms={mine.commitment_atoms} sale={sale} /></dd></div>
          {tokens !== null ? <div><dt>Estimated tokens</dt><dd className={cx("num")}><SaleTokenAmount amount={qty(tokens)} sale={sale} /></dd></div> : null}
          <div><dt>Estimated refund</dt><dd className={cx("num")}><QuoteAmount atoms={overflowRefund(sale, mine.commitment_atoms)} sale={sale} /></dd></div>
        </dl>
      ) : null}
    </div>
  );
}

function CancelledSideBox(context: SideBoxContext) {
  const { sale, mine, gate, position } = context;
  if (!mine) return <NoCommitmentBox gate={gate} position={position} />;
  if (mine.claim_wallet_participated !== false) return <RefundBox {...context} mine={mine} />;
  // Other linked wallets backed it. What is left there is theirs to show, so an amount appears only once all of it is back.
  return (
    <div className={SIDE_BOX}>
      <div className={cx("side-h")}><h2>{mine.claimed ? "Refunded" : "Your refund"}</h2></div>
      {mine.claimed
        ? <div className={cx("cd-big num")}><QuoteAmount atoms={mine.commitment_atoms} prominent sale={sale} /></div>
        : <p className={cx("plain flush")}>Another linked wallet backed this sale. Use that wallet to claim the refund.</p>}
    </div>
  );
}

/** The refund of the wallet that claims it, never the linked wallets' sum. */
function RefundBox({ sale, mine, claims, noteId }: Pick<SideBoxContext, "sale" | "claims" | "noteId"> & Readonly<{ mine: NonNullable<SideBoxContext["mine"]> }>) {
  const atoms = mine.claim_wallet_commitment_atoms ?? mine.commitment_atoms;
  const refunded = (mine.claim_wallet_claimed ?? mine.claimed) || claimDone(claims, sale.presale_id, "claim_refund");
  // A USDC sale's dollars are its whole coins; every other sale reads its atoms.
  const refund = saleMoney(sale, String(n(atoms) / 10 ** sale.quote_decimals), atoms, 2);
  return (
    <div className={SIDE_BOX}>
      <div className={cx("side-h")}><h2>{refunded ? "Refunded" : "Your refund"}</h2></div>
      <div className={cx("cd-big num")}><QuoteAmount atoms={atoms} prominent sale={sale} /></div>
      {!refunded ? <>
        <SaleClaimButton claims={claims} describedBy={claims.available ? undefined : noteId} keepVisible label="Claim refund" target={saleClaimTarget("claim_refund", sale, refund)} />
        {claims.available ? null : <p className={cx("side-note-muted")} id={noteId}>Refunds are claimed here once the sale contract is live on Sui.</p>}
      </> : null}
      {mine.claim_wallet_claimed && !mine.claimed ? <p className={cx("plain flush")}>Another linked wallet still has a refund here. Switch to it to claim.</p> : null}
    </div>
  );
}

export function SideBox(props: Parameters<typeof useSideBoxContext>[0]) {
  const context = useSideBoxContext(props);
  switch (context.sale.phase) {
    case "open":
    case "closed":
      return <CommitSideBox {...context} />;
    case "pending":
      return <PendingSideBox {...context} />;
    case "trading":
      return <TradingSideBox {...context} />;
    case "funded":
      return <FundedSideBox {...context} />;
    default:
      return <CancelledSideBox {...context} />;
  }
}

/** The sale page's right column (≥1220): the side box and "People you follow". */
export function SaleAside({
  detail: served,
  nowMs,
  commit,
  claim,
  kit,
  compact = false,
}: Readonly<{
  detail: SocialPresaleDetail;
  compact?: boolean;
  nowMs: number;
  commit?: SaleCommit;
  /** The claim transaction (R3-63); by default the shell's, which exists only with a mainnet deployment and a signed-in viewer. */
  claim?: ClaimPath;
  /** The commit host's kit (OA-43's inline panel); by default the shell's. `null`: none (the box keeps its "Blast in" button). */
  kit?: CommitKit | null;
}>) {
  // The main column's read (one shared query): a commit or the sale's close moves the box too.
  const detail = useSaleDetail(served, nowMs);
  // The box changes with the clock only when an open sale ends; opening waits for the server's read.
  const now = useBoundaryClock(detail.presale.phase === "open" ? detail.presale.end_ms : null, nowMs);
  // A claim's answer, confirmed or refused, reads the viewer's position again (`reads`).
  const [reads, setReads] = useState(0);
  const viewer = useViewerPresalesRead([detail.presale.presale_id], reads);
  const entry = viewer.data?.[detail.presale.presale_id] ?? null;
  // Under the shell's commit dialog, "Blast in" opens it (UI-09/10's hand-off).
  const hostCommit = useSaleCommit();
  const hostClaim = useShellClaimPath();
  const hostKit = useCommitKit();
  const queries = useAppQueryClient();
  const reread = useCallback(() => { setReads((count) => count + 1); void queries.invalidateQueries({ queryKey: presaleDetailQuery(detail.presale.presale_id).queryKey }); }, [queries, detail.presale.presale_id]);
  const claims = usePresaleClaims(claim ?? hostClaim, { onSettled: reread });
  // The creator (the cap holder, from the details read) sees their stage and next step first.
  const { editable, metadata } = useSaleDetails(detail.presale);
  const toast = useToast();
  const step = editable ? creatorNextStep(detail, now) : null;
  if (!compact && detail.presale.phase === "trading") return null;
  return (
    <>
      <CspStyles />
      {step ? <CreatorStepCard
        onShare={step.share ? () => void shareSale(presalePreviewUrl({ ...detail.presale, metadata }), detail.presale.name, toast) : undefined}
        stage={step.title}
        tone={step.tone}
      >{step.say}</CreatorStepCard> : null}
      <SaleTransition aside sale={detail.presale}>
        <SideBox
          claims={claims}
          commit={commit ?? hostCommit}
          detail={detail}
          entry={entry}
          kit={kit === undefined ? hostKit : kit}
          now={now}
          onCommitted={() => setReads((count) => count + 1)}
          position={viewer.data && viewer.status === "error" ? "ready" : viewer.status}
        />
      </SaleTransition>
      {compact ? null : <FriendsCard detail={detail} entry={entry} onSeeAll={() => window.dispatchEvent(new Event(SHOW_FOLLOWING_EVENT))} />}
    </>
  );
}
