"use client";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import clsx from "clsx";
import { useCallback, useState, type ReactNode } from "react";

import { NOT_OPEN_YET, atomsValue, dollarsText, quoteOf, readsInCoin } from "@blast/core/web/format.ts";
import { atLeastPow10, exactAtoms, exactNumber, groupedExact, shortFloorExact, type Exact } from "@blast/core/lib/exact-amount.ts";
import { FactRows } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { claimDone } from "#web/components/social/claim/claim-projection.ts";
import { saleClaimTarget, type ClaimPath } from "#web/components/social/claim/claims.ts";
import { NO_CLAIMS } from "#web/components/social/claim/claim-runner.ts";
import type { Claims } from "#web/components/social/claim/use-claims.tsx";
import type { CommitKit } from "#web/components/social/commit/commit-kit.ts";
import { CommitFormLoading } from "#web/components/social/commit/CommitFormParts.tsx";
import { InlineCommit } from "#web/components/social/commit/InlineCommit.tsx";
import { commitSaleOf } from "#web/components/social/commit/commit-view.ts";
import { HeldCommitment } from "#web/components/social/commit/HeldCommitment.tsx";
import { heldRows, moneyNote, saleCoin } from "#web/components/social/commit/presale-rows.tsx";
import { useCommitKit, useShellClaimPath } from "#web/components/social/feed-ui/shell-bridge.tsx";
import { useOpenSignIn, useSignInGate } from "#web/components/social/SignInGate.tsx";
import { useBoundaryClock } from "#web/components/social/use-boundary-clock.ts";
import type { SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";

import { ClaimButton, usePresaleClaims } from "#web/components/social/claim/ClaimButton.tsx";
import { CspStyles } from "./csp-style";
import { cx } from "./cx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { presaleDetailQuery } from "#web/components/social/queries.ts";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import { hasOverflowClaim, overflowRefund, owedToAnotherWallet } from "./sale-claim-eligibility.ts";
import { readAfterEnd } from "./sale-screen.ts";
import { useLockedBlock, useSaleScreen } from "./use-sale-screen";
import { claimableTokenText, fundingState, n, saleMoney } from "@blast/core/modules/presale/presentation.ts";
import { useSaleDetail, useViewerPresalesRead } from "./presales-client";
import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import { SaleTransition } from "./SaleTransition";

/** The right column’s box. It holds the main button, so it keeps one fill. */
const SIDE_BOX = clsx(cx("card side-box"), fade.surface, fade.solid);

const coinOf = (sale: SocialPresaleDetail["presale"]) => sale.symbol.replace(/^\$/, "");

/** Money on its way back, as its button says it: cents and no more, never rounded up; under a cent, all of it. */
function backText(sale: SocialPresaleDetail["presale"], atoms: string | bigint): string | null {
  const amount = exactAtoms(atoms, sale.quote_decimals);
  return amount && `${groupedExact(amount, atLeastPow10(amount, -2) ? Math.min(2, amount.scale) : amount.scale, "floor")} ${sale.quote_symbol}`;
}

/** "Claim 100 USDC back". */
const claimBack = (sale: SocialPresaleDetail["presale"], atoms: string | bigint) => `Claim ${backText(sale, atoms) ?? "your money"} back`;

/** Tokens a commitment buys at the presale price after the oversubscription refund, as whole tokens (both in the sale's coin). */
function tokensFor(committed: number, fill: number, presalePrice: number | null): number | null {
  return presalePrice && presalePrice > 0 ? Math.round((committed * fill) / presalePrice) : null;
}

function QuoteAmount({ sale, atoms }: Readonly<{
  sale: SocialPresaleDetail["presale"];
  atoms: string | bigint;
}>) {
  const amount = exactAtoms(atoms, sale.quote_decimals);
  if (!amount) return "Couldn’t load";
  return <CoinAmount amount={groupedExact(amount, amount.scale)} coinType={sale.quote_type} symbol={sale.quote_symbol} />;
}

function SaleTokenAmount({ sale, amount }: Readonly<{ sale: SocialPresaleDetail["presale"]; amount: string }>) {
  return <CoinAmount amount={amount} coinType={sale.coin_type} iconUrl={sale.icon_url} symbol={sale.symbol} />;
}

/** Use the same units for the commitment and price when estimating token allocations. */
function sideMoney(sale: SocialPresaleDetail["presale"], mine: SocialPresaleViewerEntry["mine"] | null) {
  const coin = readsInCoin(quoteOf(sale));
  // Without its dollars yet (a buy that just went in), a dollar sale reads its atoms too: they are the dollars.
  const inCoin = (usdValue: string | null | undefined, atoms: string | null | undefined) => (coin || usdValue == null ? n(atoms) / 10 ** sale.quote_decimals : n(usdValue));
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
  kit = null,
  claims = NO_CLAIMS,
  position = "ready",
}: Readonly<{
  detail: SocialPresaleDetail;
  entry: SocialPresaleViewerEntry | null;
  /** The read behind `entry`: an ended sale says the viewer has no commitment only once it has answered. */
  position?: ReturnType<typeof useViewerPresalesRead>["status"];
  now: number;
  /** The commit host's kit: with it, an open sale's box draws the commit panel inline (OA-43). */
  kit?: CommitKit | null;
  claims?: SaleClaims;
}>) {
  const gate = useSignInGate();
  const sale = detail.presale;
  const mine = gate.signedIn ? entry?.mine ?? null : null;
  const money = sideMoney(sale, mine);
  const noteId = `commit-note-${sale.presale_id.slice(-6)}`;
  return { detail, entry, sale, mine, gate, position, now, kit, claims, noteId, ...money };
}

type SideBoxContext = ReturnType<typeof useSideBoxContext>;
/** The page's claims, with the viewer's wallet read when it can fail. */
type SaleClaims = Claims & Partial<Pick<ReturnType<typeof usePresaleClaims>, "retryWallet" | "walletRetrying">>;

/** The signed-out visitor's way to the answer: the box's one main button. */
function SignInToCheck() {
  return <KitButton block onClick={useOpenSignIn()} size="xl" variant="primary">Sign in to check</KitButton>;
}

/** Whether the viewer has put anything in is still being read. */
const positionPending = ({ gate, position }: Pick<SideBoxContext, "gate" | "position">) => gate.sessionPending || (gate.signedIn && position === "loading");

/** An ended sale without a commitment to show: the viewer has none, has yet to sign in, or it could not be read. As tall as the button a backer gets here. */
function NoCommitmentBox({ gate, position }: Pick<SideBoxContext, "gate" | "position">) {
  const ready = !positionPending({ gate, position });
  if (!gate.signedIn && !gate.sessionPending) return (
    <div className={SIDE_BOX}>
      <div className={cx("side-h")}><h2>Did you buy?</h2></div>
      <SignInToCheck />
    </div>
  );
  // The main column owns the failed read's alert and its one Try again.
  if (position === "error") return <div className={SIDE_BOX}><p className={cx("plain flush")}>What you put in couldn’t load.</p></div>;
  return (
    <div aria-busy={!ready || undefined} className={SIDE_BOX}>
      <p className={cx("plain flush one-line")} role="status">{ready ? "You didn’t buy in this sale." : <SkeletonText>You didn’t buy in this sale.</SkeletonText>}</p>
    </div>
  );
}

function CommitSideBox({ detail, sale, mine, gate, position, now, kit }: SideBoxContext) {
  const funding = fundingState(detail, now);
  if (!funding.open) return <EndedSideBox detail={detail} gate={gate} mine={mine} position={position} />;
  const own = mine && ownCommitted(detail, mine);
  const held = own && <HeldCommitment {...own} />;
  const loading = <CommitFormLoading coin={saleCoin(detail)} held={held} note={moneyNote(detail.terms?.buyer_vesting)} quoteCoin={sale.quote_symbol} quoteType={sale.quote_type} />;
  return (
    <div className={SIDE_BOX}>
      <h2 className="sr-only">Buy {sale.symbol}</h2>
      {/* OA-43: the box is the commit panel itself, the dialog's, with the same flow. While the sale is read it stands there as tall as it will be. */}
      {kit ? <InlineCommit fallback={loading} held={held} key={sale.presale_id} kit={kit} presaleId={sale.presale_id} /> : loading}
    </div>
  );
}

/** The viewer's commitment as its rows read it, from all their linked wallets. Null for a sale that cannot be read. */
function ownCommitted(detail: SocialPresaleDetail, mine: Mine): Parameters<typeof heldRows>[0] | null {
  const sale = commitSaleOf(detail, { suiUsd: null });
  const committed = atomsValue(mine.commitment_atoms, detail.presale.quote_decimals);
  return sale && committed ? { detail, sale, committed } : null;
}

/** A backer's rows while they are read, so what stands under them keeps its place. */
function EndedLoading({ symbol, over }: Readonly<{ symbol: string; over: boolean }>) {
  const labels = ["You put in", "You get", "Tokens unlock", ...(over ? ["Comes back"] : [])];
  return <div aria-busy className={SIDE_BOX}><FactRows rows={labels.map((label) => ({ label, value: <SkeletonText>000,000 {symbol}</SkeletonText> }))} /></div>;
}

const ZERO_ATOMS = 0n;

/** An ended sale, while it settles and while Blast launches it: what the viewer put in, what that gets and what comes back. */
function EndedSideBox({ detail, mine, gate, position }: Pick<SideBoxContext, "detail" | "mine" | "gate" | "position">) {
  const sale = detail.presale;
  if (!mine) return positionPending({ gate, position }) ? <EndedLoading over={BigInt(sale.raised_atoms) > BigInt(sale.target_atoms)} symbol={sale.symbol} /> : <NoCommitmentBox gate={gate} position={position} />;
  const own = ownCommitted(detail, mine);
  const back = overflowRefund(sale, mine.commitment_atoms);
  return (
    <div className={SIDE_BOX}>
      <FactRows rows={[
        { label: "You put in", total: true, value: <QuoteAmount atoms={mine.commitment_atoms} sale={sale} /> },
        ...(own ? heldRows({ ...own, ended: readAfterEnd(detail) }) : []),
        ...(back > ZERO_ATOMS ? [{ label: "Comes back", value: <QuoteAmount atoms={back} sale={sale} /> }] : []),
      ]} />
    </div>
  );
}

/** Before a sale opens: the form as it will be, and on its button when it opens or why this viewer cannot buy. */
function PendingSideBox({ sale, detail, entry, now }: SideBoxContext) {
  const { screen: { action } } = useSaleScreen(detail, now, entry);
  const block = useLockedBlock(action && action.kind !== "buy" ? action.words : NOT_OPEN_YET, now);
  return (
    <div className={SIDE_BOX}>
      <h2 className="sr-only">Buy {sale.symbol}</h2>
      <CommitFormLoading block={block} coin={saleCoin(detail)} note={moneyNote(detail.terms?.buyer_vesting)} quoteCoin={sale.quote_symbol} quoteType={sale.quote_type} />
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
    <ClaimBox amount={amount} claims={claims} label={allocation ? `Claim ${compactTokens(allocation)} ${coinOf(sale)}` : "Claim tokens"} note={dueNote(value, hasOverflowClaim(sale, mine))} sale={sale}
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
  if (!mine.claimed && hasOverflowClaim(sale, mine)) return <OverflowRefundDue claims={claims} mine={mine} sale={sale} />;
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
  // The button names what it pays.
  return <DueBox amount={label.startsWith("Claim ") ? null : amount} note={note} title={title}><SaleClaimButton claims={claims} label={label} target={target} /></DueBox>;
}

/** The claim's button, or a way to read the viewer's wallet again when that failed. */
function SaleClaimButton(props: Omit<Parameters<typeof ClaimButton>[0], "claims"> & Readonly<{ claims: SaleClaims }>) {
  const { retryWallet, walletRetrying } = props.claims;
  // While the wallet loads, the button holds its place.
  if (!retryWallet) return <ClaimButton keepVisible={props.claims.available} {...props} />;
  return (
    <>
      <KitButton loading={walletRetrying === true} loadingLabel="Loading your wallet" onClick={retryWallet} size="lg">Try again</KitButton>
      <p className={cx("plain flush")} role="alert">Your wallet couldn’t load.</p>
    </>
  );
}

/** A zero token allocation can still leave quote to claim on a migrated sale. */
function OverflowRefundDue({ sale, mine, claims }: Readonly<{ sale: SocialPresaleDetail["presale"]; mine: Mine; claims: SaleClaims }>) {
  const target = { ...saleClaimTarget("claim_tokens", sale, ""), done: { title: "Refund claimed", sub: `${sale.name} · now in your wallet` } };
  return <ClaimBox claims={claims} label={claimBack(sale, overflowRefund(sale, mine.claim_wallet_commitment_atoms ?? mine.commitment_atoms))} sale={sale} target={target} title="Your refund is ready" />;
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
  if (mine.claimable_tokens === "0") return hasOverflowClaim(sale, mine) ? <OverflowRefundDue claims={claims} mine={mine} sale={sale} /> : null;
  if (mine.claimable_tokens == null) return <div className={SIDE_BOX}><p className={cx("plain flush")}>Your vesting amount couldn’t load.</p></div>;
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
  if (amount === null) return "Couldn’t load";
  const short = <SaleTokenAmount amount={compactTokens(amount)} sale={sale} />;
  return exact ? <CopyValue label={label} value={`${groupedExact(amount, amount.scale)} ${sale.symbol}`}>{short}</CopyValue> : short;
}

function CancelledSideBox(context: SideBoxContext) {
  const { sale, mine, gate, position } = context;
  if (!mine) return <NoCommitmentBox gate={gate} position={position} />;
  if (mine.claim_wallet_participated !== false) return <RefundBox {...context} mine={mine} />;
  // Other linked wallets backed it. What is left there is theirs to show, so an amount appears only once all of it is back.
  return (
    <div className={SIDE_BOX}>
      {mine.claimed ? <Refunded atoms={mine.commitment_atoms} sale={sale} />
        : <p className={cx("plain flush")}>Another linked wallet bought in this sale. Use that wallet to claim the money back.</p>}
    </div>
  );
}

/** Money that came back, as tall as the button that claimed it. */
function Refunded({ sale, atoms }: Readonly<{ sale: SocialPresaleDetail["presale"]; atoms: string }>) {
  return <dl className={cx("terms one-line")}><div><dt>Refunded</dt><dd className={cx("num")}><QuoteAmount atoms={atoms} sale={sale} /></dd></div></dl>;
}

/** The refund of the wallet that claims it, never the linked wallets' sum. */
function RefundBox({ sale, mine, claims, noteId }: Pick<SideBoxContext, "sale" | "claims" | "noteId"> & Readonly<{ mine: NonNullable<SideBoxContext["mine"]> }>) {
  const atoms = mine.claim_wallet_commitment_atoms ?? mine.commitment_atoms;
  const refunded = (mine.claim_wallet_claimed ?? mine.claimed) || claimDone(claims, sale.presale_id, "claim_refund");
  // A USDC sale's dollars are its whole coins; every other sale reads its atoms.
  const refund = saleMoney(sale, String(n(atoms) / 10 ** sale.quote_decimals), atoms, 2);
  return (
    <div className={SIDE_BOX}>
      {refunded ? <Refunded atoms={atoms} sale={sale} /> : <>
        <SaleClaimButton claims={claims} describedBy={claims.available ? undefined : noteId} keepVisible label={claimBack(sale, atoms)} target={saleClaimTarget("claim_refund", sale, refund)} />
        {claims.available ? null : <p className={cx("side-note-muted")} id={noteId}>Refunds are claimed here once the sale contract is live on Sui.</p>}
      </>}
      {mine.claim_wallet_claimed && !mine.claimed ? <p className={cx("plain flush")}>Another linked wallet still has a refund here. Switch to it to claim.</p> : null}
    </div>
  );
}

/** What the viewer can do in the sale's phase: buy, read when they may, see what they put in and what it gets, claim their coins, or take their money back. */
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
      return <EndedSideBox {...context} />;
    default:
      return <CancelledSideBox {...context} />;
  }
}

/** The sale page's right column (≥1220): what the viewer can do in it now. */
export function SaleAside({
  detail: served,
  nowMs,
  claim,
  kit,
  compact = false,
}: Readonly<{
  detail: SocialPresaleDetail;
  compact?: boolean;
  nowMs: number;
  /** The claim transaction (R3-63); by default the shell's, which exists only with a mainnet deployment and a signed-in viewer. */
  claim?: ClaimPath;
  /** The commit host's kit (OA-43's inline panel); by default the shell's. `null`: none (the box waits for it). */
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
  const hostClaim = useShellClaimPath();
  const hostKit = useCommitKit();
  const queries = useAppQueryClient();
  const reread = useCallback(() => { setReads((count) => count + 1); void queries.invalidateQueries({ queryKey: presaleDetailQuery(detail.presale.presale_id).queryKey }); }, [queries, detail.presale.presale_id]);
  const claims = usePresaleClaims(claim ?? hostClaim, { onSettled: reread });
  if (!compact && detail.presale.phase === "trading") return null;
  return (
    <>
      <CspStyles />
      <SaleTransition aside sale={detail.presale}>
        <SideBox
          claims={claims}
          detail={detail}
          entry={entry}
          kit={kit === undefined ? hostKit : kit}
          now={now}
          position={viewer.data && viewer.status === "error" ? "ready" : viewer.status}
        />
      </SaleTransition>
    </>
  );
}
