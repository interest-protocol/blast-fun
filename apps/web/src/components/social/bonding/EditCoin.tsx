"use client";

import { defineBlastDeployment, type BlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LAUNCH_DESCRIPTION_MAX, LAUNCH_NAME_MAX } from "@blast/core/modules/social/launch/model.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { PencilIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitSheet, KitSheetTrigger, KitSheetPopup, KitSheetHeader } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { KitDialogPopup, KitDialogHeader } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { TextArea, TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { CoinTradeSignerProvider, useCoinTradeWallet } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { useLaunchpadSigners } from "#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx";
import { fetchWalletIdentity } from "#web/components/social/coins/coins-client.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { editProblem, readCoinFields, readEditAuthority, sameFields, type CoinFields, type EditTarget } from "./coin-edit.ts";
import { confirmCoinEdit, pendingEdit, recordEdit, submitCoinEdit, type EditReceipt } from "./edit-submit.ts";
import type { PoolFeeSetup } from "./CoinPoolFeeSplit.tsx";
import styles from "./EditCoin.module.css";

type Props = Readonly<{ setup: PoolFeeSetup; visible: boolean; target: EditTarget; symbol: string }>;
type Chain = PoolFeeSetup["config"] & Readonly<{ client: SuiGrpcClient; deployment: BlastDeployment }>;
type EditorProps = Pick<Props, "target" | "symbol"> & Readonly<{ chain: Chain; address: string }>;

export function EditCoin(props: Props) {
  const { privyAppId, nonce, config } = props.setup;
  return <CoinTradeSignerProvider privyAppId={privyAppId} nonce={nonce} network={config.network}>
    <EditAccess {...props} />
  </CoinTradeSignerProvider>;
}

function EditAccess({ setup: { config }, target, visible, symbol }: Props) {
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
  return <Editor key={address} target={target} chain={chain} address={address} symbol={symbol} />;
}

function Editor(props: EditorProps) {
  const { chain, target, address } = props;
  const [open, setOpen] = useState(false);
  const phone = usePhoneLayout();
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
  const body = query.isFetching ? <p role="status">Checking coin details…</p> : query.isSuccess ?
    <EditForm {...props} before={query.data} close={close} /> :
    <div><p role="alert">Couldn’t verify this coin and wallet.</p>
      <KitButton onClick={() => void query.refetch()}>Check again</KitButton></div>;
  return <KitSheet open={open} onOpenChange={setOpen}>
    <KitSheetTrigger aria-label="Edit coin details" render={<KitButton variant="text" size="lg" />}>
      <PencilIcon />Edit
    </KitSheetTrigger>
    {phone ? <KitSheetPopup>
      <KitSheetHeader title="Edit coin" />
      {body}
    </KitSheetPopup> : <KitDialogPopup>
      <KitDialogHeader title="Edit coin" />
      {body}
    </KitDialogPopup>}
  </KitSheet>;
}

type FormProps = EditorProps & { before: CoinFields; close: () => void };
function useSaveCoin({ chain, target, before, address, close }: FormProps) {
  const { getAccessToken } = useSocialViewer();
  const signers = useLaunchpadSigners();
  const router = useRouter();
  const toast = useToast();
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
      if (mounted.current) {
        close();
        toast("Coin updated");
      }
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
  const id = useId();
  const { before, symbol, target } = props;
  const { save, error, status, receipt } = useSaveCoin(props);
  const [draft, setDraft] = useState(receipt?.after ?? before);
  const pending = !!receipt;
  const after = {
    name: draft.name === before.name ? draft.name : draft.name.trim(),
    description: draft.description === before.description ? draft.description : draft.description.trim(),
    iconUrl: draft.iconUrl === before.iconUrl ? draft.iconUrl : draft.iconUrl.trim(),
  };
  const problem = editProblem({ before, after });
  const changed = !sameFields(before, after);
  const disabled = !!status || (!pending && (!!problem || !changed));
  return <form className={styles.form} onSubmit={event => {
    event.preventDefault();
    if (!disabled) void save(after);
  }}>
    <div className={styles.identity}>
      <CoinMark coin={{ key: target.coinType, coinType: target.coinType, iconUrl: before.iconUrl }} size={44} />
      <div><strong>${symbol}</strong><p>The ticker is permanent.</p></div>
    </div>
    <fieldset disabled={!!status || pending}>
      <label htmlFor={id + "-name"}>Name
        <TextField id={id + "-name"} value={draft.name} required maxLength={LAUNCH_NAME_MAX} onChange={event => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <label htmlFor={id + "-description"}>Description
        <TextArea id={id + "-description"} rows={3} resize="none" maxLength={LAUNCH_DESCRIPTION_MAX} value={draft.description}
          onChange={event => setDraft({ ...draft, description: event.target.value })} />
      </label>
      <label htmlFor={id + "-logo"}>Logo URL
        <TextField id={id + "-logo"} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://" value={draft.iconUrl}
          onChange={event => setDraft({ ...draft, iconUrl: event.target.value })} />
      </label>
    </fieldset>
    <p role="status" className={styles.note}>{error || (pending ? "Check the previous transaction before editing again." :
      problem || "Your wallet will ask you to approve the changes on Sui.")}</p>
    <KitButton type="submit" variant="primary" size="xl" block disabled={disabled} loading={!!status} loadingLabel={status}>
      {status || (pending ? "Check transaction" : "Save changes")}
    </KitButton>
  </form>;
}
