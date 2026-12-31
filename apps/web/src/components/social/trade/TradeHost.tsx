"use client";

import { lookForOpenTrades, type OpenTrade } from "#web/components/launchpad/trade/open-trade.ts";
import { accountSwitchPending, accountSwitchSignal } from "../account-selection.ts";
import { invalidateAfter } from "#web/lib/query/invalidate.ts";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";

import { useFeelSound } from "#web/components/blast-feel/index.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { useBalancesContext, type Balances } from "../coins/balances";
import { loadPrivyKey } from "../coins/load-privy-key";
import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "../coins/signers";
import { quoteWalletQuery } from "../commit/commit-quote";
import { walletIdentityQuery, walletIdentityScope, walletQuery } from "../queries";
import { claimOwnTrade } from "../app-home/own-trades";
import { useCaptureViewerScope, useSocialViewer } from "../SignInGate";
import { requestTradeQuote } from "../trades/trades-client";
import type { TradeKit, TradeSendResult } from "./trade-kit";
import type { TradeRouteFinder } from "./trade-estimate";
import { walletCoinBalanceQuery } from "../coins/use-wallet-coin-balance";
import { readViewerWallet } from "../coins/wallet-read";
import { useWarmThesisTurn } from "../theses/use-theses.ts";
import { useCaptureActiveWallet } from "../use-active-wallet.ts";
import { loadLook, loadResume, loadSigning, loadTrade } from "./load-trade";
import { anySentTrade } from "./sent-trades";
import type { TradeSendDependencies } from "./trade-send";
import { followTrade } from "./trade-settlement";

/** The browser's route estimate, loaded at the first estimate. */
const findBrowserRoute: TradeRouteFinder = (request) => import("./trade-estimate").then(({ findBrowserRoute: find }) => find(request));

/**
 * The shell's trade host (R3-55; the commit dialog's host is the model,
 * `commit/CommitHost.tsx`): the one `TradeKit` every trade surface runs,
 * handed down through `FeedOverlaysProvider` (`useTradeKit()`).
 *
 * - `quote` is R3-30's route through the session helper (`callSocialApi`:
 *   the Privy token or the wallet session's cookie, never a hand-built
 *   header, OA-16). A visitor may quote; the answer is shown, not offered.
 * - `wallet` is the Blast wallet read (`GET /api/social/me/wallet`), shared
 *   by every surface for a few seconds and read again once balances move.
 * - `send` is R3-31's `runTrade`, with the signer read at the press from that
 *   wallet: an embedded Blast wallet signs with Privy's key, a wallet session
 *   signs in Slush, and Blast's gas pool sponsors both. Where the server answers
 *   wallet-pays, the wallet session pays its own fee. It plays the Feel layer's `land` on
 *   a fill and `error` on a refusal (FEEL-LAYER.md: the gate wraps
 *   `executeTrade` with `land`), toasts `Bought 47,566 KSTL for 100 USDC`
 *   with the route and the viewer's explorer, and moves the balances.
 *
 * Trading is not gated on the presale deployment: the route builds and the
 * wallet pays when Blast cannot sponsor (R3-31's `sponsorship_unavailable`).
 * The flow, the signers and the node client are imported when a trade
 * runs, so the SDK, the wallet kit and the transaction builder stay out of
 * a page's first load.
 */

/** How long one wallet read serves every surface (a fresh balance after a trade is asked for explicitly). */
export const TRADE_WALLET_MAX_AGE_MS = 5_000;

export type TradeHostOptions = Readonly<{
  /** The shell's balances (it calls this hook above its own `BalancesProvider`). */
  balances?: Balances;
}>;

export type TradeHostValue = Readonly<{ tradeKit: TradeKit; node: ReactNode }>;

export function useTradeHost({ balances: shellBalances }: TradeHostOptions = {}): TradeHostValue {
  const viewer = useSocialViewer();
  const captureViewer = useCaptureViewerScope();
  const captureWallet = useCaptureActiveWallet();
  const run = useShellActions();
  const toast = useToast();
  const feel = useFeelSound();
  const contextBalances = useBalancesContext();
  const balances = shellBalances ?? contextBalances;
  const privyMounted = usePrivySessionMounted();
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onPrivy = useCallback((signer: PrivyCoinSigner | null) => {
    privy.current = signer;
  }, []);
  const client = useRef<SuiGrpcClient | null>(null);
  const getAccessToken = viewer.getAccessToken;
  const api = useMemo(() => ({ getAccessToken: getAccessToken ?? (async () => null), signal: accountSwitchSignal }), [getAccessToken]);
  const signedIn = viewer.signedIn;
  const viewerKey = walletIdentityScope(viewer);
  // A panel can disappear and return while the same quote is still executing.
  const submitted = useRef(new Map<string, Promise<TradeSendResult>>()).current;

  // One wallet read per few seconds for every surface: the shared `/me/wallet` entry (OA-38). A deposit
  // landing, a withdrawal or a trade going out (the balances moving) marks it stale, so no surface reads
  // the balance from before it moved; a failed read is not kept.
  const queries = useAppQueryClient();
  const warmThesisTurn = useWarmThesisTurn();
  const walletReads = useMemo(() => {
    const query = quoteWalletQuery(walletQuery(api.getAccessToken), TRADE_WALLET_MAX_AGE_MS);
    return {
      get: () => queries.fetchQuery(query).catch(() => null),
      clear: () => void invalidateAfter(queries, { kind: "wallet-stale" }),
    };
  }, [api, queries]);
  const balancesVersion = balances.version;
  const seenVersion = useRef(balancesVersion);
  useEffect(() => {
    if (seenVersion.current === balancesVersion) return;
    seenVersion.current = balancesVersion;
    walletReads.clear();
  }, [balancesVersion, walletReads]);

  // The kit's send runs with the shell as it is at the call.
  const readyViewer = signedIn && !viewer.sessionPending ? viewerKey : null;
  const latest = useRef({ toast, feel, balances, readyViewer });
  useLayoutEffect(() => {
    latest.current = { toast, feel, balances, readyViewer };
  }, [toast, feel, balances, readyViewer]);

  const tradeKit = useMemo<TradeKit>(() => {
    /** The one client of this tab, made at its first use. */
    const chain = (Client: typeof SuiGrpcClient) => {
      if (client.current === null) client.current = new Client({ network: "mainnet", baseUrl: SUI_MAINNET_GRPC_URL });
      return client.current;
    };
    /** The account that may send now, or why none may. */
    const sender = (): Readonly<{ account: string }> | Readonly<{ code: string | null; message: string }> => {
      if (accountSwitchPending()) return { code: null, message: "Switching wallets." };
      if (readyViewer === null || readyViewer !== latest.current.readyViewer) return { code: "sign_in", message: "Sign in before trading." };
      return { account: readyViewer };
    };
    /** The wallet that signs and the balances that move, as they are at the press. */
    const press = (account: string) => {
      const shell = latest.current;
      const sameViewer = captureViewer();
      const stillActive = captureWallet();
      const wallet = readViewerWallet(sameViewer, () => queries.fetchQuery(walletIdentityQuery(account, api.getAccessToken)));
      // Overlap the embedded signer import with the wallet read and transaction build.
      if (privy.current) void loadPrivyKey().catch(() => undefined);
      const signing = (Client: typeof SuiGrpcClient, walletSigner: TradeSendDependencies["walletSigner"]) => ({
        api,
        client: () => chain(Client),
        wallet: async () => {
          const identity = await wallet;
          return account === latest.current.readyViewer ? identity : null;
        },
        stillActive,
        // The withdraw sheet's embedded signer signs bytes and executes nothing: the sponsored arm.
        embedded: (address: string) => {
          const embedded = privy.current?.signer(address) ?? null;
          return embedded?.fee === "sponsored" ? embedded : null;
        },
        walletSigner,
        // A trade can settle after another account signed in: its balances did not move.
        moved: () => {
          if (!sameViewer()) return;
          walletReads.clear();
          shell.balances.changed();
        },
      });
      return { shell, sameViewer, signing };
    };
    return {
      signedIn,
      signIn: () => run("openSignIn"),
      async quote(request, signal) {
        const answer = await requestTradeQuote(signal === undefined ? api : { ...api, signal }, request);
        return answer.status === "ok" ? { status: "ok", quote: answer.body } : answer;
      },
      route: findBrowserRoute,
      wallet: () => (signedIn ? walletReads.get() : Promise.resolve(null)),
      send(input) {
        const now = sender();
        if (!("account" in now)) return Promise.resolve({ status: "refused" as const, ...now });
        const quoteId = input.quote.quote_id === null ? null : `${viewerKey}:${input.quote.quote_id}`;
        const existing = quoteId === null ? undefined : submitted.get(quoteId);
        if (existing) return existing;
        const { shell, sameViewer, signing } = press(now.account);
        const outcome = loadTrade().then(([{ sendTrade }, [{ walletCommitSigner }, { SuiGrpcClient }], flow]) => sendTrade(
          {
            ...signing(SuiGrpcClient, walletCommitSigner),
            suiBalance: (address) => queries.fetchQuery({ ...walletCoinBalanceQuery(address, SUI_COIN_TYPE, api.getAccessToken), staleTime: 0 }).then((balance) => balance.atoms, () => null),
            flow: () => Promise.resolve(flow),
            key: () => crypto.randomUUID(),
            play: (cue) => shell.feel.play(cue),
            toast: (title, options) => {
              if (sameViewer()) shell.toast(title, options);
            },
            own: claimOwnTrade,
            follow: (check) => void followTrade(check, sameViewer),
          },
          { ...input, canSubmit: () => sameViewer() && input.canSubmit?.() !== false },
        ), (): TradeSendResult => {
          // Nothing was sent: the code did not load, so the same quote may be pressed again.
          shell.feel.play({ kind: "error" });
          return { status: "refused", code: null, message: "The trade could not start. Check your connection and try again." };
        });
        if (input.quote.side === "buy") warmThesisTurn();
        if (quoteId !== null) {
          submitted.set(quoteId, outcome);
          void outcome.then((result) => {
            // A real refusal or fee offer can be explicitly submitted again.
            if (result.status === "refused" || result.status === "fee_required") submitted.delete(quoteId);
          }, () => { /* An unknown result must not re-arm this quote. */ });
        }
        return outcome;
      },
      look(place) {
        const settlement = (trade: OpenTrade) => loadLook().then(([{ readOpenTrade }, { SuiGrpcClient }]) => readOpenTrade(chain(SuiGrpcClient), trade));
        // The press, or `resume-sent.ts` after a reload, says how it ended.
        lookForOpenTrades(place, settlement, captureViewer(), () => {});
      },
      async batch() {
        const now = sender();
        if (!("account" in now)) return { refused: now.message };
        const { sameViewer, signing } = press(now.account);
        const [{ walletCommitSigner }, { SuiGrpcClient }] = await loadSigning();
        return { ...signing(SuiGrpcClient, walletCommitSigner), canSubmit: sameViewer };
      },
    };
  }, [api, captureViewer, captureWallet, queries, readyViewer, run, signedIn, submitted, viewerKey, walletReads, warmThesisTurn]);

  // A trade sent before the page was loaded again still says on its coin how it ended.
  useEffect(() => {
    if (readyViewer === null || !anySentTrade()) return;
    void loadResume().then(({ resumeSentTrades }) => resumeSentTrades(tradeKit)).catch(() => undefined);
  }, [readyViewer, tradeKit]);

  const node = privyMounted ? <PrivyCoinSignerBridge onChange={onPrivy} /> : null;
  return { tradeKit, node };
}
