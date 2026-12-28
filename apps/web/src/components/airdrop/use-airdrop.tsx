"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { blastWalletSigner } from "#web/components/social/commit/commit-signers.ts";
import { PrivyCoinSignerBridge, type PrivyCoinSigner } from "#web/components/social/coins/signers.tsx";
import { refreshWalletCoinBalance, useWalletCoinBalance } from "#web/components/social/coins/use-wallet-coin-balance.ts";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { useCaptureViewerScope, useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { createMainnetClient, signExactly } from "#web/components/social/sponsored-transaction.ts";
import { beforeTransaction } from "#web/components/social/transaction-delay.ts";
import { useActiveWallet, useActiveWalletQuery } from "#web/components/social/use-active-wallet.ts";
import { atomsGrouped } from "@blast/core/web/format.ts";
import { useToast, type ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import { useDebouncedValue } from "#web/lib/use-debounced-value.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { airdropChain, estimateAirdropGas } from "./airdrop-chain.ts";
import { AIRDROP_BATCH_SIZE, batchesOf, draftIssue, parseRows, sameAmountAtoms, totalAtoms, type RecipientList } from "#web/lib/airdrop/airdrop-model.ts";
import { airdropClaim } from "./airdrop-claim.ts";
import { AirdropHeld, AirdropReplaced, AirdropStopped, NOT_SAVED, isSameProgress, newRun, recordPhase, runAirdrop, runDone, runList, runRecipients, runUnit, type AirdropLeft, type AirdropRun, type BatchPhase, type BatchView } from "./airdrop-run.ts";
import { forgetRun, readSavedRun, saveRun } from "./airdrop-storage.ts";
import { useAirdropRows, type AirdropRows } from "#web/lib/airdrop/use-airdrop-rows.ts";

/** The gas estimate waits for typing to stop, then simulates one batch on the node. */
const ESTIMATE_DEBOUNCE_MS = 600;

let client: ReturnType<typeof createMainnetClient> | undefined;
const node = () => (client ??= createMainnetClient());

export const DECLINED = "You declined in your wallet. Batches already sent stay sent; Resume sends the rest.";

type Phases = ReadonlyMap<number, Readonly<{ phase: BatchPhase; message: string | null }>>;

/** The kept airdrop to resume; a paid one stays kept only as a record, so there is nothing to show. */
function readUnfinished(sender: string) {
  const saved = readSavedRun(sender);
  return saved && runDone(saved) ? null : saved;
}

const noToken = async () => null;

const hasEntries = (rows: readonly { address: string; amount: string }[]) => rows.some((row) => row.address || row.amount);

const paidInFull = (outcome: string | AirdropRun): outcome is AirdropRun => typeof outcome !== "string" && runDone(outcome);

function paidToast(run: AirdropRun): Parameters<ShowToast> {
  const paid = runRecipients(run);
  return [`Airdrop sent to ${paid.length} wallet${paid.length === 1 ? "" : "s"}`, {
    id: `airdrop:${run.id}`,
    sub: `${atomsGrouped(totalAtoms(paid), run.decimals)} ${runUnit(run)}`,
    transaction: { digest: run.batches.at(-1)?.digest ?? null, status: "confirmed" },
  }];
}

/** Nothing in flight and the run is this wallet's, so it can be cleared for a new one. */
const clearable = (run: AirdropRun | null, running: boolean, sender: string | null, replaced: string | null): run is AirdropRun =>
  !!run && !running && run.sender === sender && (run.id === replaced || !inFlight(run));

type AirdropList = Pick<AirdropRows, "rows" | "mode" | "amount" | "undo"> & Readonly<{ parsed: RecipientList }>;

/** An airdrop started here and its list as it was then: the draft can still change behind it, by a file that finished loading late. */
type Started = Readonly<{ id: string; list: AirdropList }>;

const listOf = (run: AirdropRun | null, started: Started | null): AirdropList | null => (run && started?.id === run.id ? started.list : null);

/** The airdrop in the card: one kept on this device for the active wallet, resumed or its result shown before any new one. */
function useShownRun(sender: string | null, draftRows: AirdropRows["rows"]) {
  const [run, setRun] = useState<AirdropRun | null>(null);
  const [phases, setPhases] = useState<Phases>(new Map());
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  /** Whether a next list was already waiting behind the airdrop when it finished. */
  const [nextWaits, setNextWaits] = useState<boolean | null>(null);
  function show(next: AirdropRun | null) {
    setRun(next);
    setNextWaits(null);
    setPhases(new Map());
    setError(null);
  }
  if (sender && loadedFor !== sender) {
    setLoadedFor(sender);
    show(readUnfinished(sender));
  }
  // A result stays until the next list. Over an empty form the first wallet typed puts it away; a list that already
  // waited comes with "Send another", so a result never stands beside wallets it did not pay.
  const finished = !!run && runDone(run);
  if (finished && !running) {
    const drafted = hasEntries(draftRows);
    if (nextWaits === null) setNextWaits(drafted);
    else if (drafted && !nextWaits) show(null);
  }
  const cleared = finished && nextWaits === false;
  return { run, setRun, phases, setPhases, running, setRunning, error, setError, finished, unfinished: finished ? null : run, listed: cleared ? null : run, show };
}

/** The wallet that sends, as far as it is read. */
function senderWallet(viewer: ReturnType<typeof useSocialViewer>, active: ReturnType<typeof useActiveWallet>, sender: string | null) {
  return {
    walletKind: active.wallet?.signer ?? null,
    walletError: viewer.signedIn && active.isError && !sender,
    retryWallet: active.refetch,
    walletLoading: viewer.sessionPending || (viewer.signedIn && active.isPending),
  };
}

/** `concurrency`: batches in flight at once after the first (`BLAST_AIRDROP_CONCURRENCY`). */
export function useAirdrop(concurrency: number) {
  const viewer = useSocialViewer();
  const queries = useAppQueryClient();
  const toast = useToast();
  const captureViewer = useCaptureViewerScope();
  const active = useActiveWallet();
  const sender = active.wallet?.address ? normalizeSuiAddress(active.wallet.address) : null;
  const signing = useAirdropSigner();
  const draft = useAirdropDraft(sender);
  const { coin, decimals, parsed, issue, transactions } = draft;

  const { run, setRun, phases, setPhases, running, setRunning, error, setError, finished, unfinished, listed, show } = useShownRun(sender, draft.rows.rows);
  const [started, setStarted] = useState<Started | null>(null);
  /** The earlier airdrop this wallet was just told about: while that shows, the next press leaves it behind. */
  const [leaves, setLeaves] = useState<Readonly<{ sender: string; left: AirdropLeft }> | null>(null);
  const replaces = error !== null && leaves?.sender === sender ? leaves.left : null;
  /** An airdrop a later one took over. Its sender was told how much of it paid, so it may be cleared. */
  const [replaced, setReplaced] = useState<string | null>(null);

  const estimate = useGasEstimate(sender, coin?.coinType ?? null, issue === null && !run ? parsed.recipients : null, transactions);
  const batches = useMemo(() => batchViews(run, phases), [run, phases]);
  const { rows, mode, amount, undo } = draft.rows;
  const draftList: AirdropList = { rows, mode, amount, undo, parsed };
  const startedList = listOf(listed, started);
  // One read back from this device shows its own wallets.
  const recipients = startedList ? undefined : listed?.recipients;
  const keptDecimals = listed?.decimals ?? 0;
  const keptList = useMemo(() => (recipients ? runList({ recipients, decimals: keptDecimals }) : null), [recipients, keptDecimals]);
  /** What a press on Send pays, so one that began over another list sends nothing. */
  const listKey = useMemo(() => recipientsKey(parsed.recipients), [parsed.recipients]);

  // A second click lands before React re-renders `running`: this ref stops it starting a second send.
  const starting = useRef(false);
  /** The wallet the page shows now, for an answer that arrives after a switch. */
  const shownSender = useRef(sender);
  useEffect(() => { shownSender.current = sender; }, [sender]);
  function start(): Promise<void> {
    if (running || starting.current || !sender) return Promise.resolve();
    starting.current = true;
    return send(sender).finally(() => {
      starting.current = false;
    });
  }

  /** The draft as an airdrop, once nothing blocks it. */
  function draftRun(sender: string): AirdropRun | null {
    if (issue !== null || !coin) return null;
    return newRun({
      sender,
      coinType: coin.coinType,
      symbol: coin.symbol,
      unit: coinUnit(coin),
      decimals,
      recipients: parsed.recipients,
      batchSize: AIRDROP_BATCH_SIZE,
    });
  }

  async function send(sender: string) {
    const fresh = !unfinished;
    const prepared = unfinished ?? draftRun(sender);
    if (!prepared) return;
    const list = fresh ? draftList : startedList;
    if (fresh) setStarted({ id: prepared.id, list: draftList });
    if (prepared.sender !== sender) {
      setError(SWITCHED);
      return;
    }
    if (!(await beforeTransaction("Airdrop"))) return;
    setRunning(true);
    setError(null);
    setLeaves(null);
    const owner = prepared.sender;
    const sameViewer = captureViewer();
    const outcome = await withAirdropLock(owner, async () => {
      // Another tab may have sent batches since this one loaded: start from what is kept now. A different
      // kept airdrop, or none, means this tab is stale (another tab finished this one, cleared it, or started another): send nothing.
      const kept = readSavedRun(owner);
      if (fresh && kept && !runDone(kept)) return BUSY;
      if (!fresh && kept?.id !== prepared.id) return STALE;
      const current = fresh || !kept ? prepared : kept;
      if (!saveRun(current)) return NOT_SAVED;
      setRun(current);
      // What this tab saw on an earlier try is over: the record says who is paid.
      setPhases(new Map());
      return runAirdrop(current, {
        // This browser showed its own last airdrop as paid, so nobody has to be asked about that one.
        claim: airdropClaim(viewer.getAccessToken ?? noToken, current, replaces ?? (fresh && kept ? { run_id: kept.id, sent: kept.batches.length } : null)),
        ...airdropChain(node(), owner, current.coinType),
        sign: (bytes) => signing.sign(bytes, owner),
        save(next) {
          const kept = saveRun(next);
          // A wallet switched mid-run shows the new wallet's airdrop; this run still saves its own records.
          setRun((shown) => (shown?.id === next.id ? next : shown));
          return kept;
        },
        update(index, phase, message = null) {
          setPhases((previous) => new Map(previous).set(index, { phase, message }));
        },
        concurrency,
        measuredBudget: fresh && estimate.data?.key === firstBatchKey(parsed.recipients) ? estimate.data.budget : undefined,
      }).catch((failure: unknown) => {
        if (failure instanceof AirdropHeld) {
          const shown = shownSender.current === owner;
          if (shown && failure.earlier) setLeaves({ sender: owner, left: failure.earlier });
          if (shown && failure instanceof AirdropReplaced) setReplaced(current.id);
          // A new airdrop held before its first batch stays a draft: there is nothing to resume.
          const kept = fresh ? readSavedRun(owner) : null;
          if (kept?.id === current.id && kept.batches.every((record) => !record.digest)) {
            forgetRun(owner);
            setRun((shown) => (shown?.id === current.id ? null : shown));
          }
        }
        return failure instanceof AirdropStopped ? failure.message : buildError(failure);
      });
    });
    // An outcome is about the wallet it began with, and Resume there says it again.
    if (shownSender.current === owner) setError(typeof outcome === "string" ? outcome : runProblem(outcome));
    setRunning(false);
    // Every wallet paid: their list clears itself. The run stays kept as paid, so a stale tab's Resume finds
    // nothing to send; the next airdrop overwrites it.
    if (paidInFull(outcome)) {
      if (list) draft.rows.reset(list.rows);
      if (sameViewer()) toast(...paidToast(outcome));
    }
    void refreshWalletCoinBalance(queries, owner, prepared.coinType);
  }

  /** Clears an airdrop with nothing in flight, so a new one can start. One another tab sent more of stays: it says who was paid. */
  async function clear() {
    if (!clearable(run, running, sender, replaced)) return;
    const problem = await withAirdropLock(run.sender, async () => {
      const kept = readSavedRun(run.sender);
      if (kept && !isSameProgress(kept, run)) return STALE;
      forgetRun(run.sender);
      return null;
    });
    if (problem !== null) {
      setError(problem);
      return;
    }
    show(null);
    if (startedList) draft.rows.reset(startedList.rows);
  }

  return {
    ...draft,
    viewer,
    sender,
    ...senderWallet(viewer, active, sender),
    chooseCoin: (next: WalletCoinView) => {
      draft.setCoin(next);
      setError(null);
    },
    estimate,
    run,
    /** What the form shows: the wallets Resume pays, or the draft. */
    list: startedList ?? keptList ?? draftList,
    listKey,
    finished,
    /** The airdrop that is sending or can be resumed. */
    unfinished,
    /** The airdrop whose coin and wallets the form holds: until it is paid, and beside its result while the next list waits. */
    listed,
    batches,
    running,
    error,
    /** The earlier airdrop the next press leaves behind, or null. */
    replaces: replaces?.run_id ?? null,
    start,
    clear,
    /** Puts a finished airdrop's result away. */
    dismiss: () => show(null),
    canClear: clearable(run, running, sender, replaced),
    node: signing.node,
  };
}

/** The coin, the wallet rows and what they add up to; nothing here reads the chain but the balance. */
function useAirdropDraft(sender: string | null) {
  const [coin, setCoin] = useState<WalletCoinView | null>(null);
  const rows = useAirdropRows();
  const decimals = coinDecimals(coin);
  const sameAtoms = rows.mode === "same" ? sameAmountAtoms(rows.amount, decimals) : null;
  // Before a coin is chosen an amount is only checked to be a positive number.
  const rowDecimals = coin ? decimals : null;
  const parsed = useMemo(() => parseRows(rows.rows, rows.mode, rowDecimals, sameAtoms), [rows.rows, rows.mode, rowDecimals, sameAtoms]);
  const balance = useWalletCoinBalance(sender, coin?.coinType ?? "", !!coin);
  const balanceAtoms = balance.status === "ready" ? balance.atoms : null;
  return {
    coin,
    setCoin,
    rows,
    parsed,
    sameAtoms,
    decimals,
    balance,
    balanceAtoms,
    issue: draftIssue({ coinChosen: !!coin, mode: rows.mode, sameAtoms, list: parsed, balanceAtoms }),
    total: totalAtoms(parsed.recipients),
    transactions: batchesOf(parsed.recipients).length,
  };
}

/** An amount of a coin whose decimals are not known is typed and shown in atoms. */
export function coinUnit(coin: WalletCoinView | null): string {
  if (!coin) return "";
  return coin.metadataAvailable === false ? "atoms" : coin.symbol;
}

function coinDecimals(coin: WalletCoinView | null): number {
  if (!coin || coin.metadataAvailable === false) return 0;
  return coin.decimals;
}

/**
 * Signs with the wallet active now, read from the shared cache at each approval, never the one
 * from when Send was pressed. `node` mounts the embedded-wallet bridge when a Privy session exists.
 */
function useAirdropSigner() {
  const queries = useAppQueryClient();
  const activeQuery = useActiveWalletQuery();
  const privyMounted = usePrivySessionMounted();
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onPrivy = useCallback((signer: PrivyCoinSigner | null) => {
    privy.current = signer;
  }, []);
  async function sign(bytes: Uint8Array, owner: string): Promise<string> {
    const current = queries.getQueryData(activeQuery.queryKey) ?? null;
    if (!current?.address || normalizeSuiAddress(current.address) !== owner) throw new AirdropStopped(SWITCHED);
    const signer = blastWalletSigner(current, (address) => privy.current?.signer(address) ?? null);
    if (!signer || normalizeSuiAddress(signer.address) !== owner) throw new AirdropStopped(SWITCHED);
    const signed = await signExactly(signer, bytes);
    if (signed.status === "signed") return signed.signature;
    throw new AirdropStopped(signFailure(signed.reason));
  }
  return { sign, node: privyMounted ? <PrivyCoinSignerBridge onChange={onPrivy} /> : null };
}

function signFailure(reason: string): string {
  if (reason === "rejected") return DECLINED;
  if (reason === "mismatch") return "Your wallet changed the transaction, so it was not sent.";
  return "Your wallet could not sign. Try again.";
}

export type AirdropForm = ReturnType<typeof useAirdrop>;

const SWITCHED = "Your wallet changed. Switch back to the wallet that started this airdrop to resume it.";
const STALE = "This airdrop changed in another tab. Reload to see where it stands.";
const BUSY = "This airdrop is running in another tab. Finish it there, or close that tab and Resume here.";

/** A kept transaction whose outcome is not known yet: clearing it could pay its wallets twice. */
function inFlight(run: AirdropRun): boolean {
  return run.batches.some((record) => record.digest && !record.outcome);
}

/**
 * One tab at a time sends an airdrop for a wallet: two tabs would each build their own
 * transaction for the same unsent batch. The Web Locks API is in every supported browser.
 */
async function withAirdropLock<T>(sender: string, work: () => Promise<T>): Promise<T | string> {
  if (typeof navigator === "undefined" || !navigator.locks) return work();
  return navigator.locks.request(`blast:airdrop:${sender}`, { ifAvailable: true }, (lock) => (lock ? work() : BUSY));
}

function runProblem(run: AirdropRun): string | null {
  if (runDone(run)) return null;
  return run.batches.some((record) => record.outcome === "failure")
    ? "Some batches failed on chain. Resume sends them as new transactions."
    : "Some batches are not confirmed yet. Resume checks them and sends the rest.";
}

function batchViews(run: AirdropRun | null, phases: Phases): BatchView[] {
  if (!run) return [];
  return batchesOf(runRecipients(run), run.batchSize).map((group, index) => {
    const record = run.batches[index]!;
    const live = phases.get(index);
    return { index, recipients: group.length, atoms: totalAtoms(group), phase: live?.phase ?? recordPhase(record), digest: record.digest ?? null, message: live?.message ?? null };
  });
}

/** The first batch's identity: an estimate measured on another list is never used for this one. */
function firstBatchKey(recipients: readonly Readonly<{ address: string; atoms: bigint }>[]): string {
  return recipientsKey(batchesOf(recipients)[0] ?? []);
}

/** The whole airdrop's gas, at most: one simulated batch, once typing stops. */
function useGasEstimate(sender: string | null, coinType: string | null, recipients: readonly Readonly<{ address: string; atoms: bigint }>[] | null, transactions: number) {
  const queries = useAppQueryClient();
  const input = useDebouncedValue(
    useMemo(() => {
      if (!sender || !coinType || !recipients?.length) return null;
      return { sender, coinType, first: batchesOf(recipients)[0]!, transactions, key: firstBatchKey(recipients) };
    }, [sender, coinType, recipients, transactions]),
    ESTIMATE_DEBOUNCE_MS,
  );
  return useQuery({
    queryKey: ["blast", "airdrop", "gas", input?.sender, input?.coinType, input?.transactions, input?.key],
    enabled: input !== null,
    staleTime: 60_000,
    retry: 1,
    queryFn: () => estimateAirdropGas(node(), input!),
  }, queries);
}

/** Every wallet and amount in full: two lists that share a short hash would pass for one. */
function recipientsKey(recipients: readonly Readonly<{ address: string; atoms: bigint }>[]): string {
  return recipients.map(({ address, atoms }) => `${address}:${atoms}`).join();
}

/** A build or node failure in words a trader can act on; the raw message stays out of the page. */
export function buildError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/insufficient|not enough|No valid gas coins/i.test(message)) return "Not enough balance for this airdrop and its network gas.";
  return "The airdrop stopped before finishing. Resume picks up where it left off.";
}
