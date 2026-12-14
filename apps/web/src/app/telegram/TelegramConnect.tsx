"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { startPrivy, usePrivyLoginEvents, usePrivySession } from "#web/components/auth/privy-session.ts";
import { TelegramPanel, type TelegramStep } from "#web/components/blast-ui/TelegramPanel.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { telegramClient, type LinkStatus } from "./client.ts";

export function TelegramConnect() {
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
  if (!session.authenticated || !session.user) return <TelegramPanel step="signin" onAction={signIn} busy={busy} error={error} />;
  return <Pairing key={session.user.id} getAccessToken={session.getAccessToken} />;
}

type PairingState = {
  step: Exclude<TelegramStep, "signin">;
  status?: LinkStatus;
  challenge?: string;
  expires?: number;
  error?: string;
};

function Pairing({ getAccessToken }: Readonly<{ getAccessToken: () => Promise<string | null> }>) {
  const [state, setState] = useState<PairingState>({ step: "loading" });
  const [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  const { step, status, challenge, expires } = state;

  const run = useCallback(async (task: (api: ReturnType<typeof telegramClient>) => Promise<PairingState>) => {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    try {
      const result = await task(telegramClient(getAccessToken, controller.signal));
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
    } finally {
      if (current.current === controller) {
        current.current = null;
        setBusy(false);
      }
    }
  }, [getAccessToken]);

  const refresh = useCallback(() => run(async (api) => {
    const status = await api.status();
    return { status, step: status.linked ? "linked" : "consent" };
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

  useEffect(() => {
    if (!expires || busy) return;
    const timer = setTimeout(() => {
      current.current?.abort();
      current.current = null;
      setState({ step: "loading" });
      void refresh();
    }, Math.max(0, expires - Date.now()));
    return () => clearTimeout(timer);
  }, [expires, busy, refresh]);

  function begin() {
    if (!status) return;
    setBusy(true);
    void run(async (api) => {
      const expires = Date.now() + 300_000;
      const { challenge } = await api.start(status.address);
      return { step: "pending", status, challenge, expires };
    });
  }

  function act(code?: string) {
    if (step === "consent") return begin();
    if (step === "cancel") return cancel();
    setBusy(true);
    if (!status || (expires && expires <= Date.now())) return void refresh();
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
      if (step === "linked" && status.grantId) await api.disconnect(status.grantId);
      const next = await api.status();
      return { status: next, step: next.linked ? "linked" : "consent" };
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

  const chat = status ? "https://t.me/" + status.botUsername : undefined;
  const chatHref = step === "pending" ? chat + "?start=" + challenge : step === "linked" ? chat : undefined;
  return (
    <TelegramPanel
      step={step} error={state.error} busy={busy} address={status?.address} botUsername={status?.botUsername}
      onAction={act} chatHref={chatHref} onCancel={cancel}
    />
  );
}
