"use client";

import { PoolFeeSkeleton } from "#web/components/blast-ui/blocks/coin/PoolFeeSkeleton.tsx";

import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { SigningChainConfig } from "@blast/core/modules/launchpad-coin/signing-chain.ts";
import { defineBlastDeployment } from "@interest-protocol/blast-sdk/deployments";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { isValidTransactionDigest, normalizeSuiAddress } from "@mysten/sui/utils";
import { useQuery } from "@tanstack/react-query";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { mainActionForm } from "#web/components/blast-ui/kit/main-action-form.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { formatDuration } from "#web/components/launchpad/coin/coin-format.ts";
import { feeRouteLabel } from "#web/components/launchpad/coin/coin-view.ts";
import { withCoinSigner } from "#web/components/launchpad/trade/with-coin-signer.tsx";
import { useCoinTradeWallet } from "#web/components/launchpad/trade/CoinTradeSignerProvider.tsx";
import { explorerTransactionUrl } from "#web/components/launchpad/transaction/explorer.ts";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { useLaunchpadSigners } from "#web/components/launchpad/transaction/LaunchpadSignerProvider.tsx";
import { runFreshPreflight } from "#web/components/launchpad/transaction/preflight.ts";
import type { LaunchpadSigner } from "#web/components/launchpad/transaction/signer.ts";
import { useCaptureViewerScope, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { fetchWalletIdentity } from "#web/components/social/coins/coins-client.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useBoundaryClock } from "#web/components/social/use-boundary-clock.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { pollInterval } from "#web/lib/query/polling.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { Fact } from "./CoinPageParts.tsx";
import { controlsPoolFees, editHolderShare, isCurrentFeeAction, poolFeeSplitAdapter, readPoolFeeSplit, reconcileFeeSplit, sameFeeSplit, signFeeUpdate, splitShare, type FeeSplit, type FeeSplitAction, type FeeSplitReceipt } from "./pool-fee-split.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

export type PoolFeeSetup = Readonly<{
  config: SigningChainConfig;
  privyAppId: string | null;
  nonce: string;
}>;

type Props = PoolFeeSetup & Readonly<{
  launchId: string;
  memeSymbol: string;
  quoteSymbol: string;
  open: boolean;
}>;

function readReceipt(key: string): FeeSplitReceipt | null {
  try {
    const [kind, digest, epoch] = window.sessionStorage.getItem(key)?.split(":") ?? [];
    if ((kind === "schedule" || kind === "cancel" || kind === "apply") && digest && isValidTransactionDigest(digest)) {
      return { kind, digest, maxEpoch: epoch && /^\d+$/.test(epoch) ? epoch : null };
    }
  } catch {
    // When storage is unavailable, the current panel can still check its receipt.
  }
  return null;
}

function rememberReceipt(key: string, tx: FeeSplitReceipt) {
  try {
    window.sessionStorage.setItem(key, `${tx.kind}:${tx.digest}:${tx.maxEpoch ?? ""}`);
  } catch {
    // Keep the receipt in the panel when storage is disabled.
  }
}

function clearReceipt(key: string, digest: string) {
  try {
    if (readReceipt(key)?.digest === digest) window.sessionStorage.removeItem(key);
  } catch {
    // Storage can be disabled or become unavailable after a write.
  }
}

const APPROVAL_WINDOW_MS = 120_000;
const ZERO_BPS = BigInt(0);

const success = { schedule: "Fee split scheduled.", cancel: "Scheduled split cancelled.", apply: "New fee split applied." } as const;

export const CoinPoolFeeSplit = withCoinSigner(PoolFeeSplit, (props) => ({
  privyAppId: props.privyAppId, nonce: props.nonce, network: props.config.network,
}));

function SplitRows({ split }: Readonly<{ split: FeeSplit }>) {
  const creatorBps = splitShare(split, "Owner");
  const holderBps = splitShare(split, "HolderRewards");
  const otherRoutes = split.routes.filter(({ destination, bps }) =>
    bps > ZERO_BPS && destination.kind !== "Owner" && destination.kind !== "HolderRewards");
  return <dl className={styles.facts}>
    {creatorBps > ZERO_BPS && <Fact label="Creator">{bpsPercent(creatorBps)}</Fact>}
    {holderBps > ZERO_BPS && <Fact label="Holder rewards">{bpsPercent(holderBps)}</Fact>}
    {otherRoutes.map(({ destination, bps }) => (
      destination.kind === "Address"
        ? <div key={destination.address}><dt><CopyAddress value={destination.address} label="Recipient" copyLabel="Copy fee recipient address" /></dt><dd>{bpsPercent(bps)}</dd></div>
        : <Fact key={destination.kind} label={feeRouteLabel(destination)}>{bpsPercent(bps)}</Fact>
    ))}
  </dl>;
}

type SplitDraft = Readonly<{ value: string; current: FeeSplit; identity: string }>;

function useFeeUpdate({ config, launchId, open }: Props) {
  const { network, baseUrl, manifest, mode } = config;
  const client = useMemo(() => new SuiGrpcClient({ network, baseUrl, format: "text" }), [network, baseUrl]);
  const deployment = useMemo(() => defineBlastDeployment(manifest), [manifest]);
  const queries = useAppQueryClient();
  const wallet = useCoinTradeWallet();
  const { getAccessToken } = useSocialViewer();
  const signers = useLaunchpadSigners();
  const toast = useToast();
  const captureViewer = useCaptureViewerScope();
  const id = useId();
  const walletIdentity = wallet?.identity;
  const currentIdentity = useRef(walletIdentity);
  useLayoutEffect(() => {
    currentIdentity.current = open ? walletIdentity : undefined;
    return () => { currentIdentity.current = undefined; };
  }, [open, walletIdentity]);

  const [draft, setDraft] = useState<SplitDraft | null>(null);
  if (draft && draft.identity !== walletIdentity) setDraft(null);
  const [busy, setBusy] = useState<string | null>(null);
  const running = useRef(false);
  const [message, setMessage] = useState("");
  const receiptKey = `blast:pool-fee-update:${network}:${launchId}`;
  const [receipt, setReceipt] = useState(() => readReceipt(receiptKey));
  const query = useQuery({
    queryKey: ["coin-pool-fee-split", network, deployment.packages.vault.packageId, launchId],
    queryFn: () => readPoolFeeSplit(client, deployment, launchId),
    enabled: open,
    refetchInterval: query => open && controlsPoolFees(query.state.data?.owner, wallet?.address) ? pollInterval(30_000, query) : false,
    staleTime: 0,
    retry: false,
  }, queries);

  function clearBusy() {
    running.current = false;
    setBusy(null);
  }

  async function checkReceipt(tx: FeeSplitReceipt, sameViewer: () => boolean) {
    const result = await reconcileFeeSplit(client, deployment, launchId, tx);
    await query.refetch();
    setMessage(result.status === "succeeded" ? success[tx.kind] : result.message);
    if (result.status === "succeeded" && sameViewer()) toast(success[tx.kind].replace(/\.$/, ""), {
      id: `fee-split:${tx.digest}`, transaction: { digest: tx.digest, status: "confirmed" },
    });
    if (result.status !== "pending") {
      clearReceipt(receiptKey, tx.digest);
      setReceipt((current) => current?.digest === tx.digest ? null : current);
      if (result.status === "succeeded") setDraft(null);
    }
  }

  async function checkAgain(tx: FeeSplitReceipt) {
    if (running.current) return;
    running.current = true;
    setBusy("Checking transaction");
    await checkReceipt(tx, captureViewer())
      .catch(() => setMessage("Couldn’t check the transaction. Try again."))
      .finally(clearBusy);
  }

  const readActive = async () => unwrapApiResult(await fetchWalletIdentity({
    getAccessToken: getAccessToken ?? (async () => null), signal: AbortSignal.timeout(10_000),
  }));

  function openDraft() {
    const signer = signers.current();
    if (!signer || !walletIdentity || running.current || receipt) return;
    running.current = true;
    setBusy("Checking fee rights");
    setMessage("");
    void query.refetch().then(async (fresh) => {
      const active = await readActive();
      if (currentIdentity.current !== walletIdentity) return;
      if (!fresh.isSuccess || !controlsPoolFees(fresh.data.owner, signer.address) ||
        !controlsPoolFees(signer.address, active.address) || active.signer !== signer.kind) {
        setMessage("Couldn’t verify fee rights for this wallet.");
        return;
      }
      if (fresh.data.vault.pendingFeeSplit) return;
      const current = fresh.data.vault.feeSplit;
      setDraft({ identity: walletIdentity, current, value: bpsPercent(splitShare(current, "HolderRewards")).slice(0, -1) });
    }).catch(() => setMessage("Couldn’t verify fee rights for this wallet.")).finally(clearBusy);
  }

  function submit(input: FeeSplitAction) {
    const signer = signers.current();
    if (!signer || !walletIdentity || running.current || receipt) return;
    running.current = true;
    setBusy("Checking fee update");
    setMessage("");
    const sameViewer = captureViewer();
    const walletIsCurrent = () => currentIdentity.current === walletIdentity && signers.current()?.address === signer.address;
    void submitUpdate(signer).catch(() => setMessage("Couldn’t finish the fee update. Try again.")).finally(clearBusy);

    async function submitUpdate(signer: LaunchpadSigner) {
      let approvalProblem: string | null = null;
      const prepared = await runFreshPreflight({
        chain: { client, manifest, mode }, signer, input, reviewId: id, adapter: poolFeeSplitAdapter(launchId),
      });
      if (prepared.outcome.status === "blocked") {
        setMessage(prepared.outcome.block.message);
        await query.refetch();
        return;
      }
      if (!prepared.completion || !prepared.deployment) return;
      const { review } = prepared.outcome;
      const signedEpoch = Transaction.from(review.transactionBytes).getData().expiration?.ValidDuring?.maxEpoch;
      if (signedEpoch == null) throw new Error("Missing fee update expiration");
      const maxEpoch = String(signedEpoch);
      const active = await readActive();
      if (!walletIsCurrent() || !active.address || normalizeSuiAddress(active.address) !== signer.address || active.signer !== signer.kind) {
        setMessage("Your active wallet changed. Review the split and try again.");
        return;
      }
      setBusy("Approve in your wallet");
      const expiresAt = Date.now() + APPROVAL_WINDOW_MS;
      const result = await signFeeUpdate({
        client, signer, review, readActive, canSubmit: walletIsCurrent,
        async recheckAuthority() {
          setBusy("Rechecking fee update");
          const latest = await readPoolFeeSplit(client, deployment, launchId);
          if (!walletIsCurrent() || !controlsPoolFees(latest.owner, signer.address)) {
            approvalProblem = "Your wallet no longer controls this update. Review the split and try again.";
          } else if (Date.now() >= expiresAt || !isCurrentFeeAction(latest.vault, input)) {
            approvalProblem = "The fee update is out of date. Review the current split and try again.";
          }
          if (approvalProblem) throw new Error(approvalProblem);
        },
        onSigned(digest) {
          if (Date.now() >= expiresAt) throw new Error("Fee approval expired");
          const tx = { digest, kind: input.kind, maxEpoch };
          rememberReceipt(receiptKey, tx);
          setReceipt(tx);
        },
      });
      if (result.status === "rejected" || result.status === "signature-failed") {
        setMessage(result.status === "rejected" ? "Wallet request cancelled." : approvalProblem ?? result.message);
        if (approvalProblem) await query.refetch();
        return;
      }
      setBusy("Checking transaction");
      await checkReceipt({ digest: result.digest, kind: input.kind, maxEpoch }, sameViewer);
    }
  }

  return { deployment, query, wallet, draft, setDraft, openDraft, busy, message, receipt, checkAgain, submit };
}

type FeeUpdate = ReturnType<typeof useFeeUpdate>;
type PendingSplit = Extract<FeeSplitAction, { kind: "apply" | "cancel" }>["pending"];

function feeControlsLocked({ busy, receipt, query, wallet }: FeeUpdate) {
  return Boolean(busy || receipt || query.isFetching || query.isError || wallet?.pending);
}

function PoolFeeSplit(props: Props) {
  const { memeSymbol, quoteSymbol } = props;
  const update = useFeeUpdate(props);
  const { deployment, query, wallet, draft, setDraft, openDraft, busy, message, receipt, checkAgain, submit } = update;
  const vault = query.data?.vault;
  const pending = vault?.pendingFeeSplit;
  const owner = query.isSuccess && !wallet?.pending && controlsPoolFees(query.data.owner, wallet?.address);
  const status = <FeeUpdateStatus wallet={wallet} busy={busy} message={message} receipt={receipt} deployment={deployment} checkAgain={checkAgain} />;
  const error = query.isError && <p className={styles.note} role="status">
    {vault ? "Showing the last known split." : "Current split unavailable."}{" "}
    <KitButton variant="text" loading={query.isFetching} loadingLabel="Checking split" onClick={() => void query.refetch()}>Retry</KitButton>
  </p>;
  if (!vault) return <div className={styles.feeSplit}>
    {error || <PoolFeeSkeleton />}
    {status}
  </div>;

  const locked = feeControlsLocked(update);
  const editable = splitShare(vault.feeSplit, "Owner") + splitShare(vault.feeSplit, "HolderRewards");
  const edit = draft && draft.identity === wallet?.identity && sameFeeSplit(draft.current, vault.feeSplit) ? draft : null;
  return (
    <div className={styles.feeSplit}>
      <CurrentSplit vault={vault} memeSymbol={memeSymbol} quoteSymbol={quoteSymbol} />
      {error}
      {pending && <ScheduledSplit pending={pending} updatedAt={query.dataUpdatedAt}
        owner={owner} locked={locked} submit={submit} />}
      {owner && !pending && editable > ZERO_BPS && (
        <FeeSplitEditor draft={edit} current={vault.feeSplit} editable={editable} delay={vault.feeSplitDelayMs}
          locked={locked} busy={Boolean(busy || receipt)} onOpen={openDraft} onDraft={setDraft} onSchedule={(next) => void submit({ kind: "schedule", current: vault.feeSplit, next })} />
      )}
      {status}
    </div>
  );
}

function CurrentSplit({ vault, memeSymbol, quoteSymbol }: Pick<Props, "memeSymbol" | "quoteSymbol"> & Readonly<{
  vault: Awaited<ReturnType<typeof readPoolFeeSplit>>["vault"];
}>) {
  const { quote_bps, meme_bps } = vault.protocolBps;
  const sameShare = meme_bps === quote_bps;
  return <>
    {quote_bps > ZERO_BPS || meme_bps > ZERO_BPS ? <dl className={styles.facts}>
      {quote_bps > ZERO_BPS && <Fact label={sameShare ? "Blast’s share" : `Blast’s share (${quoteSymbol})`}>{bpsPercent(quote_bps)}</Fact>}
      {meme_bps > ZERO_BPS && !sameShare && <Fact label={`Blast’s share (${memeSymbol})`}>{bpsPercent(meme_bps)}</Fact>}
    </dl> : null}
    <p className={styles.note}>Current split after Blast’s fee</p>
    <SplitRows split={vault.feeSplit} />
  </>;
}

function ScheduledSplit({ pending, updatedAt, owner, locked, submit }: Readonly<{
  pending: PendingSplit;
  updatedAt: number;
  owner: boolean;
  locked: boolean;
}> & Pick<FeeUpdate, "submit">) {
  const readyAt = Number(pending.ready_at_ms);
  const ready = useBoundaryClock(readyAt, updatedAt) >= readyAt;
  return <div className={styles.feeChange}>
    <strong>Scheduled split</strong>
    <SplitRows split={pending.value} />
    <p className={styles.note}>{ready ? "Ready to apply" : <>Ready to apply <DateStamp at={readyAt} clock plain /> UTC</>}</p>
    {owner && <div className={styles.feeActions}>
      {ready && <KitButton size="lg" variant="primary" disabled={locked} onClick={() => void submit({ kind: "apply", pending })}>Apply split</KitButton>}
      <KitButton size="lg" disabled={locked} onClick={() => void submit({ kind: "cancel", pending })}>Cancel change</KitButton>
    </div>}
  </div>;
}

function FeeUpdateStatus({ wallet, busy, message, receipt, deployment, checkAgain }: Pick<FeeUpdate,
  "wallet" | "busy" | "message" | "receipt" | "deployment" | "checkAgain"
>) {
  const { explorer: choice } = useDevicePrefs();
  const explorer = receipt ? explorerTransactionUrl(deployment, receipt.digest, choice) : null;
  return <>
    {wallet?.problem && <p className={styles.note} role="status"><DiagnosticText message={wallet.problem} /> <KitButton size="lg" onClick={wallet.retry}>Retry wallet</KitButton></p>}
    {busy && <LoadingIndicator label={busy} />}
    {message && <p className={styles.note} role="status"><DiagnosticText message={message} /></p>}
    {receipt && <div className={styles.feeActions}>
      <KitButton size="lg" disabled={Boolean(busy)} onClick={() => void checkAgain(receipt)}>Check transaction</KitButton>
      {explorer && <TransactionLink href={explorer} />}
    </div>}
  </>;
}

function FeeSplitEditor({ draft, current, editable, delay, locked, busy, onOpen, onDraft, onSchedule }: Readonly<{
  draft: SplitDraft | null;
  current: FeeSplit;
  editable: bigint;
  delay: bigint;
  locked: boolean;
  busy: boolean;
  onOpen(): void;
  onDraft(draft: SplitDraft | null): void;
  onSchedule(next: FeeSplit): void;
}>) {
  const id = useId();
  if (!draft) return <div className={styles.feeActions}>
    <KitButton size="lg" disabled={locked} onClick={onOpen}>Edit split</KitButton>
  </div>;

  const next = editHolderShare(draft.current, draft.value);
  const nextCreatorBps = next ? splitShare(next, "Owner") : ZERO_BPS;
  const changed = next !== null && !sameFeeSplit(next, current);
  const canSchedule = !locked && changed;
  return (
    <form className={styles.feeChange} onKeyDown={mainActionForm.onKeyDown} action={() => {
      if (canSchedule) onSchedule(next);
    }}>
      <label htmlFor={id}>Holder rewards (%)</label>
      <TextField id={id} size="lg" inputMode="decimal" autoComplete="off" disabled={busy} value={draft.value}
        {...decimalFieldProps(value => onDraft({ ...draft, value }), { locked: busy })} aria-describedby={`${id}-fee-range`} aria-invalid={Boolean(draft.value && !next)} />
      <div id={`${id}-fee-range`} className={styles.feeNote}>Enter 0 to {bpsPercent(editable)} with up to two decimals. {next && !changed ? "Change the share to schedule an update." : null}</div>
      {nextCreatorBps > ZERO_BPS && <dl className={styles.facts}><Fact label="New creator share">{bpsPercent(nextCreatorBps)}</Fact></dl>}
      <p className={styles.note}>{formatDuration(delay)} notice before the new split can be applied. Your wallet pays the Sui network fee.</p>
      <div className={styles.feeActions}>
        <KitButton size="lg" variant="primary" type="submit" disabled={!canSchedule} aria-describedby={`${id}-fee-range`}>Schedule split</KitButton>
        <KitButton size="lg" type="button" disabled={busy} onClick={() => onDraft(null)}>Close editor</KitButton>
      </div>
    </form>
  );
}
