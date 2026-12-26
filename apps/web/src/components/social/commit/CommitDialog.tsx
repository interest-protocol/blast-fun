"use client";

import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { useId, useRef } from "react";

import { FactRows } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { Sheet, SheetClose } from "#web/components/blast-ui/Sheet.tsx";
import { timeLeft } from "@blast/core/web/format.ts";
import { ArtworkMark } from "#web/components/blast-ui/ArtworkMark.tsx";
import type { CommitBlocker } from "@blast/core/web/contracts/commit.ts";
import type { PresalePhase } from "@blast/core/web/contracts/presales.ts";
import type { CommitPayCoin, CommitSale, CommitViewer } from "@blast/core/modules/social/commit/quote.ts";

import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";

import type { WalletCoinView } from "../coins/coin-model";
import { CommitPanel, type CommitPanelProps } from "./CommitPanel";
import { commitDialogLabel, saleDialogLine, type CommitSaleRead } from "./commit-view";
import { saleTermRows } from "./presale-rows.tsx";
import { SaleRaise } from "./SaleRaise";
import styles from "./commit.module.css";

/**
 * The commit dialog and the sale dialog (FEATURE-MAP §11; OA-7: "Blast"
 * opens a dialog, which supersedes T-028's inline panel and AC-091).
 *
 * Both are the shared `Sheet`, so both get the design's own motion, the focus
 * trap, the labelled close, Escape, the scrim press, the return of focus to
 * the opener and the reduced-motion rule from one place. The gate's own dialog
 * has **no focus trap** — measured: Tab leaves the sheet after seven stops and
 * walks the page behind it — so this is stricter than the reference on
 * purpose, as the Definition of Done requires.
 *
 * The accessible name is the gate's exact string ("Blast into Meridian"),
 * carried by a visually hidden element rather than `aria-label`, so the name a
 * screen reader hears is text that exists in the document.
 */

const PHASE_LABEL: Readonly<Record<PresalePhase, string>> = {
  pending: "Upcoming",
  open: "Live",
  closed: "Closed",
  funded: "Funded",
  trading: "Trading",
  cancelled: "Cancelled",
};

/** The head: the mark, the name, the symbol, the stage chip and the countdown. */
function SaleHead({ detail, nowMs, brief = false }: Readonly<{ detail: CommitSaleRead; nowMs: number; /** The page behind says the stage and the time. */ brief?: boolean }>) {
  const sale = detail.presale;
  return (
    <div className={styles.mhead}>
      <ArtworkMark coinType={sale.coin_type} symbol={sale.symbol} src={sale.icon_url} fallbackId={sale.presale_id} />
      <span className={styles.t}>
        <b>{sale.name}</b>
        <span>
          {sale.symbol}
          {brief ? null : <span className="status" data-tone={sale.phase === "pending" ? "upcoming" : sale.phase}>
            {PHASE_LABEL[sale.phase]}
          </span>}
          {sale.phase === "open" && !brief ? <span className={styles.when}>closes in {timeLeft(Math.max(0, sale.end_ms - nowMs))}</span> : null}
        </span>
      </span>
    </div>
  );
}

export type CommitDialogProps = Readonly<{
  open: boolean;
  onRequestClose: () => void;
  onClosed?: () => void;
  onRequestOpen?: () => void;
  detail: CommitSaleRead;
  sale: CommitSale;
  viewer: CommitViewer;
  walletCoins?: readonly WalletCoinView[];
  walletCoinsState?: CommitPanelProps["walletCoinsState"];
  walletFee?: "wallet" | "sponsored";
  walletAddress?: string | null;
  blockers: readonly CommitBlocker[];
  nowMs: number;
  /** Named accounts the viewer follows who backed it, for the raise legend. */
  followed?: number;
  /** "Through <name>'s post", when the dialog was opened from someone else's item. */
  through?: Readonly<{ name: string; avatar: React.ReactNode }> | null;
  onBlast: CommitPanelProps["onBlast"];
  onDeposit: (coin: CommitPayCoin) => void;
  onReadAgain?: CommitPanelProps["onReadAgain"];
  readingAgain?: boolean;
}>;

export function CommitDialog({
  open,
  onRequestClose,
  onClosed,
  onRequestOpen,
  detail,
  sale,
  viewer,
  walletCoins,
  walletCoinsState,
  walletFee,
  walletAddress,
  blockers,
  nowMs,
  followed = 0,
  through = null,
  onBlast,
  onDeposit,
  onReadAgain,
  readingAgain,
}: CommitDialogProps) {
  const labelId = useId();
  // `Sheet` focuses whatever this names when it opens, so the box is ready to
  // type into; the panel puts the caret at the end of a restored draft.
  const amount = useRef<HTMLInputElement | null>(null);
  const onItsPage = usePublicPathname() === presalePath(detail.presale.presale_id);
  return (
    <Sheet
      className={styles.trade}
      hasDock
      initialFocus={() => window.matchMedia("(max-width: 760px)").matches ? null : amount.current}
      labelledBy={labelId}
      onRequestClose={onRequestClose}
      onClosed={onClosed}
      onRequestOpen={onRequestOpen}
      open={open}
    >
      <SheetClose onClick={onRequestClose} />
      <span className="sr-only" id={labelId}>
        {commitDialogLabel(detail.presale.name)}
      </span>
      <SaleHead brief={onItsPage} detail={detail} nowMs={nowMs} />
      <CommitPanel
        summary={
          <>
            {onItsPage ? null : <SaleRaise detail={detail} followed={followed} />}
            {through ? (
              <div className={styles.via}>
                {through.avatar}
                <span>Through <b>{through.name}</b>’s thesis</span>
              </div>
            ) : null}
          </>
        }
        detail={detail}
        onDetails={onRequestClose}
        active={open}
        amountRef={amount}
        blockers={blockers}
        nowMs={nowMs}
        onBlast={onBlast}
        onDeposit={onDeposit}
        onReadAgain={onReadAgain}
        readingAgain={readingAgain}
        sale={sale}
        viewer={viewer}
        walletAddress={walletAddress}
        walletCoins={walletCoins}
        walletCoinsState={walletCoinsState}
        walletFee={walletFee}
      />
    </Sheet>
  );
}

export type SaleDialogProps = Readonly<{
  open: boolean;
  onRequestClose: () => void;
  onClosed?: () => void;
  detail: CommitSaleRead;
  nowMs: number;
  followed?: number;
}>;

function PendingSaleOpening({ at }: Readonly<{ at: number }>) {
  return at > 0 ? <>Opens <DateStamp at={at} label="presale opening time" />.{" "}</> : <>No opening date yet.{" "}</>;
}

/** The sale dialog: every state but `open` (FEATURE-MAP §11). One line, then the way to the sale's page. */
export function SaleDialog({ open, onRequestClose, onClosed, detail, nowMs, followed = 0 }: SaleDialogProps) {
  const labelId = useId();
  const href = `/presale/${detail.presale.presale_id}`;
  return (
    <Sheet className={styles.trade} labelledBy={labelId} onClosed={onClosed} onRequestClose={onRequestClose} open={open}>
      <SheetClose onClick={onRequestClose} />
      <span className="sr-only" id={labelId}>
        {detail.presale.name}
      </span>
      <SaleHead detail={detail} nowMs={nowMs} />
      <SaleRaise detail={detail} followed={followed} />
      <FactRows rows={saleTermRows(detail)} />
      <p className={styles.plain}>
        {detail.presale.phase === "pending" ? <PendingSaleOpening at={detail.presale.start_ms} /> : null}
        {saleDialogLine(detail, nowMs)}
      </p>
      <KitButtonLink block href={href} onClick={onRequestClose} size="xl">Open the presale page</KitButtonLink>
    </Sheet>
  );
}
