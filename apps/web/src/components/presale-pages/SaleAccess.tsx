"use client";

import type { MouseEvent, ReactNode } from "react";

import { fundingState } from "@blast/core/modules/presale/presentation.ts";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { DexIdentity } from "#web/components/blast-ui/DexIdentity.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { Ticker, TickerText } from "#web/components/blast-ui/Ticker.tsx";
import { publicBuyActive } from "#web/components/social/commit/commit-view.ts";
import { useSignInGate } from "#web/components/social/SignInGate.tsx";
import { useBoundaryClock } from "#web/components/social/use-boundary-clock.ts";
import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";

import { cx, presaleSlots } from "./cx";
import { CheckIcon, InfoIcon, LockIcon, MinusIcon, PeopleIcon } from "#web/components/blast-ui/Icons.tsx";
import type { SaleAccess } from "./sale-access";
import { useSaleAccess } from "./use-sale-access";

function Mark({ kind }: Readonly<{ kind: SaleAccess["kind"] }>) {
  if (kind === "checking") return <SkeletonBox className={cx(presaleSlots.accessMark)} round />;
  const icon = { listed: <CheckIcon strokeWidth={2.6} />, not_listed: <MinusIcon strokeWidth={2.6} />, signed_out: <LockIcon />, open: <PeopleIcon strokeWidth={2} />, unknown: <InfoIcon strokeWidth={2} /> }[kind];
  return <span aria-hidden="true" className={cx("access-mark")} data-kind={kind}>{icon}</span>;
}

function Status({ access }: Readonly<{ access: SaleAccess }>) {
  const [title, sub] = statusText(access);
  return (
    <div className={cx("access-status")}>
      <Mark kind={access.kind} />
      <span className={cx("access-who")}>
        <b>{access.kind === "checking" ? <SkeletonText>{title}</SkeletonText> : title}</b>
        {access.kind === "checking" ? <span><SkeletonText>Wallet 0x0000…0000</SkeletonText></span> : sub ? <span>{sub}</span> : null}
      </span>
    </div>
  );
}

/** The status line's title and its muted second line (omitted when there is nothing to say). */
function statusText(access: SaleAccess): readonly [string, string | null] {
  switch (access.kind) {
    case "listed":
      return ["You’re on the allowlist", `Wallet ${access.wallet}`];
    case "not_listed":
      return ["You’re not on the allowlist", `Wallet ${access.wallet}`];
    case "signed_out":
      // Not "allowlist only": a sale may open to anyone later (#1082), which is unknown here until the sale opens.
      return ["Allowlist sale", access.wallets === null ? null : `${access.wallets.toLocaleString("en-US")} ${access.wallets === 1 ? "wallet" : "wallets"} on the list`];
    case "open":
      return ["Open to everyone", "No allowlist"];
    case "checking":
      // Never read: the answer's size, drawn as a skeleton.
      return ["You’re on the allowlist", null];
    default:
      return ["Can’t check the allowlist", access.wallet === null ? null : `Wallet ${access.wallet}`];
  }
}

function Figure({ label, value, note, symbol }: Readonly<{ label: string; value: string; note: string | null; symbol: string }>) {
  return (
    <div className={cx("access-figure")}>
      <span>{label}</span>
      <b className="num">{value}</b>
      {note ? <span className="num"><TickerText symbols={[symbol]} text={note} /></span> : null}
    </div>
  );
}

function PublicOpening({ at, start }: Readonly<{ at: number; start: number }>) {
  return at <= start ? <>Anyone can buy when the sale opens.</> : <>Anyone can buy from <DateStamp at={at} label="public opening time" />.</>;
}

type Retry = Readonly<{ retry: () => void; retrying: boolean }>;

function Body({ access, detail, amount }: Readonly<{ access: SaleAccess; detail: SocialPresaleDetail; amount: boolean }>) {
  const sale = detail.presale;
  switch (access.kind) {
    case "listed":
      return amount && <Figure label="You can buy up to" note={access.tokens} symbol={sale.symbol} value={access.cap} />;
    case "open":
      return access.range === null ? null : <Figure label="You can buy" note={access.tokens ? `Per wallet · ${access.tokens}` : "Per wallet"} symbol={sale.symbol} value={access.range} />;
    case "not_listed":
      return (
        <p className={cx("plain flush", amount && "access-answer")}>
          {access.publicFrom === null ? (
            <>You can buy <Ticker symbol={sale.symbol} /> on <DexIdentity venue={sale.venue} /> once it trades.</>
          ) : (
            <PublicOpening at={access.publicFrom} start={sale.start_ms} />
          )}
        </p>
      );
    case "signed_out":
      return (
        <p className={cx("plain flush")}>
          {access.publicFrom === null ? "Sign in to see if you’re on the list and how much you can buy." : <>Sign in to see what you can buy. <PublicOpening at={access.publicFrom} start={sale.start_ms} /></>}
        </p>
      );
    case "checking":
      return amount && (
        <div aria-hidden="true" className={cx("access-figure")}>
          <span><SkeletonText>You can buy up to</SkeletonText></span>
          <b className="num"><SkeletonText>$250</SkeletonText></b>
          <span className="num"><SkeletonText>1.2M {sale.symbol}</SkeletonText></span>
        </div>
      );
    default:
      return (
        <p className={cx("plain flush")}>
          <DiagnosticText message={diagnosticMessage(publicErrorCopy(access.code, "We couldn’t reach the list. Nothing is wrong with your wallet."), { code: access.code })} />
        </p>
      );
  }
}

/**
 * The access card's content (approved 2026-11-20): the status line, then the
 * viewer's figure or the one sentence that explains it. The desktop Blast box
 * and the phone card both draw it. `amount` false: only whether they are on
 * the list, for a live sale, where the ticket says what is left to buy.
 */
export function SaleAccessContent({ access, detail, amount = true, retry, retrying }: Readonly<{ access: SaleAccess; detail: SocialPresaleDetail; amount?: boolean }> & Retry): ReactNode {
  const content = <><Status access={access} /><Body access={access} amount={amount} detail={detail} /></>;
  if (access.kind === "checking") return <SkeletonRegion className={cx(presaleSlots.accessChecking)} label="Checking the allowlist">{content}</SkeletonRegion>;
  if (access.kind !== "unknown") return content;
  // The failure is announced whole (title, wallet, sentence, code); Try again sits outside it, so its loading state is not re-announced.
  return (
    <>
      <div className={cx("access-alert")} role="alert">{content}</div>
      <KitButton className={cx(presaleSlots.accessRetry)} loading={retrying} loadingLabel="Checking the allowlist" onClick={retry} size="xs">Try again</KitButton>
    </>
  );
}

/** "Sign in to check": the signed-out viewer's way to the answer (pink in the desktop box, where it is the one primary). */
export function SignInToCheck({ primary }: Readonly<{ primary: boolean }>) {
  const gate = useSignInGate();
  return (
    <KitButton
      block={primary}
      disabled={gate.sessionPending}
      onClick={(event: MouseEvent) => {
        gate.openSignIn(event);
        if (!event.defaultPrevented) window.location.assign(gate.signInHref);
      }}
      size={primary ? "xl" : "xs"}
      variant={primary ? "primary" : "default"}
    >
      Sign in to check
    </KitButton>
  );
}

/**
 * The viewer's access on a phone and tablet, right under the raise: before the sale opens, and while
 * a live sale still takes only its allowlist. The bottom bar keeps Commit.
 */
export function SaleAccessCard({ detail, nowMs }: Readonly<{ detail: SocialPresaleDetail; nowMs: number }>) {
  const now = useBoundaryClock(detail.terms?.public_buy?.from_ms ?? null, nowMs);
  const listOnly = detail.presale.allowlisted && fundingState(detail, nowMs).open && !publicBuyActive(detail, now);
  return detail.presale.phase === "pending" || listOnly ? <AccessCard detail={detail} /> : null;
}

function AccessCard({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const { access, retry, retrying } = useSaleAccess(detail);
  return (
    <section aria-label="Your access" className={cx("card access-card only-narrow")}>
      <SaleAccessContent access={access} amount={detail.presale.phase === "pending"} detail={detail} retry={retry} retrying={retrying} />
      {access.kind === "signed_out" ? <SignInToCheck primary={false} /> : null}
    </section>
  );
}
