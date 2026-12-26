"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { approveOwnerAction, reviewReason } from "#web/components/agent/agent-sign-flow.ts";
import { checkOwnerAction, fragmentBytes, readChain, readiness, suiText, typeName, type CheckedAction } from "#web/components/agent/owner-action.ts";
import { AgentSignView, type AgentSignAction, type AgentSignStep } from "#web/components/blast-ui/blocks/agent/AgentSignView.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "#web/components/social/coins/signers.tsx";
import { blastWalletSigner } from "#web/components/social/commit/commit-signers.ts";
import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import { walletIdentityScope } from "#web/components/social/queries.ts";
import { useCaptureViewerScope, useSignInGate, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet, useActiveWalletQuery } from "#web/components/social/use-active-wallet.ts";
import { telegramClient } from "#web/components/telegram/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

/** Keeps the link's bytes across a sign-in round trip, which drops the fragment. */
const STORED = "blast.agent.sign";

function stored(): string {
  try {
    return sessionStorage.getItem(STORED) ?? "";
  } catch {
    return "";
  }
}

function store(hash: string | null) {
  try {
    if (hash) sessionStorage.setItem(STORED, hash);
    else sessionStorage.removeItem(STORED);
  } catch {
    // Storage blocked: the link still works in this tab, only not across a sign-in.
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/**
 * The link's fragment; with none, the one kept before a sign-in; "" when there
 * is neither. A fragment with a `tx` is the link, valid or not.
 */
function currentHash() {
  const hash = window.location.hash;
  return new URLSearchParams(hash.replace(/^#/, "")).has("tx") ? hash : stored();
}

/**
 * `/agent/sign#tx=…`: the Blast agent's withdraw or revoke for a retardio.fun
 * vault, signed by the signed-in Main wallet as the account's AI wallet. The
 * page decodes and checks the bytes itself and signs only after a press, once
 * a fresh read shows Main in the AI wallet's alias set on chain.
 */
export function AgentSign() {
  // Null on the server and during hydration; "" once the client has no link.
  const hash = useSyncExternalStore(subscribe, currentHash, () => null);
  useEffect(() => {
    if (hash && fragmentBytes(hash)) store(hash);
  }, [hash]);
  if (hash === null) return <SkeletonRows count={3} label="Reading the link" />;
  const bytes = fragmentBytes(hash);
  const checked = bytes ? checkOwnerAction(bytes) : null;
  if (!bytes || !checked) {
    return <EmptyState page title="This link isn’t a Blast agent action" action={<KitButtonLink href="/">Back to Home</KitButtonLink>}>Ask the agent again for a fresh link.</EmptyState>;
  }
  return <Review key={checked.digest} bytes={bytes} checked={checked} />;
}

function Review({ bytes, checked }: Readonly<{ bytes: Uint8Array; checked: CheckedAction }>) {
  const gate = useSignInGate();
  const viewer = useSocialViewer();
  const wallet = useActiveWallet();
  const walletQuery = useActiveWalletQuery();
  const queries = useAppQueryClient();
  const privyMounted = usePrivySessionMounted();
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onPrivy = useCallback((signer: PrivyCoinSigner | null) => {
    privy.current = signer;
  }, []);
  const [outcome, setOutcome] = useState<AgentSignStep | null>(null);
  const signedIn = gate.signedIn && !gate.sessionPending;
  const getAccessToken = viewer.getAccessToken;

  const chainQuery = { queryKey: ["agent-sign", "chain", checked.digest], queryFn: () => readChain(createMainnetClient(), checked) };
  const aiQuery = {
    queryKey: ["agent-sign", "ai-wallet", walletIdentityScope(viewer)],
    // The account's AI wallet address, or null when it has none.
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (!getAccessToken) throw new Error("unauthorized");
      const status = await telegramClient(getAccessToken, signal).status();
      if (status.aiWallet === undefined) throw new Error("ai_wallet_unavailable");
      return status.aiWallet?.address ?? null;
    },
  };
  const privyWallet = wallet.wallet?.signer === "privy";
  const chain = useQuery({ ...chainQuery, staleTime: 15_000 }, queries);
  // Only a Blast wallet has the account token the AI wallet read needs.
  const ai = useQuery({ ...aiQuery, enabled: signedIn && privyWallet, staleTime: 60_000, retry: 1 }, queries);
  const explorer = useExplorerUrl("tx", checked.digest);
  const toast = useToast();
  const captureViewer = useCaptureViewerScope();
  const done = useRef(false);
  // The kept link is spent once sent; dropped when the page goes, so the receipt stays meanwhile.
  useEffect(() => () => {
    if (done.current) store(null);
  }, []);

  const main = wallet.wallet?.address ? normalizeSuiAddress(wallet.wallet.address) : null;
  const ready = chain.data && main && ai.data ? readiness(checked, chain.data, main, ai.data) : null;
  const readFailed = wallet.isError || chain.isError;
  const reason = reviewReason({
    readFailed,
    aiFailed: ai.isError,
    main,
    walletPending: wallet.isPending,
    privyWallet,
    aiWallet: ai.data,
    ready,
  });
  const retry = () => {
    void wallet.refetch();
    void chain.refetch();
    void ai.refetch();
  };

  async function approve() {
    if (outcome?.phase === "signing") return;
    if (!main || ready?.kind !== "ready") {
      // Things changed while an error showed: back to the review and its reason.
      setOutcome(null);
      return;
    }
    setOutcome({ phase: "signing" });
    const sameViewer = captureViewer();
    const next = await approveOwnerAction({
      bytes,
      checked,
      main,
      read: () => Promise.all([
        queries.fetchQuery({ ...walletQuery, staleTime: 0 }),
        queries.fetchQuery({ ...aiQuery, staleTime: 0 }),
        queries.fetchQuery({ ...chainQuery, staleTime: 0 }),
      ]),
      signer: (fresh) => blastWalletSigner(fresh, (at) => privy.current?.signer(at) ?? null),
      client: createMainnetClient,
    });
    if (next?.phase === "done") {
      done.current = true;
      // An unknown result stays on the page, which says so with the link.
      if (next.executed !== "unknown" && sameViewer()) toast(sentTitle(checked, next.executed === "success"), {
        tone: next.executed === "success" ? undefined : "error",
        transaction: { digest: checked.digest, status: "confirmed" },
      });
      setOutcome({ ...next, explorer });
    } else {
      setOutcome(next);
    }
  }

  const canRetry = readFailed || (privyWallet && ai.isError);
  return <>
    <AgentSignView
      action={actionView(checked)}
      sender={checked.sender}
      gasText={suiText(checked.gasBudget)}
      step={stepOf(gate, outcome, reason, canRetry ? retry : undefined)}
      signInHref={gate.signInHref}
      onSignIn={gate.openSignIn}
      onApprove={() => void approve()}
    />
    {privyMounted ? <PrivyCoinSignerBridge onChange={onPrivy} /> : null}
  </>;
}

function stepOf(
  gate: Readonly<{ sessionPending: boolean; signedIn: boolean }>,
  outcome: AgentSignStep | null,
  reason: string | null,
  retry: (() => void) | undefined,
): AgentSignStep {
  if (gate.sessionPending) return { phase: "session" };
  if (!gate.signedIn) return { phase: "signed-out" };
  return outcome ?? { phase: "review", reason, ...(retry ? { retry } : {}) };
}

function sentTitle({ action }: CheckedAction, succeeded: boolean): string {
  if (action.kind === "withdraw") return succeeded ? `Withdrew ${suiText(action.amount)}` : "Withdrawal failed on Sui";
  return succeeded ? "Agent access removed" : "Removing access failed on Sui";
}

function actionView({ action }: CheckedAction): AgentSignAction {
  return action.kind === "withdraw"
    ? { op: "withdraw", amountText: suiText(action.amount) }
    : { op: "revoke", venue: typeName(action.venueType), quote: typeName(action.quoteType) };
}
