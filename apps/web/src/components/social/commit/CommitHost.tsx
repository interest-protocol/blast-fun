"use client";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { accountSwitchSignal } from "../account-selection.ts";
import { sendOwnCommitment } from "../app-home/own-trades.ts";
import dynamic from "next/dynamic";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";

import type { AllowlistProof } from "@interest-protocol/blast-sdk/presale";
import type { QueryClient } from "@tanstack/react-query";
import { unwrapApiResult, VIEWER_STALE_MS } from "#web/lib/query/client.ts";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";

import { useFeelSound } from "#web/components/blast-feel/index.ts";
import { useRoutePush } from "#web/components/blast-ui/RouteFeedback.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { PersonAvatar } from "#web/components/social/PersonAvatar.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { listOnly } from "@blast/core/modules/presale/presentation.ts";
import type { SocialWallet } from "@blast/core/web/contracts/coins.ts";
import { commitBlockers, type CommitBlocker } from "@blast/core/web/contracts/commit.ts";
import { acceptedAtoms, type CommitSale } from "@blast/core/modules/social/commit/quote.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import type { SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";
import type { SocialApiOptions } from "#web/components/social/social-api.ts";
import type { SponsoredSigner } from "#web/components/social/sponsored-transaction.ts";

import { useBalancesContext, type Balances } from "../coins/balances";
import { walletCoinViews } from "../coins/coin-model";
import { routedPaidText } from "../coins/pay-route";
import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "../coins/signers";
import { refreshWalletCoinBalance, walletCoinBalanceReader } from "../coins/use-wallet-coin-balance";
import { readViewerWallet } from "../coins/wallet-read";
import { fetchTradeCoins } from "../coins/swap-client";
import { tradableCoinView } from "../coins/swap-model";
import { committedAtoms, recordLandedBuy } from "../landed-buys.ts";
import { allowlistLeafQuery, presaleViewerQuery, walletIdentityQuery, walletIdentityScope, walletQuery } from "../queries";
import type { FeedOverlays } from "../feed-ui/shell-bridge";
import { useCaptureActiveWallet } from "../use-active-wallet.ts";
import { useSignInDraft } from "../sign-in-draft";
import { useCaptureViewerScope, useSocialViewer, type SocialViewer } from "../SignInGate";
import { useCommitClock } from "./commit-clock";
import type { CommitFacts, CommitKit } from "./commit-kit";
import { createCommitQuotes } from "./commit-quote";
import { contributionReceipt, type ContributionReceipt } from "./commit-receipt";
import type { CommitDialogProps, SaleDialogProps } from "./CommitDialog";
import type { CommitBlastInput, CommitPanelProps } from "./CommitPanel";
import { fetchCommitSale } from "./commit-client";
import { COMMIT_COIN_DECIMALS, commitFactsAt, allowlistLeafOf, commitSaleOf, commitViewerOf, quoteCoinOf, sourceThroughName, withRaise, type CommitSaleRead } from "./commit-view";
import { useSaleAround } from "./use-sale-around.ts";
import type { CommitPhase, CommitResult, CommitSigner } from "./commit-flow";
import { blastWalletSigner } from "./commit-signers";

import { requestTradeQuote } from "../trades/trades-client";

// Begin loading the sheets alongside their first sale read. The shell itself only
// needs the actions, not the payment picker and its dependencies.
const loadDialogs = () => import("./CommitDialog");
const CommitDialog = dynamic<CommitDialogProps>(() => loadDialogs().then(module => module.CommitDialog, () => DialogUnavailable));
const SaleDialog = dynamic<SaleDialogProps>(() => loadDialogs().then(module => module.SaleDialog, () => DialogUnavailable));

// A failed import stays cached until reload. Keep the page usable and never replay the action.
function DialogUnavailable({ open, onRequestClose, onClosed }: Pick<SaleDialogProps, "open" | "onRequestClose" | "onClosed">) {
  const title = useId();
  return (
    <Sheet labelledBy={title} onClosed={onClosed} onRequestClose={onRequestClose} open={open}>
      <SheetClose onClick={onRequestClose} />
      <SheetHeading id={title} title="Couldn’t load the presale" />
      <KitButton block onClick={() => window.location.reload()} size="xl" variant="primary">Reload page</KitButton>
    </Sheet>
  );
}

const loadCommitRun = () => import("./commit-run");

/**
 * The commit and sale dialogs under the app shell (OA-7: "Blast" opens a
 * dialog, superseding T-028's inline panel and AC-091).
 *
 * `useCommitHost()` gives the shell two things: the `FeedOverlays` value to
 * provide around the page (so every post's "Blast" and "View presale"
 * become buttons that open a dialog instead of links to the sale page), and
 * the node to mount in the shell's overlay slot.
 *
 * What it does on open: reads the sale (`GET /api/social/presales/{id}`), the
 * Blast wallet (`GET /api/social/me/wallet`) and — for an allowlisted sale —
 * the viewer's allowlist leaf, then shows the panel. A visitor gets the
 * same public form and sale dialog; only private reads and signing require a session.
 *
 * What it does on a blast: has the server build the commit
 * (`POST /api/social/me/commits`, which holds the presale deployment), has it
 * signed, registers the intent between the digest and the execute (T-024),
 * toasts the result with the viewer's own explorer, and makes the balances
 * move.
 *
 * **Signing stays gated.** `presaleDeployed` comes from the server's
 * `PRESALE_DEPLOYMENT_MANIFEST` read; while it is false, `commitBlockers`
 * answers `presale_not_deployed`, the panel's note says when blasting opens,
 * the primary button is disabled, and `runCommit` refuses before it builds
 * anything. Exactly as Create's publishing is gated.
 */


type SaleState =
  | Readonly<{ status: "loading" }>
  | Readonly<{ status: "error" }>
  | Readonly<{ status: "ready"; detail: CommitSaleRead }>;

type Dialog =
  | Readonly<{ kind: "none" }>
  | Readonly<{
    kind: "commit";
    presaleId: string;
    /** The post "Blast" was pressed on; null from the sale page. */
    source: FeedItem | null;
    /** The entry the intent credits: the post's, or a sale page's `via=`. */
    sourceEntryId: string | null;
  }>
  | Readonly<{ kind: "sale"; presaleId: string }>
  /** On its way out, as it last read. `done`: its commitment went in, so a drag cannot pull the spent form back. */
  | Readonly<{ kind: "closed"; presaleId: string; done: boolean; detail: CommitSaleRead; sale: CommitSale }>;

function commitNavigation(dialog: Dialog): Readonly<Record<string, string>> | null {
  if (dialog.kind === "none" || dialog.kind === "closed") return null;
  return { presaleId: dialog.presaleId, sourceEntryId: dialog.kind === "commit" ? dialog.sourceEntryId ?? "" : "" };
}

/**
 * What the viewer brings to one sale beyond their balances: their own
 * position (it counts against the wallet cap) and, for an allowlisted sale,
 * their leaf — its cap for the panel and its proof for the transaction.
 */
type ViewerFacts = Readonly<{
  entry: SocialPresaleViewerEntry | null;
  allowlist: Readonly<{ on: boolean; cap: number | null }> | null;
  proof: AllowlistProof | null;
  allowlistUnreadable: boolean;
}>;

const NO_FACTS: ViewerFacts = Object.freeze({ entry: null, allowlist: null, proof: null, allowlistUnreadable: false });

/** How long one answer serves every quote, dialog and panel asking at once: a burst shares one read, a later ask reads again. */
const SHARED_READ_MS = 5_000;

/** One sale, as the dialogs read it, shared by every reader in the same burst; a failed answer is never reused. */
function sharedCommitSale(queries: QueryClient, api: SocialApiOptions, presaleId: string) {
  return queries.fetchQuery({
    queryKey: [...queryKeys.presales.detail(presaleId), "commit"],
    queryFn: ({ signal }) => fetchCommitSale({ ...api, signal }, presaleId),
    staleTime: (query) => (query.state.data?.status === "ok" ? SHARED_READ_MS : 0),
  });
}

/** The viewer's own position in one sale, from the sale page's own viewer read when it is fresh; null when none or unreadable. */
function sharedViewerEntry(queries: QueryClient, api: SocialApiOptions, presaleId: string): Promise<SocialPresaleViewerEntry | null> {
  return queries
    .fetchQuery({ ...presaleViewerQuery(api.getAccessToken, [presaleId]), staleTime: SHARED_READ_MS, retry: false })
    .then((read) => read.presales[presaleId] ?? null, () => null);
}

/**
 * Reads the viewer's facts about one sale, in parallel. A position that cannot
 * be read counts as none (the chain still enforces the cap; the panel just
 * cannot warn first). An allowlist leaf: "not on the list" is a state of the
 * panel; anything else means the list could not be read at all, which is a
 * blocker, not a refusal.
 */
async function readViewerFacts(queries: QueryClient, api: SocialApiOptions, detail: CommitSaleRead, address: string | null): Promise<ViewerFacts> {
  const presaleId = detail.presale.presale_id;
  const quoteCoin = quoteCoinOf(detail.presale.quote_symbol);
  const needsLeaf = listOnly(detail, Date.now());
  const [entry, leaf] = await Promise.all([
    sharedViewerEntry(queries, api, presaleId),
    // A cancelled shared read (sign-out, unmount) rejects; it reads as the failure the direct call returned.
    needsLeaf && address
      ? queries.fetchQuery(allowlistLeafQuery(api.getAccessToken, presaleId, address)).catch(() => ({ status: "error", code: "request_cancelled" }) as const)
      : Promise.resolve(null),
  ]);
  if (!needsLeaf || !address || leaf === null) return { ...NO_FACTS, entry };
  if (leaf.status === "ok" && quoteCoin) {
    const parsed = allowlistLeafOf(leaf.body, address, quoteCoin, detail.presale.quote_decimals);
    if (parsed) return { entry, allowlist: { on: true, cap: parsed.cap }, proof: parsed.proof, allowlistUnreadable: false };
  }
  if (leaf.status === "refused" && leaf.code === "not_eligible") return { ...NO_FACTS, entry, allowlist: { on: false, cap: null } };
  return { ...NO_FACTS, entry, allowlistUnreadable: true };
}

export type CommitHostOptions = Readonly<{
  /** The server's manifest read: a mainnet presale deployment exists. */
  presaleDeployed: boolean;
  /**
   * The shell's balances, so a commit makes them move. The shell calls this
   * hook above its own `BalancesProvider`, where the context is still the
   * inert default, so it passes them in.
   */
  balances?: Balances;
}>;

export type CommitHostValue = Readonly<{ overlays: FeedOverlays; node: ReactNode }>;

export function useCommitHost({ presaleDeployed, balances: shellBalances }: CommitHostOptions): CommitHostValue {
  const viewer = useSocialViewer();
  const run = useShellActions();
  const toast = useToast();
  const push = useRoutePush();
  const contextBalances = useBalancesContext();
  const balances = shellBalances ?? contextBalances;
  const privyMounted = usePrivySessionMounted();
  const feel = useFeelSound();
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onPrivy = useCallback((signer: PrivyCoinSigner | null) => {
    privy.current = signer;
  }, []);
  const [dialog, updateDialog] = useState<Dialog>({ kind: "none" });
  const currentDialog = useRef(dialog);
  const reopening = useRef<Dialog | null>(null);
  const setDialog = useCallback((next: Dialog) => {
    if (next.kind === "sale" || next.kind === "commit") void loadDialogs().catch(() => undefined);
    currentDialog.current = next;
    updateDialog(next);
  }, []);
  useEffect(() => () => { currentDialog.current = { kind: "none" }; }, []);
  const sending = useRef(false);
  const confirmed = useRef(new Set<string>());
  const dialogSaleId = dialog.kind === "none" ? null : dialog.presaleId;
  const getAccessToken = viewer.getAccessToken;
  const api = useMemo(() => ({ getAccessToken: getAccessToken ?? (async () => null), signal: accountSwitchSignal }), [getAccessToken]);
  const queries = useAppQueryClient();
  const walletScope = walletIdentityScope(viewer);
  const captureViewer = useCaptureViewerScope();
  const captureWallet = useCaptureActiveWallet();
  const readIdentity = useCallback((signal?: AbortSignal) => readViewerWallet(captureViewer(), () => queries.fetchQuery(walletIdentityQuery(walletScope, api.getAccessToken)), signal),
    [api, captureViewer, queries, walletScope]);
  const { sale, wallet, facts, walletCoinsState, readAgain, readingAgain } = useCommitDialogRead(dialogSaleId, api, queries, viewer, readIdentity);
  // Read only by the open dialog, so with none open the app shell has no clock redrawing it.
  const nowMs = useCommitClock(dialog.kind !== "none");

  const openCommit = useCallback(
    (item: FeedItem) => {
      if (!item.presale) return;
      setDialog({ kind: "commit", presaleId: item.presale.presale_id, source: item, sourceEntryId: item.entry_id });
    },
    [setDialog],
  );

  /** The sale page's "Blast in": the commit dialog with no post in hand, crediting `via=` when the page has one. */
  const openCommitTo = useCallback(
    (presaleId: string, sourceEntryId: string | null) => {
      setDialog({ kind: "commit", presaleId, source: null, sourceEntryId });
    },
    [setDialog],
  );

  const openSale = useCallback(
    (presaleId: string) => {
      // The reference's own `openSale`: an open sale goes straight to the
      // commit dialog, every other state to the sale dialog.
      setDialog({ kind: "sale", presaleId });
    },
    [setDialog],
  );

  useSignInDraft("commit:open", !viewer.signedIn ? commitNavigation(dialog) : null, (saved) => {
    if (saved.presaleId) setDialog({ kind: "commit", presaleId: saved.presaleId, source: null, sourceEntryId: saved.sourceEntryId || null });
  });

  const { detail, commitSale, commitViewer, blockers, through, throughName } = useCommitReadView(sale, wallet, facts, presaleDeployed, dialog, viewer.callsign, nowMs);
  const { detail: displayedDetail, sale: displayedSale } = dialog.kind === "closed" ? dialog : { detail, sale: commitSale };
  const reopen = () => { if (dialog.kind === "closed" && reopening.current) setDialog(reopening.current); };
  const close = (done = false) => {
    reopening.current = dialog;
    if (displayedDetail && displayedSale) setDialog({ kind: "closed", presaleId: displayedDetail.presale.presale_id, done, detail: displayedDetail, sale: displayedSale });
    else setDialog({ kind: "none" });
  };
  const closed = () => {
    if (dialog.kind === "closed" && currentDialog.current === dialog) setDialog({ kind: "none" });
  };

  /** The facts a form without the dialog is judged by: the same reads the dialog makes when it opens. */
  const quoteSignedIn = viewer.signedIn;
  const readQuote = useCallback(async (presaleId: string, signal: AbortSignal): Promise<CommitFacts | null> => {
    const signedIn = quoteSignedIn;
    const [read, quoteWallet] = await Promise.all([
      sharedCommitSale(queries, api, presaleId),
      signedIn ? readIdentity(signal) : Promise.resolve(null),
    ]);
    const detail = unwrapApiResult(read);
    if (detail.presale.presale_id !== presaleId) return null;
    const quoteSale = commitSaleOf(detail, { suiUsd: null });
    const own = signedIn ? await readViewerFacts(queries, { ...api, signal }, detail, quoteWallet?.address ?? null) : NO_FACTS;
    return commitFactsAt({
      detail,
      sale: quoteSale,
      viewer: commitViewerOf({ wallet: quoteWallet, sale: quoteSale, entry: own.entry, allowlist: own.allowlist }),
      blockers: commitBlockers({
        deployed: presaleDeployed,
        wallet: quoteWallet?.address ?? null,
        allowlistUnreadable: own.allowlistUnreadable,
      }),
      proof: own.proof,
      wallet: quoteWallet,
    }, Date.now());
  }, [api, presaleDeployed, quoteSignedIn, readIdentity, queries]);
  // One quote source per viewer, its answers keyed by that viewer: a sign-in or a sign-out drops every cached answer.
  const quotes = useMemo(() => createCommitQuotes<CommitFacts>({ read: readQuote, client: queries, viewer: walletScope }), [queries, readQuote, walletScope]);
  useEffect(() => () => quotes.dispose(), [quotes]);
  /** A buy ended: every form that read this sale reads it again, the window over a post too while it is open. */
  const readOpenForms = (presaleId: string) => {
    if (quotes.peek(presaleId).facts !== null) void quotes.refresh(presaleId);
    const shown = currentDialog.current;
    if ((shown.kind === "commit" || shown.kind === "sale") && shown.presaleId === presaleId) readAgain();
  };

  const blastWith: ReturnType<typeof createCommitSender> = (...args) => {
    if (sending.current) return Promise.resolve({ ok: false, message: diagnosticMessage("A buy is already on its way. Check your wallet before trying again.", { code: "execution_unconfirmed" }) });
    sending.current = true;
    return createCommitSender({ sameViewer: captureViewer(), stillActive: captureWallet(), api, privy, feel, toast, push, balances, queries, confirmed, readAgain: readOpenForms })(...args)
      .finally(() => { sending.current = false; });
  };

  /** The dialog's own blast: the sale it is showing, and the item it was opened from. */
  const blast: CommitPanelProps["onBlast"] = (input, onPhase) => {
    if (!viewer.signedIn || viewer.sessionPending || !detail || !commitSale) {
      return Promise.resolve({ ok: false, message: diagnosticMessage("This sale could not be read. Close this and try again.", { code: "service_unavailable" }) });
    }
    return blastWith(commitSale, input, dialog.kind === "commit" ? dialog.sourceEntryId : null, facts.proof, throughName, {
      wallet,
      blockers,
      onPhase,
      // The toast says it went in. A dialog opened since then is another one, and stays.
      onConfirmed() {
        if (currentDialog.current === dialog) close(true);
      },
    });
  };

  /*
   * The kit (R3-54): Blast mode's composer and quick blast commit through this
   * host without opening the dialog, and so does hold to blast on every Blast
   * button (R3-13, `use-held-blast.ts`), crediting the post it came through. Its quote reads the same facts the
   * dialog reads when it opens — the sale, the Blast wallet, the viewer's own
   * position and, for an allowlisted sale, their leaf — and its send is
   * `blastWith`, so nothing about the commit itself is new.
   */
  // The kit's send runs the host's blast as it is at the call, not as it was when the kit was made.
  const blastRef = useRef(blastWith);
  useEffect(() => {
    blastRef.current = blastWith;
  });
  const kit = useMemo<CommitKit>(
    () => ({
      signedIn: viewer.signedIn,
      // The shared `/me/wallet` read: a held blast that routes ranks the wallet's coins by it, then reads the paying coin exactly.
      walletCoins: {
        peek: (address) => {
          const state = queries.getQueryState<SocialWallet>(walletQuery(api.getAccessToken).queryKey);
          if (state?.status !== "success" || state.isInvalidated || Date.now() - state.dataUpdatedAt >= VIEWER_STALE_MS) return null;
          return walletCoinsAt(state.data, address);
        },
        read: async (address) => walletCoinsAt(await readViewerWallet(captureViewer(), () => queries.fetchQuery(walletQuery(api.getAccessToken))), address),
      },
      signIn: () => run("openSignIn"),
      deposit: () => run("openDeposit"),
      quotes,
      inputBalance: walletCoinBalanceReader(queries, api.getAccessToken, captureViewer),
      paymentCoin: {
        peek: (type) => {
          const state = queries.getQueryState<Awaited<ReturnType<typeof fetchTradeCoins>>>(queryKeys.tradeCoins(type, null));
          return state && Date.now() - state.dataUpdatedAt < SHARED_READ_MS ? paymentCoinOf(state.data, type) : null;
        },
        read: async (type) => {
          const page = await queries.fetchQuery({
            queryKey: queryKeys.tradeCoins(type, null),
            queryFn: ({ signal }) => fetchTradeCoins({ q: type }, signal),
            staleTime: SHARED_READ_MS,
            retry: false,
          });
          return paymentCoinOf(page, type);
        },
      },
      quotePayment: (body, signal) => requestTradeQuote({ ...api, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) }, body),
      async send(cached, input, options) {
        const facts = commitFactsAt(cached, Date.now());
        if (!viewer.signedIn || viewer.sessionPending) return { status: "refused", message: diagnosticMessage("Sign in before buying.", { code: "unauthorized" }) };
        if (facts.sale === null) return { status: "refused", message: diagnosticMessage("This sale could not be read. Nothing was sent.", { code: "service_unavailable" }) };
        const source = options?.source ?? null;
        const sent = await blastRef.current(facts.sale, input, source?.entryId ?? null, facts.proof, source?.through ?? null, {
          wallet: facts.wallet,
          blockers: facts.blockers,
          onPhase: options?.onPhase,
          onConfirmed: options?.onConfirmed,
        });
        if (!sent.ok) return sent.cancelled ? { status: "refused", message: sent.message ?? null, cancelled: true } : { status: "refused", message: sent.message ?? null };
        return sent.pending ? { status: "pending", digest: sent.digest, message: sent.pending } : { status: "sent", digest: sent.digest };
      },
    }),
    [api, captureViewer, queries, quotes, run, viewer.signedIn, viewer.sessionPending],
  );

  const overlays = useMemo<FeedOverlays>(
    () => ({ openCommit, openSale, openCommitTo, commitKit: kit }),
    [kit, openCommit, openCommitTo, openSale],
  );

  const openDeposit = () => {
    close();
    run("openDeposit");
  };

  const commitOpen = isCommitOpen(dialog, detail);
  const saleOpen = dialog.kind === "sale" && !commitOpen;
  // "7 you follow": the followed backers the viewer read returns (at most 100).
  const followedCount = facts.entry?.following.length ?? 0;

  const node = (
    <>
      {privyMounted ? <PrivyCoinSignerBridge onChange={onPrivy} /> : null}
      {displayedDetail && displayedSale ? (
        <CommitDialog
          key={`commit:${displayedDetail.presale.presale_id}`}
          onRequestOpen={dialog.kind === "closed" && dialog.done ? undefined : reopen}
          blockers={blockers}
          detail={displayedDetail}
          onClosed={closed}
          nowMs={nowMs}
          onBlast={blast}
          onDeposit={openDeposit}
          onReadAgain={readAgain}
          onRequestClose={() => close()}
          open={commitOpen}
          readingAgain={readingAgain}
          followed={followedCount}
          sale={displayedSale}
          through={through}
          viewer={commitViewer}
          walletAddress={wallet?.address}
          walletCoinsState={walletCoinsState}
          walletFee={wallet?.fee}
        />
      ) : null}
      {displayedDetail ? (
        <SaleDialog key={`sale:${displayedDetail.presale.presale_id}`} onClosed={closed} detail={displayedDetail} followed={followedCount} nowMs={nowMs} onRequestClose={() => close()} open={saleOpen} />
      ) : null}
    </>
  );

  return { overlays, node };
}

/** The wallet's coins, only for the address the commit comes from and only with a coin list. */
function walletCoinsAt(wallet: SocialWallet | null | undefined, address: string) {
  return wallet?.address === address && wallet.coins ? walletCoinViews(wallet) : null;
}

function paymentCoinOf(page: Awaited<ReturnType<typeof fetchTradeCoins>> | undefined, coinType: string) {
  const found = page?.coins.find((coin) => coin.coin_type === coinType);
  return found ? tradableCoinView(found) : null;
}

function signerForWallet(wallet: SocialWallet | null, readEmbedded: (address: string) => CommitSigner | null): SponsoredSigner | null {
  return blastWalletSigner(wallet, readEmbedded);
}

/**
 * The success toast's line: what went in, to which sale, through whose post.
 * A routed purchase says what left the wallet and what landed, the sealed
 * commitment, from their atoms and rounded for reading ("Paid 23.54 SUI →
 * 50.05 USDC · PEPE presale", `routedPaidText`); the explorer link has the
 * exact figures.
 */
function contributionSub(
  receipt: ContributionReceipt,
  through: string | null,
  input: Pick<CommitBlastInput, "swapQuoteId" | "paymentSymbol" | "paymentAtoms" | "paymentDecimals">,
  landed: Readonly<{ atoms: bigint; decimals: number }>,
): string {
  const credit = through ? ` · through ${through}’s thesis` : "";
  const { swapQuoteId, paymentSymbol, paymentAtoms, paymentDecimals } = input;
  if (!swapQuoteId || !paymentSymbol || paymentAtoms === undefined || paymentDecimals === undefined) return `${receipt.amount} ${receipt.currency} to the ${receipt.symbol} presale${credit}`;
  const text = routedPaidText({ atoms: BigInt(paymentAtoms), decimals: paymentDecimals, symbol: paymentSymbol }, { ...landed, symbol: receipt.currency });
  return `Paid ${text} · ${receipt.symbol} presale${credit}`;
}

function createCommitSender({ sameViewer, stillActive, api, privy, feel, toast, push, balances, queries, confirmed, readAgain }: Readonly<{
  /** Both taken at the press: whether the same account is signed in, and whether it still trades with this wallet. */
  sameViewer: () => boolean;
  stillActive: (address: string) => boolean;
  api: SocialApiOptions;
  privy: RefObject<PrivyCoinSigner | null>;
  feel: ReturnType<typeof useFeelSound>;
  confirmed: RefObject<Set<string>>;
  /** Every open form of this sale reads it again: a buy moved it, or it moved before the buy came. */
  readAgain: (presaleId: string) => void;
  toast: ReturnType<typeof useToast>;
  push: ReturnType<typeof useRoutePush>;
  balances: Balances;
  queries: QueryClient;
}>) {
  /** The way to the presale's page, unless the trader is on it. */
  const viewPresale = (presaleId: string) => {
    const href = `/presale/${presaleId}`;
    return window.location.pathname === href ? undefined : { label: "View presale", onClick: () => push(href) };
  };
  /** A buy went in, or may have: the wallet, the page and then the forms read again. */
  const moved = (presaleId: string) => {
    void Promise.resolve().then(() => balances.changed({ kind: "commit", presaleId })).catch(() => {}).then(() => readAgain(presaleId));
  };
  const showConfirmation = (receipt: ContributionReceipt, digest: string, onConfirmed: (() => void) | undefined, through: string | null, input: CommitBlastInput, landed: Readonly<{ atoms: bigint; decimals: number }>) => {
    // Once execution succeeds, feedback must never make it look retryable.
    try { onConfirmed?.(); } catch { /* The toast still confirms this contribution. */ }
    try {
      toast("Contribution confirmed", {
        sub: contributionSub(receipt, through, input, landed),
        id: `commit:${digest}`,
        transaction: { digest, status: "confirmed" },
        also: viewPresale(receipt.presaleId),
      });
      feel.play({ kind: "land" });
    } catch { /* The confirmed transaction remains successful. */ }
  };
  return async (
    target: NonNullable<ReturnType<typeof commitSaleOf>>,
    input: CommitBlastInput,
    sourceEntryId: string | null,
    proof: AllowlistProof | null,
    /** The toast's "through <name>'s post": the post this blast came through, when it names someone. */
    through: string | null,
    /**
     * The wallet and the blockers this blast is judged by: the dialog's own
     * reads, a held post's, or a Blast-mode quote's (R3-54). Passed, never
     * taken from whichever sale the dialog last read.
     */
    from: Readonly<{ wallet: SocialWallet | null; blockers: readonly CommitBlocker[]; onPhase?: (phase: CommitPhase) => void; onConfirmed?: () => void }>,
  ): Promise<Readonly<{ ok: true; digest: string; pending?: string } | { ok: false; message?: string; cancelled?: true }>> => {
    const wallet = from.wallet;
    const address = wallet?.address ?? null;
    // The embedded wallet's signer is the withdraw sheet's, which signs bytes
    // and executes nothing: exactly the sponsored arm of `CommitSigner`, the only one a commit takes.
    const readEmbedded = (verifiedAddress: string) => privy.current?.signer(verifiedAddress) ?? null;
    const signer = signerForWallet(wallet, readEmbedded);
    if (!signer || !address || signer.address !== address) {
      feel.play({ kind: "error" });
      return { ok: false, message: diagnosticMessage("Your Blast wallet is not ready. Reload and try again.", { code: "blast_wallet_missing" }) };
    }
    const { runCommitFor } = await loadCommitRun();
    const before = committedAtoms(queries, target.presaleId);
    const result = await sendOwnCommitment(target.presaleId, () => runCommitFor({
      api,
      signer,
      blockers:
        input.payWith === target.quoteCoin ? from.blockers : [...from.blockers, "swap_unavailable" as const],
      sale: target,
      input,
      sourceEntryId,
      allowlist: proof,
      onPhase: from.onPhase,
      canSubmit: () => sameViewer() && stillActive(address),
    }));
    if (result.status === "pending") {
      try { toast("Contribution pending", { id: `commit:${result.digest}`, sub: result.message, transaction: { digest: result.digest, status: "pending" } }); } catch { /* Recovery remains pending if feedback is unavailable. */ }
      moved(target.presaleId);
      return { ok: true, digest: result.digest, pending: result.message };
    }
    if (result.status !== "sent") {
      if (!(result.status === "refused" && result.cancelled)) readAgain(target.presaleId);
      return unsentCommit(result, () => void refreshWalletCoinBalance(queries, address), () => feel.play({ kind: "error" }));
    }
    if (confirmed.current.has(result.digest)) return { ok: true, digest: result.digest };
    confirmed.current.add(result.digest);
    // What landed is the built commitment (the swap's sealed `min_out` for a routed one), never the amount asked, less
    // what a capped sale hands back.
    const landed = { atoms: acceptedAtoms(target, BigInt(result.amount)), decimals: target.quoteDecimals ?? COMMIT_COIN_DECIMALS[target.quoteCoin] ?? 0 };
    showConfirmation(contributionReceipt(target, landed.atoms.toString()), result.digest, from.onConfirmed, sourceEntryId === null ? null : through, input, landed);
    recordLandedBuy(queries, target, BigInt(before) + landed.atoms);
    moved(target.presaleId);
    return { ok: true, digest: result.digest };
  };
}

function useCommitReadView(sale: SaleState, wallet: SocialWallet | null, facts: ViewerFacts, presaleDeployed: boolean, dialog: Dialog, callsign: string | null, nowMs: number) {
  // The window over a post has nothing around it that reads the sale, so it asks while it is open.
  const open = dialog.kind === "commit" || dialog.kind === "sale";
  const newer = useSaleAround(open ? dialog.presaleId : "", { active: open, reads: open });
  const detail = useMemo(() => (sale.status === "ready" ? withRaise(sale.detail, newer) : null), [newer, sale]);
  const commitSale = useMemo(() => (detail ? commitSaleOf(detail, { suiUsd: null }, nowMs) : null), [detail, nowMs]);
  const commitViewer = useMemo(
    () => commitViewerOf({ wallet, sale: commitSale, entry: facts.entry, allowlist: facts.allowlist }),
    [commitSale, facts.allowlist, facts.entry, wallet],
  );
  const blockers = useMemo<readonly CommitBlocker[]>(
    () => commitBlockers({ deployed: presaleDeployed, wallet: wallet?.address ?? null, allowlistUnreadable: !!commitSale?.allowlisted && facts.allowlistUnreadable }),
    [commitSale?.allowlisted, facts.allowlistUnreadable, presaleDeployed, wallet?.address],
  );

  const source = dialog.kind === "commit" ? dialog.source : null;
  const throughName = sourceThroughName(source, callsign);
  const sourceActor = source?.actor;
  const through =
    throughName && sourceActor?.type === "account"
      ? {
        name: throughName,
        avatar: (
          <PersonAvatar
            person={{ callsign: sourceActor.callsign, avatar_url: sourceActor.avatar_url }}
            size={26}
          />
        ),
      }
      : null;

  return { detail, commitSale, commitViewer, blockers, through, throughName };
}

function useCommitDialogRead(dialogSaleId: string | null, api: SocialApiOptions, queries: QueryClient, viewer: SocialViewer, readIdentity: () => Promise<SocialWallet | null>) {
  const scope = viewer.signedIn && !viewer.sessionPending ? walletIdentityScope(viewer) : null;
  const [saleRead, setSaleRead] = useState<Readonly<{ presaleId: string; state: SaleState }> | null>(null);
  const [privateRead, setPrivateRead] = useState<Readonly<{ scope: string; presaleId: string; wallet: SocialWallet | null; facts: ViewerFacts }> | null>(null);
  const [reads, setReads] = useState(0);
  const [readingAgain, setReadingAgain] = useState(false);
  useEffect(() => {
    if (!dialogSaleId) return;
    const controller = new AbortController();
    const signal = controller.signal;
    let cancelled = false;
    void (async () => {
      const pendingWallet = scope === null ? null : readIdentity();
      const read = await sharedCommitSale(queries, api, dialogSaleId);
      if (cancelled) return;
      if (read.status !== "ok") {
        // A sale already on screen stays there, with what the form says about the last buy.
        setSaleRead((last) => last?.presaleId === dialogSaleId && last.state.status === "ready" ? last : { presaleId: dialogSaleId, state: { status: "error" } });
        return;
      }
      setSaleRead({ presaleId: dialogSaleId, state: { status: "ready", detail: read.body } });
      if (scope === null) return;
      const walletRead = await pendingWallet;
      const nextFacts = await readViewerFacts(queries, { ...api, signal }, read.body, walletRead?.address ?? null);
      if (cancelled) return;
      setPrivateRead({ scope, presaleId: dialogSaleId, wallet: walletRead, facts: nextFacts });
    })().finally(() => { if (!cancelled) setReadingAgain(false); });
    return () => { cancelled = true; controller.abort(); };
  }, [dialogSaleId, api, queries, readIdentity, reads, scope]);

  const sale: SaleState = saleRead?.presaleId === dialogSaleId && saleRead !== null ? saleRead.state : { status: "loading" };
  const ownRead = scope !== null && privateRead?.scope === scope && privateRead.presaleId === dialogSaleId ? privateRead : null;
  const walletCoinsState: "loading" | "ready" | "unavailable" = viewer.sessionPending || (scope !== null && ownRead === null) ? "loading" : ownRead?.wallet?.address ? "ready" : "unavailable";
  return { sale, wallet: ownRead?.wallet ?? null, facts: ownRead?.facts ?? NO_FACTS, walletCoinsState, readingAgain, readAgain: () => { setReadingAgain(true); setReads((count) => count + 1); } };
}

function isCommitOpen(dialog: Dialog, detail: CommitSaleRead | null): boolean {
  return dialog.kind === "commit" || (dialog.kind === "sale" && detail?.presale.phase === "open");
}

/** A commit that did not go out. A no in the wallet is a cancel, not a failure: no error sound (as the trade path does). */
function unsentCommit(result: Exclude<CommitResult, { status: "sent" | "pending" }>, refreshBalance: () => void, playError: () => void) {
  if (result.status === "failed" && result.code === "insufficient_balance") refreshBalance();
  if (result.status === "refused" && result.cancelled) return { ok: false, message: result.message, cancelled: true } as const;
  playError();
  return { ok: false, message: result.status === "blocked" ? undefined : result.message } as const;
}
