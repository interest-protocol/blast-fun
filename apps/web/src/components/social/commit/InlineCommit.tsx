"use client";

import { useQuery } from "@tanstack/react-query";
import { useState, useRef, useSyncExternalStore, useEffect, useLayoutEffect, type ReactNode } from "react";

import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { isSaleDetail } from "#web/components/presale-pages/presales-client.ts";
import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { QueryRefusal } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { walletCoinViews, type WalletCoinView } from "../coins/coin-model";
import { presaleDetailQuery } from "../queries";
import { useCommitClock } from "./commit-clock";
import type { CommitFacts, CommitKit } from "./commit-kit";
import type { QuoteSnapshot } from "./commit-quote";
import { commitFactsAt, isOlderRead, viaEntryOf } from "./commit-view";
import { panelClass, type CommitPlace } from "./commit-place.tsx";
import { CommitPanel, type CommitDraft, type CommitPanelProps } from "./CommitPanel";
import { PresalePageLink } from "./PresalePageLink";
import { SaleRaise } from "./SaleRaise";
import { useWhileActive } from "./use-while-active.ts";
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
 * After a blast lands, the panel starts afresh; the host has the sale, the
 * wallet and the viewer's position read again for every form and page. In a
 * window that closes on it, the form stays as it was sent until it is gone.
 */

const NO_QUOTE: QuoteSnapshot<CommitFacts> = Object.freeze({ facts: null, at: null, loading: false, failed: false });

/** `elsewhere`: reading it again changes nothing, and the presale's own page says the rest. */
type ReadNotice = Readonly<{ state: "unavailable" | "error"; message: string; elsewhere?: true }>;

function presaleReadNotice(snapshot: QuoteSnapshot<CommitFacts>, nowMs: number): ReadNotice | null {
  if (snapshot.error instanceof QueryRefusal && snapshot.error.code === "not_found") return { state: "unavailable", message: diagnosticMessage("This presale is no longer available.", snapshot.error) };
  if (snapshot.failed) return { state: "error", message: publicErrorMessage(snapshot.error, snapshot.error?.name === "TimeoutError" ? "Presale terms took too long to load." : "Presale terms could not load. Try again.", "service_unavailable") };
  const facts = snapshot.facts;
  if (!facts?.sale || !facts.detail.terms) return { state: "unavailable", message: diagnosticMessage("Presale terms are unavailable.", { code: "service_unavailable" }) };
  if (facts.sale.presalePrice === null || facts.sale.presalePrice <= 0) return { state: "unavailable", message: diagnosticMessage("Presale pricing terms are unavailable.", { code: "service_unavailable" }) };
  if (facts.sale.lifecycle === "open" && facts.sale.endMs > nowMs && facts.detail.presale.start_ms <= nowMs) return null;
  return { state: "unavailable", message: shutMessage(facts.detail.presale, nowMs), elsewhere: true };
}

function shutMessage({ phase, start_ms }: CommitFacts["detail"]["presale"], nowMs: number): string {
  if (phase === "cancelled") return "This presale was cancelled.";
  if (phase === "pending" || start_ms > nowMs) return "This presale hasn’t opened yet.";
  return "This presale has ended.";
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

const placeOf = (purchase: InlineCommitPurchase | undefined): CommitPlace => (purchase ? purchase.place ?? "window" : "page");

/**
 * The sale as the page or window around the form last read it. The form only listens: it asks the server for nothing.
 * An answer older than the one on screen, and one that comes while the window closes, change nothing.
 */
function useSaleAround(presaleId: string, active: boolean): SocialPresaleDetail | undefined {
  const { data } = useQuery({ ...presaleDetailQuery(presaleId), enabled: false }, useAppQueryClient());
  const [held, setHeld] = useState<SocialPresaleDetail>();
  const shown = held?.presale.presale_id === presaleId ? held : undefined;
  if (!active || data === shown || !isSaleDetail(data, presaleId) || (shown && isOlderRead(data, shown))) return shown;
  setHeld(data);
  return data;
}

const stillReading = ({ facts, loading, failed }: QuoteSnapshot<CommitFacts>) => facts === null && (loading || !failed);

export function InlineCommit({ kit, presaleId, fallback, held, purchase: purchaseState }: Readonly<{
  kit: CommitKit;
  presaleId: string;
  fallback: ReactNode;
  /** What the trader already has in the sale: it stays on screen when the sale's own read fails. */
  held?: ReactNode;
  purchase?: InlineCommitPurchase;
}>) {
  const purchase = purchaseState !== undefined;
  const { initialPayCoin, initialPaymentCoin, draft, onDraftChange,
    onDetails, onChangeCoin, onPendingChange, active = true, onConfirmed } = purchaseState ?? {};
  const place = placeOf(purchaseState);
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
  // Once the trader pressed its button, this sale's form stays: a read that fails behind it must not take away their amount, or what it says about their buy.
  const [pressedFor, setPressedFor] = useState<string | null>(null);
  // The pay coin the person picked outlives that fresh panel and any re-read: only the amount and why reset.
  const [payCoin, setPayCoin] = useState<WalletCoinView | undefined>(undefined);
  const draftChange = (next: CommitDraft) => { setPayCoin(next.paymentCoin); onDraftChange?.(next); };
  // Its own clock: a second's tick redraws this panel, not the page or sheet around it.
  const nowMs = useCommitClock();
  const saleAround = useSaleAround(presaleId, active);
  const facts = commitFactsAt(snapshot.facts, nowMs, saleAround);
  const sale = facts?.sale ?? null;
  if (stillReading(snapshot)) return <div className={frame} aria-busy="true" data-presale-state="loading">{fallback}</div>;
  const notice = pressedFor === presaleId ? null : presaleReadNotice(snapshot, nowMs);
  if (notice) return <CommitReadNotice held={held} notice={notice} onDetails={onDetails} onRetry={() => void quotes.refresh(presaleId)} place={place} presaleId={presaleId} />;
  if (sale === null || facts === null) return null;

  const blast: CommitPanelProps["onBlast"] = async (input, onPhase) => {
    if (!kit.signedIn) return { ok: false, message: diagnosticMessage("Your wallet is still loading. Try again in a moment.", { code: "blast_wallet_missing" }) };
    onPendingChange?.(true);
    setPressedFor(presaleId);
    const origin = surface.current;
    let closing = false;
    const sent = await kit.send(facts, input, { onPhase,
      onConfirmed: onConfirmed ? () => {
        if (!visible.current || !origin?.isConnected || surface.current !== origin || origin.dataset.presaleId !== presaleId) return;
        closing = true;
        onConfirmed();
      } : undefined,
      source: { entryId: viaEntryOf(window.location.search), through: null } }).finally(() => onPendingChange?.(false));
    if (sent.status === "pending") return { ok: true, digest: sent.digest, pending: sent.message };
    if (sent.status === "refused" && sent.cancelled) return { ok: false, message: sent.message ?? undefined, cancelled: true };
    if (sent.status !== "sent") return { ok: false, message: sent.message ?? undefined };
    // The draft went in: a form opened later starts empty, whatever became of this one.
    if (draft) onDraftChange?.({ ...draft, amount: "", why: "" });
    if (!closing && surface.current === origin && origin?.dataset.presaleId === presaleId) setRound((count) => count + 1);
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
        onReadAgain={() => { setPressedFor(presaleId); void quotes.refresh(presaleId); }}
        readingAgain={snapshot.loading}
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

/** The sale did not come, or cannot be bought into: its words, and one way on. */
function CommitReadNotice({ notice, place, held, presaleId, onDetails, onRetry }: Readonly<{
  notice: ReadNotice;
  place: CommitPlace;
  held?: ReactNode;
  presaleId: string;
  onDetails?: () => void;
  onRetry: () => void;
}>) {
  return <div className={panelClass(place)} data-presale-state={notice.state}>
    {held}
    <div className={styles.readNotice}>
      <p role="status">{notice.message}</p>
      {notice.elsewhere && onDetails ? <PresalePageLink onClose={onDetails} sale={{ presaleId }} /> : <KitButton onClick={onRetry}>Try again</KitButton>}
    </div>
  </div>;
}
