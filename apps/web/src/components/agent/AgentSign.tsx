"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { TransactionError } from "@mysten/sui/client";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { AGENT_SIGN_REASONS as R, AgentSignView, type AgentSignState } from "#web/components/blast-ui/blocks/agent/AgentSignView.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "#web/components/social/coins/signers.tsx";
import { blastWalletSigner } from "#web/components/social/commit/commit-signers.ts";
import { createMainnetClient, executeOnFullnode, SETTLE_DELAYS_MS, signExactly } from "#web/components/social/sponsored-transaction.ts";
import { walletIdentityScope } from "#web/components/social/queries.ts";
import { useSignInGate, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useActiveWallet, useActiveWalletQuery } from "#web/components/social/use-active-wallet.ts";
import { telegramClient } from "#web/components/telegram/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { checkOwnerAction, fragmentBytes, readChain, readiness, suiText, typeName, type CheckedAction, type Readiness } from "./owner-action.ts";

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
  if (hash === null) return <PendingPanel label="Reading the link" />;
  const bytes = fragmentBytes(hash);
  const checked = bytes ? checkOwnerAction(bytes) : null;
  if (!bytes || !checked) {
    return <EmptyState page title="This link isn’t a Blast agent action">Ask the agent again for a fresh link.</EmptyState>;
  }
  return <Review key={checked.digest} bytes={bytes} checked={checked} />;
}

const READINESS: Record<Exclude<Readiness["kind"], "ready">, string> = {
  account: R.account,
  stale: R.stale,
  vault: R.vault,
  alias: R.alias,
};

type Outcome = Exclude<AgentSignState, { kind: "signed-out" | "session" | "review" }> | null;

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
  const [outcome, setOutcome] = useState<Outcome>(null);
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
  const chain = useQuery({ ...chainQuery, staleTime: 15_000 }, queries);
  const ai = useQuery({ ...aiQuery, enabled: signedIn, staleTime: 60_000, retry: 1 }, queries);

  const main = wallet.wallet?.address ? normalizeSuiAddress(wallet.wallet.address) : null;
  const privyWallet = wallet.wallet?.signer === "privy";
  const ready = chain.data && main && ai.data ? readiness(checked, chain.data, main, ai.data) : null;
  const failed = wallet.isError || chain.isError || ai.isError;
  const retry = () => {
    void wallet.refetch();
    void chain.refetch();
    void ai.refetch();
  };
  const reason = wallet.isError || chain.isError ? R.read
    : ai.isError ? R.aiRead
    : !main ? (wallet.isPending ? R.wallet : R.noWallet)
    : !privyWallet ? R.privy
    : ai.isSuccess && ai.data === null ? R.noAi
    : !ready ? R.checking
    : ready.kind === "ready" ? null : READINESS[ready.kind];

  async function approve() {
    if (!main || ready?.kind !== "ready" || outcome?.kind === "signing") return;
    setOutcome({ kind: "signing" });
    try {
      // Everything again at the press: the active wallet, the AI wallet, the
      // alias set and the epoch may have changed since the review.
      const [fresh, aiWallet, view] = await Promise.all([
        queries.fetchQuery({ ...walletQuery, staleTime: 0 }),
        queries.fetchQuery({ ...aiQuery, staleTime: 0 }),
        queries.fetchQuery({ ...chainQuery, staleTime: 0 }),
      ]);
      const address = fresh?.address ? normalizeSuiAddress(fresh.address) : null;
      const now = address ? readiness(checked, view, address, aiWallet) : null;
      if (address !== main || fresh?.signer !== "privy" || !aiWallet || now?.kind !== "ready") {
        setOutcome({ kind: "error", message: now && now.kind !== "ready" ? READINESS[now.kind] : "Your wallet changed. Nothing was sent." });
        return;
      }
      const signer = blastWalletSigner(fresh, (at) => privy.current?.signer(at) ?? null);
      if (!signer || normalizeSuiAddress(signer.address) !== main) {
        setOutcome({ kind: "error", message: "Your wallet changed. Nothing was sent." });
        return;
      }
      const signed = await signExactly(signer, bytes);
      if (signed.status !== "signed") {
        setOutcome({ kind: "error", message: signed.reason === "rejected" ? "You cancelled. Nothing was sent." : "Your wallet didn’t sign. Nothing was sent." });
        return;
      }
      const client = createMainnetClient();
      const sent = await executeOnFullnode(client, bytes, signed.signature);
      const executed = sent.executed === "unknown" ? await landed(client, checked.digest) : sent.executed;
      store(null);
      setOutcome({ kind: "done", executed, explorer: `https://suiscan.xyz/mainnet/tx/${checked.digest}` });
    } catch {
      setOutcome({ kind: "error", message: "Couldn’t check your wallet and Sui. Nothing was sent." });
    }
  }

  const state: AgentSignState = gate.sessionPending ? { kind: "session" }
    : !gate.signedIn ? { kind: "signed-out" }
    : outcome ?? { kind: "review", reason, ...(failed ? { retry } : {}) };
  const { action } = checked;
  return <>
    <AgentSignView
      action={action.kind === "withdraw"
        ? { kind: "withdraw", amountText: suiText(action.amount) }
        : { kind: "revoke", venue: typeName(action.venueType), quote: typeName(action.quoteType) }}
      sender={checked.sender}
      gasText={suiText(checked.gasBudget)}
      state={state}
      signInHref={gate.signInHref}
      onSignIn={gate.openSignIn}
      onApprove={() => void approve()}
    />
    {privyMounted ? <PrivyCoinSignerBridge onChange={onPrivy} /> : null}
  </>;
}

/** After an unanswered send: reads the digest a few times, since a lost reply can still land. */
async function landed(client: ReturnType<typeof createMainnetClient>, digest: string): Promise<"success" | "failure" | "unknown"> {
  for (const delay of [0, ...SETTLE_DELAYS_MS]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const result = await client.core.getTransaction({ digest, include: { effects: true } });
      return result.$kind === "Transaction" ? "success" : "failure";
    } catch (error) {
      if (!(error instanceof TransactionError && error.reason === "notFound")) return "unknown";
    }
  }
  return "unknown";
}
