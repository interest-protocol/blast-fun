"use client";

import { notFound } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { startPrivy, usePrivyLoginEvents, usePrivySession } from "#web/components/auth/privy-session.ts";
import { useTransactionDelay } from "#web/components/social/use-transaction-delay.tsx";
import { TelegramPanel, type TelegramStep, type WalletAction, type RecoveryState } from "#web/components/blast-ui/TelegramPanel.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { autoOffer, signerApproval } from "#web/components/telegram/offline-auto.ts";
import { approveBuy, buyView, readBuyReceipt, reviewBuy, type OwnerBuy } from "./owner-buy.ts";
import { linkedAIAccount, telegramClient, type LinkStatus } from "#web/components/telegram/client.ts";

export function TelegramConnect({ depositsEnabled = false, existingSessionOnly = false, offlineAutoAllowed = false }: Readonly<{
  depositsEnabled?: boolean;
  existingSessionOnly?: boolean;
  offlineAutoAllowed?: boolean;
}>) {
  const session = usePrivySession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  function failed() {
    setBusy(false);
    setError(diagnosticMessage("Sign in with an existing Blast account.", { code: "login_failed" }));
  }
  usePrivyLoginEvents((event) => {
    if (event.kind === "login-error" || event.kind === "oauth-error") failed();
    else setBusy(false);
  });
  async function signIn() {
    setBusy(true);
    setError(undefined);
    try {
      const runtime = await startPrivy(session.load);
      if (!runtime.authenticated) runtime.login({ disableSignup: true, loginMethods: ["email", "google", "twitter"] });
      else setBusy(false);
    } catch {
      failed();
    }
  }
  if (!session.ready) return <TelegramPanel step="loading" />;
  if (!session.authenticated || !session.user) {
    if (existingSessionOnly) notFound();
    return <TelegramPanel step="signin" onAction={signIn} busy={busy} error={error} />;
  }
  return <Pairing key={session.user.id} offlineAutoAllowed={offlineAutoAllowed} depositsEnabled={depositsEnabled} />;
}

type PairingState = {
  step: Exclude<TelegramStep, "signin">;
  status?: LinkStatus;
  challenge?: string;
  expires?: number;
  walletAction?: WalletAction;
  showDeposit?: boolean;
  recovery?: RecoveryState;
  buy?: OwnerBuy;
  signer?: "pending" | "uncertain" | "removed";
  disconnected?: boolean;
  error?: string;
};

function canReadReceipt(status: LinkStatus) {
  return status.ownerBuyEnabled || autoOffer(status)?.enabled;
}

function showBuy({ status, buy, signer }: PairingState) {
  if (!status || signer === "uncertain") return false;
  if (buy && "digest" in buy) return canReadReceipt(status);
  return status.ownerBuyEnabled && status.ownerRecoveryEnabled && !status.offlineAuto?.enabled;
}

function pairingControls(state: PairingState, hasWallet: boolean, offlineAutoAllowed: boolean) {
  const { status, step, challenge } = state;
  const chat = status ? "https://t.me/" + status.botUsername : undefined;
  const showSigner = offlineAutoAllowed && (step === "linked" || step === "consent");
  return {
    chatHref: step === "pending" ? chat + "?start=" + challenge : step === "linked" ? chat : undefined,
    telegramId: status?.linked ? status.telegramId : undefined,
    canBuy: hasWallet && showBuy(state),
    canRecover: status?.ownerRecoveryEnabled && (!status.linked || status.aiWallet !== null),
    offer: showSigner ? autoOffer(status) : undefined,
  };
}

function usePairingSession() {
  const { runtime } = usePrivySession();
  const [state, setState] = useState<PairingState>({ step: "loading" });
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  const { expires } = state;
  const latest = useRef(runtime);
  useLayoutEffect(() => {
    latest.current = runtime;
    return () => { latest.current = null; };
  }, [runtime]);

  // Pairing is keyed by DID. A token refresh for the same owner must not restart
  // pairing and rotate the wallet projection in the middle of a signed buy.
  const getAccessToken = useCallback(async () => {
    const active = latest.current;
    if (!active?.authenticated || !active.user) return null;
    const token = await active.getAccessToken();
    return latest.current?.user?.id === active.user.id ? token : null;
  }, []);

  const run = useCallback(async (task: (api: ReturnType<typeof telegramClient>, signal: AbortSignal) => Promise<PairingState>) => {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    try {
      const result = await task(telegramClient(getAccessToken, controller.signal), controller.signal);
      if (!controller.signal.aborted) setState(result);
    } catch (reason) {
      if (controller.signal.aborted) return;
      const code = reason instanceof Error ? reason.message : "";
      if (code === "blast_wallet_missing" || code === "account_required") setState({ step: "missing" });
      else {
        setState((last) => {
          if (last.step === "cancel") return { ...last, error: "Cancellation unconfirmed. Try again." };
          if (last.step === "pending" || last.step === "unconfirmed") {
            return { step: "unconfirmed", status: last.status, challenge: last.challenge, error: "Status unavailable. Try again." };
          }
          return { step: "retry", error: diagnosticMessage("Check the connection before trying again.", { code: "telegram_link_failed" }) };
        });
      }
    }
    // An abort hands ownership to the replacement request or unmounts the panel.
    if (current.current === controller) {
      current.current = null;
      setBusy(false);
    }
  }, [getAccessToken]);

  const refresh = useCallback(() => run(async (api) => {
    const status = await api.status();
    const digest = status.linked && canReadReceipt(status) && status.submittedDigest;
    return {
      status,
      step: status.linked ? "linked" : "consent",
      buy: digest ? { phase: "unknown", digest } : undefined,
    };
  }), [run]);

  useEffect(() => {
    // A discarded Strict Mode mount should never request a Privy token.
    let live = true;
    queueMicrotask(() => { if (live) void refresh(); });
    return () => {
      live = false;
      current.current?.abort();
      current.current = null;
    };
  }, [refresh]);

  const expire = useEffectEvent(() => {
    current.current?.abort();
    current.current = null;
    setState({ step: "loading" });
    void refresh();
  });

  useEffect(() => {
    if (!expires || busy) return;
    const timer = setTimeout(() => expire(), Math.max(0, expires - Date.now()));
    return () => clearTimeout(timer);
  }, [expires, busy]);

  return { runtime, latest, state, setState, busy, setBusy, current, run, refresh, getAccessToken };
}

function Pairing({ depositsEnabled, offlineAutoAllowed }: Readonly<{ depositsEnabled: boolean; offlineAutoAllowed: boolean }>) {
  const { runtime, latest, state, setState, busy, setBusy, current, run, refresh, getAccessToken } = usePairingSession();
  const { step, status, challenge, expires, buy } = state;

  function begin() {
    if (!status) return;
    setBusy(true);
    void run(async (api) => {
      const expires = Date.now() + 300_000;
      const { challenge } = await api.start(status.address);
      return { step: "pending", status, challenge, expires };
    });
  }

  function cancel() {
    if (!challenge || !status) return;
    current.current?.abort();
    current.current = null;
    setBusy(true);
    setState({ step: "cancel", challenge, status });
    void run(async (api) => {
      try {
        await api.cancel(challenge);
      } catch (reason) {
        // The link may have expired or a newer grant may have won the race.
        if (!(reason instanceof Error) || reason.message !== "invalid_request") throw reason;
      }
      const next = await api.status();
      return { status: next, step: next.linked ? "linked" : "consent" };
    });
  }

  function act(code?: string) {
    if (state.signer === "pending") {
      // Disconnect can interrupt verification. A Privy request already sent may still complete.
      current.current?.abort();
      current.current = null;
      setState({ step, status });
    }
    if (step === "consent") return begin();
    if (step === "cancel") return cancel();
    setBusy(true);
    if (!status || (expires && expires <= Date.now())) {
      void refresh();
      return;
    }
    void run(async (api) => {
      if (step === "pending") {
        if (!challenge || !code || !/^[0-9a-f]{16}$/.test(code)) return { ...state, error: "Paste the 16-character code." };
        // A lost response can hide a committed grant. Never resubmit the code automatically.
        let rejected = false;
        try {
          await api.confirm(challenge, code);
        } catch (reason) {
          rejected = reason instanceof Error && reason.message === "invalid_request";
        }
        const next = await api.status();
        if (next.linked) return { status: next, step: "linked" };
        if (rejected && status.address === next.address && status.botUsername === next.botUsername) {
          return { ...state, error: "Check the code or cancel this link and start again." };
        }
        return { step: "unconfirmed", status, challenge };
      }
      if (step === "linked" && status.grantId) {
        return disconnect(api, status.grantId);
      }
      const next = await api.status();
      return { status: next, step: next.linked ? "linked" : "consent" };
    });
  }

  const account = linkedAIAccount(status, depositsEnabled);
  const receipt = buy && "digest" in buy ? buy : undefined;
  const { chatHref, telegramId, canBuy, canRecover, offer } = pairingControls(state, !!account?.wallet, offlineAutoAllowed);

  const checkOnReturn = useEffectEvent(() => {
    // A GET rotates the transaction projection. Leave any active buy review alone.
    if (document.visibilityState === "visible" && offer && buy?.phase !== "review") checkSigner();
  });
  useEffect(() => {
    function onReturn() { checkOnReturn(); }
    document.addEventListener("visibilitychange", onReturn);
    return () => document.removeEventListener("visibilitychange", onReturn);
  }, []);

  function checkSigner() {
    if (current.current) return;
    setState({ step, status, buy: receipt, signer: "pending" });
    void refresh();
  }

  function updateSigner(click: MouseEvent) {
    if (!status || !offer || current.current || state.signer === "uncertain") return;
    setState({ step, status, buy: receipt, signer: "pending" });
    void run(async (_api, signal) => {
      try {
        const active = latest.current;
        if (!active?.authenticated || !active.setTelegramSigner) throw Error("Session unavailable");
        const next = await active.setTelegramSigner(click, status, signal);
        return { step, status: next, buy: receipt, signer: offer.enabled ? "removed" : undefined };
      } catch {
        return { step, status, buy: receipt, signer: "uncertain", error: "Signer status unconfirmed. Check status before trading." };
      }
    });
  }

  function recover() {
    if (!status?.ownerRecoveryEnabled || !runtime?.user || current.current) {
      return;
    }

    const user = runtime.user;
    setBusy(true);
    setState({ step, status, buy: receipt, recovery: "opening" });
    void run(async (api, signal) => {
      try {
        const owner = await api.recoverAIWallet();
        signal.throwIfAborted();
        const target = { ...owner, userId: user.id, mainAddress: status.address };
        if (status.aiWallet && status.aiWallet.address !== owner.address) {
          return { step, status, buy: receipt, recovery: "failed" };
        }
        await runtime.openSuiRecovery(target, signal);
        return { step, status, buy: receipt, recovery: "closed" };
      } catch {
        return { step, status, buy: receipt, recovery: "failed" };
      }
    });
  }

  function manageWallet(action: WalletAction) {
    if (step !== "linked" || !account || current.current) {
      return;
    }

    setBusy(true);
    setState({ step, status, buy: receipt, walletAction: action });
    void run(async (api) => {
      if (action === "create" && account.wallet === null) {
        // Creation may have succeeded even if we lost the POST response. Only trust a fresh read.
        await api.createAIWallet(account.grantId, account.telegramId).catch(() => undefined);
      }

      const next = await api.status();
      if (!next.linked) {
        return { status: next, step: "consent" };
      }

      const verified = linkedAIAccount(next, depositsEnabled);
      if (verified?.grantId !== account.grantId || verified.telegramId !== account.telegramId || next.address !== status?.address) {
        return { status: next, step: "linked", error: "Couldn’t verify this AI wallet. Check your connection." };
      }
      if (action === "create" && !verified.wallet) {
        return { status: next, step: "linked", error: "Wallet creation unconfirmed. Refresh before trying again." };
      }
      if (account.wallet && verified.wallet?.address !== account.wallet.address) {
        return { status: next, step: "linked", error: "AI wallet changed. Check the wallet before depositing." };
      }

      const showDeposit = action === "deposit" && verified.wallet?.depositEnabled === true;
      return { status: next, step: "linked", showDeposit, buy: receipt };
    });
  }

  const review = buy?.phase === "review" ? buy.review : undefined;
  useEffect(() => {
    if (!review) return;
    const timer = setTimeout(() => {
      setState((last) => last.buy?.phase === "review" && last.buy.review === review
        ? { ...last, buy: { phase: "expired" } }
        : last);
    }, Math.max(0, review.expiresAtMs - Date.now()));
    return () => clearTimeout(timer);
  }, [review, setState]);

  function openBuy() {
    const userId = runtime?.user?.id;
    if (current.current || !userId || !status?.ownerBuyEnabled) return;
    setBusy(true);
    setState({ step, status, buy: { phase: "loading" } });
    void run(async (api) => ({ step, status, buy: await reviewBuy(api, status, userId, () => latest.current) }));
  }

  function confirmBuy(click: MouseEvent) {
    if (current.current || !status?.ownerBuyEnabled || buy?.phase !== "review") return;
    const { review } = buy;
    setBusy(true);
    setState({ step, status, buy: { ...buy, phase: "signing" } });
    // run calls the task synchronously so the signer can consume this exact user gesture.
    void run(async (api, signal) => {
      const outcome = await approveBuy(click, review, api, signal, () => latest.current, () => {
        setState({ step, status, buy: { phase: "submitting", digest: review.digest } });
      });
      return { step, status, buy: outcome };
    });
  }

  function checkReceipt() {
    if (current.current || !status || !canReadReceipt(status) ||
        (receipt?.phase !== "unknown" && receipt?.phase !== "submitted")) return;
    const { digest } = receipt;
    setBusy(true);
    setState({ step, status, buy: { phase: "checking", digest } });
    void run(async (api) => {
      const phase = await readBuyReceipt(api, status, digest).catch(() => null);
      if (!phase) {
        return { step, status, buy: { ...receipt, checkFailed: true } };
      }
      return { step, status, buy: { phase, digest } };
    });
  }

  const delayDialog = useTransactionDelay({ accountId: buy && "review" in buy ? buy.review.accountId : undefined, getAccessToken });
  return (
    <>
      {delayDialog}
      <TelegramPanel
        step={step} error={state.error} busy={busy || state.signer === "pending"} address={status?.address} botUsername={status?.botUsername}
        key={status?.grantId} account={account} onWalletAction={manageWallet} disconnected={state.disconnected}
        telegramId={telegramId}
        signer={state.signer}
        offlineAuto={offer ? {
          address: offer.address, coinType: offer.coinType, expiresAtMs: offer.expiresAtMs, enabled: offer.enabled,
          approval: signerApproval(status), terms: offer.terms, revokeOnly: offer.revokeOnly, onChange: updateSigner, onRefresh: checkSigner,
        } : undefined}
        ownerBuy={canBuy ? {
          view: buy ? buyView(buy) : { phase: "idle" },
          onOpen: openBuy,
          onConfirm: confirmBuy,
          onCheckReceipt: checkReceipt,
          onDismiss: () => { if (!current.current) setState({ step, status }); },
        } : undefined}
        recovery={state.recovery} onRecover={canRecover ? recover : undefined}
        walletAction={state.walletAction} showDeposit={!busy && state.showDeposit}
        onAction={act} chatHref={chatHref} onCancel={cancel}
      />
    </>
  );
}

async function disconnect(api: ReturnType<typeof telegramClient>, grantId: string): Promise<PairingState> {
  // A dropped reply cannot tell us whether the grant still exists.
  await api.disconnect(grantId).catch(() => undefined);
  const status = await api.status();
  if (!status.linked) {
    return { status, step: "consent", disconnected: true };
  }

  const error = status.grantId === grantId
    ? "Telegram is still connected. Try disconnecting again."
    : "A new Telegram link is active. Check it before disconnecting.";
  return { status, step: "linked", error };
}
