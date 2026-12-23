"use client";

import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PlusIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { useCaptureViewerScope, useSignInGate, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { walletIdentityQuery, walletIdentityScope } from "#web/components/social/queries.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useLaunchWallet } from "../activity/wallet-trades.tsx";

import type { SignerKind } from "../transaction/action-machine";
import { useLaunchpadSigners } from "../transaction/LaunchpadSignerProvider";
import { ComposerForm } from "./ComposerForm";
import { postThesis } from "./post-flow";
import { EMPTY_DRAFT, type ComposerDraft, type ComposerResult } from "./theses-model";

type Props = Readonly<{ embedded?: boolean; symbol?: string | null; launchId: string; onPublished: () => void }>;

export function ThesisComposer(props: Props) {
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const signers = useLaunchpadSigners();
  const launcher = useLaunchWallet();
  const active = viewer.signedIn && !viewer.sessionPending && !viewer.signingOut;
  const query = useQuery({
    ...walletIdentityQuery(walletIdentityScope(viewer), viewer.getAccessToken ?? (async () => null)),
    enabled: active,
  }, useAppQueryClient());
  if (gate.sessionPending || viewer.signingOut || (active && query.isPending)) {
    return <KitButton className={toolbar.action} disabled icon={<PlusIcon />} loading loadingLabel="Checking wallet">Write a thesis</KitButton>;
  }
  if (!active) return <KitButtonLink className={toolbar.action} href={gate.signInHref} onClick={gate.openSignIn} prefetch={false}>Sign in to post a thesis</KitButtonLink>;
  const wallet = query.data;
  if (query.isError || !wallet?.address || !wallet.signer || !signers.kinds.includes(wallet.signer)) {
    return <KitButton onClick={() => void query.refetch()} disabled={query.isFetching}>Retry wallet check</KitButton>;
  }
  const creator = wallet.address === launcher;
  return <ActiveComposer key={[props.launchId, viewer.sessionIdentity, wallet.address, wallet.signer, creator].join(":")}
    {...props} address={wallet.address} signer={wallet.signer} creator={creator} />;
}

function ActiveComposer({ launchId, symbol, embedded, onPublished, address, signer: activeSigner, creator }: Props & Readonly<{
  address: string; signer: SignerKind; creator: boolean;
}>) {
  const capture = useCaptureViewerScope();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const signers = useLaunchpadSigners();
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [pending, setPending] = useState<SignerKind | null>(null);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [result, setResult] = useState<ComposerResult | null>(null);
  /** The draft's retry key and the signer of its last failed try (Retry's signer). */
  const [attempt, setAttempt] = useState<Readonly<{ key: string; failed: SignerKind | null }> | null>(null);

  const post = async (signer: SignerKind) => {
    const current = capture();
    const key = attempt?.key ?? crypto.randomUUID();
    setAttempt({ key, failed: null });
    setPending(signer);
    setResult(null);
    return await (async () => {
      const outcome = await postThesis({ draft, launchId, signer, signers, idempotencyKey: key,
        active: { address, current: () => mounted.current && current() }, });
      setProblems(outcome.problems);
      setResult(outcome.result);
      if (outcome.published) {
        // Text typed while the post was on its way stays.
        setDraft((current) => (current === draft ? EMPTY_DRAFT : current));
        setAttempt((current) => (current?.key === key ? null : current));
        onPublished();
      } else if (outcome.result) {
        // An edit while posting dropped the key: the changed text gets a new one.
        setAttempt((current) => (current?.key === key ? { key, failed: signer } : current));
      }
    })().finally(() => {
      setPending(null);
    });
  };

  const change = (next: ComposerDraft) => {
    setDraft(next);
    setProblems([]);
    setResult(null);
    setAttempt(null);
  };

  const failed = attempt?.failed ?? null;
  return (
    <ComposerForm
      embedded={embedded}
      symbol={symbol}
      draft={draft}
      signer={activeSigner}
      creator={creator}
      pending={pending}
      problems={problems}
      result={result}
      onChange={change}
      onPost={(signer) => void post(signer)}
      onRetry={failed ? () => void post(failed) : undefined}
    />
  );
}
