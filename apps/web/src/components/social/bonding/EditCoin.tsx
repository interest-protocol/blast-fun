"use client";

import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { defineBlastDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PencilIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitWindow, KitWindowPopup, KitWindowTrigger } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { withCoinSigner } from "#web/components/launchpad/trade/with-coin-signer.tsx";
import { useCoinTradeWallet } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { useLaunchpadSigners } from "#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx";
import { fetchWalletIdentity } from "#web/components/social/coins/coins-client.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { editProblem, readCoinFields, readEditAuthority, sameFields, type CoinFields, type EditTarget } from "./coin-edit.ts";
import { confirmCoinEdit, pendingEdit, recordEdit, submitCoinEdit, type EditReceipt } from "./edit-submit.ts";
import type { PoolFeeSetup } from "./CoinPoolFeeSplit.tsx";
import { CoinBanner } from "./CoinBanner.tsx";
import { useCreatorLinks, type CreatorLinksGate } from "./creator-links.ts";
import { useLogoPick } from "./use-logo-pick.ts";
import { CoinEditForm } from "#web/components/blast-ui/blocks/coin/CoinEditForm.tsx";

type Props = Readonly<{ setup: PoolFeeSetup; visible: boolean; target: EditTarget; symbol: string; bannerGate: CreatorLinksGate }>;
type Chain = PoolFeeSetup["config"] & Readonly<{ client: SuiGrpcClient; deployment: BlastDeployment }>;
type EditorProps = Pick<Props, "target" | "symbol" | "bannerGate"> & Readonly<{ chain: Chain; address: string }>;

export const EditCoin = withCoinSigner(EditAccess, ({ setup }) => ({
  privyAppId: setup.privyAppId, nonce: setup.nonce, network: setup.config.network,
}));

function EditAccess({ setup: { config }, target, visible, symbol, bannerGate }: Props) {
  const wallet = useCoinTradeWallet();
  const chain = useMemo(() => ({
    ...config, deployment: defineBlastDeployment(config.manifest),
    client: new SuiGrpcClient({ network: config.network, baseUrl: config.baseUrl, format: "text" }),
  }), [config]);
  const address = wallet?.address && !wallet.pending ? normalizeSuiAddress(wallet.address) : null;
  const access = useQuery({
    queryKey: ["coin-edit-owner", config.network, chain.deployment.packages.launchpad.packageId, target.launchId, target.coinType, target.capId, address],
    queryFn: async ({ signal }) => (await readEditAuthority(chain, target, signal))?.owner ?? null,
    enabled: visible && !!address,
    staleTime: 0, gcTime: 0,
    refetchInterval: query => visible && address ? pollInterval(30_000, query) : false,
  }, useAppQueryClient());
  if (!address || !access.isSuccess || access.data !== address) return null;
  return <Editor key={address} target={target} chain={chain} address={address} symbol={symbol} bannerGate={bannerGate} />;
}

function Editor(props: EditorProps) {
  const { chain, target, address } = props;
  // Read before the window opens, so the banner is in its place with the other fields.
  useCreatorLinks(props.bannerGate);
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["coin-edit-fields", chain.network, target.launchId, target.capId, address],
    queryFn: async ({ signal }) => {
      const [authority, metadata] = await Promise.all([
        readEditAuthority(chain, target, signal), readCoinFields(chain.client, target.coinType, signal),
      ]);
      if (authority?.owner !== address) throw new Error("Edit permission changed");
      return metadata;
    },
    enabled: open, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false,
  }, useAppQueryClient());
  const close = () => setOpen(false);
  const body = query.isFetching ? <SkeletonLine label="Checking coin details" /> : query.isSuccess ?
    <EditForm {...props} before={query.data} close={close} /> :
    <div><p role="alert">Couldn’t verify this coin and wallet.</p>
      <KitButton onClick={() => void query.refetch()}>Check again</KitButton></div>;
  return <KitWindow open={open} onOpenChange={setOpen}>
    <KitWindowTrigger aria-label="Edit coin details" render={<KitButton variant="text" size="lg" />}>
      <PencilIcon />Edit
    </KitWindowTrigger>
    <KitWindowPopup title="Edit coin">{body}</KitWindowPopup>
  </KitWindow>;
}

type FormProps = EditorProps & { before: CoinFields; close: () => void };
function useSaveCoin({ chain, target, before, address, close }: FormProps) {
  const { getAccessToken } = useSocialViewer();
  const signers = useLaunchpadSigners();
  const router = useRouter();
  const toast = useToast();
  const captureViewer = useCaptureViewerScope();
  const reviewId = useId();
  const mounted = useRef(false);
  const running = useRef(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const receiptKey = `coin-edit:${chain.network}:${target.launchId}:${target.capId}:${address}`;
  const [receipt, setReceipt] = useState(() => pendingEdit(receiptKey));
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function save(after: CoinFields) {
    if (running.current) return;
    running.current = true;
    setError("");
    try {
      await saveOrCheck(after);
    } catch {
      setError("Couldn’t verify the update. Check your connection and try again.");
    }
    running.current = false;
    setStatus("");
  }

  async function saveOrCheck(after: CoinFields) {
    const sameViewer = captureViewer();
    const result = receipt ?? pendingEdit(receiptKey) ?? await submit(after);
    if ("error" in result) return setError(result.error ?? "Couldn’t save changes.");
    setStatus("Confirming changes");
    const confirmation = await confirmCoinEdit(chain, chain.deployment, target, result);
    if (confirmation.status === "succeeded" || confirmation.status === "failed") {
      recordEdit(receiptKey, result, true);
      setReceipt(null);
    }
    if (confirmation.status === "succeeded") {
      router.refresh();
      if (mounted.current) close();
      if (sameViewer()) toast("Coin updated", { id: `coin-edit:${result.digest}`, transaction: { digest: result.digest, status: "confirmed" } });
    } else {
      setError(confirmation.message);
    }
  }

  async function submit(after: CoinFields) {
    const signer = signers.current();
    if (!signer || signer.address !== address) return { error: "Reconnect the wallet that controls this coin." };
    setStatus("Checking changes");
    let saved: EditReceipt | undefined;
    const result = await submitCoinEdit({
      chain, target, signer, reviewId, input: { before, after }, status: setStatus,
      remember(digest) {
        saved = { digest, after };
        recordEdit(receiptKey, saved);
        setReceipt(saved);
      },
      current: () => mounted.current && signers.current()?.address === address,
      readActive: async () => unwrapApiResult(await fetchWalletIdentity({
        getAccessToken: getAccessToken ?? (async () => null), signal: AbortSignal.timeout(10_000),
      })),
    });
    if ("error" in result) {
      if (saved) recordEdit(receiptKey, saved, true);
      setReceipt(null);
      return { error: result.error };
    }
    return { digest: result.digest, after };
  }
  return { save, error, status, receipt };
}

function EditForm(props: FormProps) {
  const { before, symbol, bannerGate } = props;
  const { save, error, status, receipt } = useSaveCoin(props);
  const [draft, setDraft] = useState(receipt?.after ?? before);
  const { getAccessToken } = useSocialViewer();
  const logo = useLogoPick(getAccessToken, draft.iconUrl, iconUrl => setDraft(current => ({ ...current, iconUrl })));
  const pending = !!receipt;
  const after = {
    name: draft.name === before.name ? draft.name : draft.name.trim(),
    description: draft.description === before.description ? draft.description : draft.description.trim(),
    iconUrl: draft.iconUrl === before.iconUrl ? draft.iconUrl : draft.iconUrl.trim(),
  };
  const problem = editProblem({ before, after });
  const changed = !sameFields(before, after);
  const note = error || (pending ? "Check the previous transaction before editing again." :
    problem?.detail || "Your wallet will ask you to approve the changes on Sui.");
  return <CoinEditForm draft={draft} setDraft={setDraft} symbol={symbol} logo={logo} banner={<CoinBanner gate={bannerGate} />}
    problem={problem} changed={changed} status={status} pending={pending} note={note} onSave={() => void save(after)} />;
}
