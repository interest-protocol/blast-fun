"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";

import { useState, useRef, useSyncExternalStore, useEffect, useLayoutEffect, type ReactNode } from "react";

import { walletCoinViews, type WalletCoinView } from "../coins/coin-model";
import { useCommitClock } from "./commit-clock";
import type { CommitFacts, CommitKit } from "./commit-kit";
import type { QuoteSnapshot } from "./commit-quote";
import { commitFactsAt, viaEntryOf } from "./commit-view";
import { panelClass, type CommitPlace } from "./CommitFormParts";
import { CommitPanel, type CommitDraft, type CommitPanelProps } from "./CommitPanel";
import { SaleRaise } from "./SaleRaise";
import { QueryRefusal } from "#web/lib/query/client.ts";
import styles from "./commit.module.css";

/**
 * The commit panel drawn inline (OA-43: the sale page's side box at the
 * right column's width draws the whole commit form, `panelHTML('commit', id,
 * null, true, 'side')`, where the app used to show a "Blast in" button that
 * opened the dialog).
 *
 * Nothing about the commit is new here. The panel is the dialog's own
 * `CommitPanel`; its facts are the commit host's quote reads (`CommitKit
 * .quotes`: the same sale read, Blast wallet, position and allowlist leaf the
 * dialog reads when it opens, through the same `commitSaleOf`,
 * `commitViewerOf` and `commitBlockers`); and its blast is the host's
 * `CommitKit.send`, which is the dialog's own `blastWith` → `runCommitFor`
 * → `runCommit` (the server-built commit, the signature, the intent, the
 * toast, the sounds, the balances and the reads it invalidates). A sale page
 * reached through a shared post credits it (`?via=`), exactly as the
 * dialog's `openCommitTo` does, and names nobody in the toast (no post in
 * hand).
 *
 * The loading fallback is replaced by an explicit, retryable error or
 * unavailable state when the read finishes. USD prices are not required.
 *
 * After a blast lands, the panel starts afresh, the quote is read again and
 * `onCommitted` lets the page read the viewer's position again. In a window
 * that closes on it, the form stays as it was sent until it is gone.
 */

const NO_QUOTE: QuoteSnapshot<CommitFacts> = Object.freeze({ facts: null, at: null, loading: false, failed: false });

function presaleReadNotice(snapshot: QuoteSnapshot<CommitFacts>, nowMs: number): Readonly<{ state: "unavailable" | "error"; message: string }> | null {
  if (snapshot.error instanceof QueryRefusal && snapshot.error.code === "not_found") return { state: "unavailable", message: diagnosticMessage("This presale is no longer available.", snapshot.error) };
  if (snapshot.failed) return { state: "error", message: publicErrorMessage(snapshot.error, snapshot.error?.name === "TimeoutError" ? "Presale terms took too long to load." : "Presale terms could not load. Try again.", "service_unavailable") };
  const facts = snapshot.facts;
  if (!facts?.sale || !facts.detail.terms) return { state: "unavailable", message: diagnosticMessage("Presale terms are unavailable.", { code: "service_unavailable" }) };
  if (facts.sale.presalePrice === null || facts.sale.presalePrice <= 0) return { state: "unavailable", message: diagnosticMessage("Presale pricing terms are unavailable.", { code: "service_unavailable" }) };
  if (facts.sale.lifecycle !== "open" || facts.sale.endMs <= nowMs || facts.detail.presale.start_ms > nowMs) return { state: "unavailable", message: diagnosticMessage("This presale is not open for purchases.", { code: "commit_unavailable" }) };
  return null;
}

/** A window on its way out keeps what it showed: what is read behind it is for the next opening. */
function useWhileActive<T>(value: T, active: boolean): T {
  const [held, setHeld] = useState(value);
  if (active && held !== value) setHeld(value);
  return active ? value : held;
}

/** Purchase-sheet state stays with the coin sheet; sale pages need only the commit lifecycle. */
type InlineCommitPurchase = Readonly<{
  initialPayCoin?: string;
  initialPaymentCoin?: WalletCoinView;
  draft?: CommitPanelProps["draft"];
  onDraftChange?: CommitPanelProps["onDraftChange"];
  onDetails?: () => void;
  onChangeCoin?: () => void;
  place?: CommitPlace;
  onPendingChange?: (pending: boolean) => void;
  active?: boolean;
  /** The window around the form closes once a commitment sent from it went in. Without one the form starts afresh. */
  onConfirmed?: () => void;
}>;

export function InlineCommit({ kit, presaleId, fallback, onCommitted, purchase: purchaseState }: Readonly<{
  kit: CommitKit;
  presaleId: string;
  fallback: ReactNode;
  onCommitted?: () => void;
  purchase?: InlineCommitPurchase;
}>) {
  const purchase = purchaseState !== undefined;
  const { initialPayCoin, initialPaymentCoin, draft, onDraftChange,
    onDetails, onChangeCoin, onPendingChange, active = true, onConfirmed } = purchaseState ?? {};
  const place = purchaseState ? purchaseState.place ?? "window" : "page";
  const frame = place === "window" ? styles.windowRead : undefined;
  const surface = useRef<HTMLDivElement>(null);
  const visible = useRef(active);
  useLayoutEffect(() => { visible.current = active; }, [active]);
  const quotes = kit.quotes;
  const snapshot = useWhileActive(useSyncExternalStore(quotes.subscribe, () => quotes.peek(presaleId), () => NO_QUOTE), active);
  // One read on arrival; the source answers from its cache when the quote is fresh.
  useEffect(() => {
    quotes.want(presaleId, { now: true });
  }, [quotes, presaleId]);
  // Each landed blast draws a fresh panel (its amount and why reset), as the gate's `panel.outerHTML = panelHTML(…)`.
  const [round, setRound] = useState(0);
  const [landed, setLanded] = useState<Landed | null>(null);
  // The last buy got no answer. The connection that lost it can lose the next read too, and the line that says to check first must outlive that.
  const [unsure, setUnsure] = useState(false);
  // The pay coin the person picked outlives that fresh panel and any re-read: only the amount and why reset.
  const [payCoin, setPayCoin] = useState<WalletCoinView | undefined>(undefined);
  const draftChange = (next: CommitDraft) => { setPayCoin(next.paymentCoin); onDraftChange?.(next); };
  // Its own clock: a second's tick redraws this panel, not the page or sheet around it.
  const nowMs = useCommitClock();
  const facts = withLanded(commitFactsAt(snapshot.facts, nowMs), presaleId, landed);
  const sale = facts?.sale ?? null;
  if (facts === null && (snapshot.loading || !snapshot.failed)) return <div className={frame} aria-busy="true" data-presale-state="loading">{fallback}</div>;
  const notice = presaleReadNotice(unsure ? { ...snapshot, failed: false } : snapshot, nowMs);
  if (notice) return <CommitReadNotice notice={notice} place={place} onRetry={() => void quotes.refresh(presaleId)} />;
  if (sale === null || facts === null) return null;

  const blast: CommitPanelProps["onBlast"] = async (input, onPhase) => {
    if (!kit.signedIn) return { ok: false, message: diagnosticMessage("Your wallet is still loading. Try again in a moment.", { code: "blast_wallet_missing" }) };
    onPendingChange?.(true);
    setUnsure(false);
    const origin = surface.current;
    let closing = false;
    const sent = await kit.send(facts, input, { onPhase,
      onConfirmed: onConfirmed ? () => {
        if (!visible.current || !origin?.isConnected || surface.current !== origin || origin.dataset.presaleId !== presaleId) return;
        closing = true;
        onConfirmed();
      } : undefined,
      source: { entryId: viaEntryOf(window.location.search), through: null } }).finally(() => onPendingChange?.(false));
    if (sent.status === "pending") {
      setUnsure(true);
      void quotes.refresh(presaleId);
      return { ok: true, digest: sent.digest, pending: sent.message };
    }
    if (sent.status === "refused" && sent.cancelled) return { ok: false, message: sent.message ?? undefined, cancelled: true };
    if (sent.status !== "sent") return { ok: false, message: sent.message ?? undefined };
    setLanded({ presaleId, address: facts.wallet?.address ?? null, committed: facts.viewer.committed + input.quote });
    if (!closing && surface.current === origin && origin?.dataset.presaleId === presaleId) {
      setRound((count) => count + 1);
      if (draft) onDraftChange?.({ ...draft, amount: "", why: "" });
      void Promise.resolve().then(() => onCommitted?.()).catch(() => {});
    }
    void Promise.resolve().then(() => quotes.refresh(presaleId)).catch(() => {});
    return { ok: true };
  };

  const walletCoins = walletCoinViews(facts.wallet);
  return (
    // Interacting with the panel re-reads a quote older than its age (the source's own rule), so a panel that sat on
    // the page for a while blasts with today's balances and raise, as the dialog does with its read at opening.
    <div className={frame} data-inline-commit="" data-presale-id={presaleId} data-presale-state="ready" ref={surface} onFocusCapture={() => quotes.want(presaleId)}>
      <CommitPanel
        active={active}
        blockers={facts.blockers}
        detail={facts.detail}
        place={place}
        summary={purchase ? <SaleRaise detail={facts.detail} /> : undefined}
        draft={draft}
        onDraftChange={draftChange}
        onDetails={onDetails}
        onChangeCoin={onChangeCoin}
        key={`${presaleId}:${round}`}
        nowMs={nowMs}
        onBlast={blast}
        onDeposit={kit.deposit}
        sale={sale}
        initialPayCoin={payCoin?.coinType ?? initialPayCoin}
        initialPaymentCoin={payCoin ?? initialPaymentCoin}
        walletAddress={facts.wallet?.address}
        walletCoins={walletCoins}
        walletCoinsState={facts.wallet?.address ? "ready" : "unavailable"}
        walletFee={facts.wallet?.fee}
        viewer={facts.viewer}
      />
    </div>
  );
}

type Landed = Readonly<{ presaleId: string; address: string | null; committed: number }>;

/** What this wallet has in the sale: the read, or what just went in while the read is still behind it. */
function withLanded(facts: CommitFacts | null, presaleId: string, landed: Landed | null): CommitFacts | null {
  if (facts === null || landed === null || landed.presaleId !== presaleId || landed.address !== (facts.wallet?.address ?? null)) return facts;
  return landed.committed <= facts.viewer.committed ? facts : { ...facts, viewer: { ...facts.viewer, committed: landed.committed } };
}

/** The sale did not come, or cannot be bought into: its words, and one way to read it again. */
function CommitReadNotice({ notice, place, onRetry }: Readonly<{ notice: { state: "unavailable" | "error"; message: string }; place: CommitPlace; onRetry: () => void }>) {
  return <div className={panelClass(place)} data-presale-state={notice.state}>
    <div className={styles.readNotice}>
      <p role="status">{notice.message}</p>
      <KitButton onClick={onRetry}>Try again</KitButton>
    </div>
  </div>;
}
