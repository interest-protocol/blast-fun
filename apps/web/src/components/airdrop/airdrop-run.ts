import { atomsText } from "@blast/core/web/format.ts";
import type { AirdropSendRequest } from "@blast/core/modules/social/contracts/airdrops.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { fromBase64, normalizeStructTag, toBase64 } from "@mysten/sui/utils";
import { Transaction } from "@mysten/sui/transactions";

import { batchesOf, totalAtoms, type Recipient, type RecipientList } from "#web/lib/airdrop/airdrop-model.ts";
import { airdropBatchTransaction, gasToSetAside, lastValidEpoch, runsInParallel, type SetAside } from "./airdrop-transaction.ts";

/**
 * One batch's record, saved before its transaction is sent. The signed bytes stay until
 * the digest settles: a lost reply is answered by sending the same transaction again,
 * which Sui runs at most once, so nobody is paid twice. A new transaction is built for a
 * batch only once the old one failed on chain or its last valid epoch has passed.
 */
export type BatchRecord = Readonly<{
  bytes?: string;
  signature?: string;
  digest?: string;
  lastEpoch?: string;
  outcome?: "success" | "failure";
}>;

export type AirdropRun = Readonly<{
  version: 1;
  id: string;
  sender: string;
  coinType: string;
  symbol: string;
  /** What the amounts count: the coin, or "atoms" for one whose decimals are not known. Missing in records saved before 23 December 2026. */
  unit?: string;
  decimals: number;
  /** `[address, atoms]`, in send order. */
  recipients: readonly (readonly [string, string])[];
  batchSize: number;
  batches: readonly BatchRecord[];
  startedAt: number;
}>;

export type BatchPhase = "waiting" | "signing" | "sending" | "sent" | "failed" | "unconfirmed";

export type BatchView = Readonly<{
  index: number;
  recipients: number;
  atoms: bigint;
  phase: BatchPhase;
  digest: string | null;
  message: string | null;
}>;

export type ChainStatus = "success" | "failure" | "missing" | "unknown";

export type AirdropDeps = Readonly<{
  /** Resolves and builds a batch against the chain (coins, address balances, gas, expiration). */
  build(tx: Transaction): Promise<Uint8Array>;
  epoch(): Promise<bigint>;
  /** The sender's address balances: the airdropped coin's and SUI's. */
  addressBalances(): Promise<Readonly<{ coin: bigint; sui: bigint }>>;
  /**
   * Asks the server whether `send` may go out, and has it written down; without one, whether any could. Throws
   * {@link AirdropHeld} unless it says yes: another browser may have an airdrop of this wallet under way. Returns the transaction that already paid
   * this batch, when there is one.
   */
  claim(send: Readonly<{ batch: number; digest: string }> | null): Promise<string | null>;
  sign(bytes: Uint8Array): Promise<string>;
  /** Sends signed bytes; `unknown` when no answer says whether it ran. */
  execute(bytes: Uint8Array, signature: string): Promise<ChainStatus>;
  status(digest: string): Promise<ChainStatus>;
  /** Keeps the run on this device; false when the browser refused. */
  save(run: AirdropRun): boolean;
  update(index: number, phase: BatchPhase, message?: string | null): void;
  /** Batches signed and in flight at once once the first has run. */
  concurrency: number;
  /** The first batch's simulated gas budget, when the review already measured that same batch. */
  measuredBudget?: bigint;
  signal?: AbortSignal;
  /** Pauses between status checks after a send with no answer; tests pass zeros. */
  settleWaits?: readonly number[];
}>;

/** The wallet declined: the run stops where it is, with nothing half-sent. */
export class AirdropStopped extends Error {}

/** An earlier airdrop its sender leaves behind, and how much of it had paid when they were told. */
export type AirdropLeft = NonNullable<AirdropSendRequest["replaces"]>;

/** The server did not let a batch go out. */
export class AirdropHeld extends AirdropStopped {
  /** False when it gave no answer: it may have written the batch down, so only the same bytes may go out for it. */
  readonly refused: boolean;
  /** The earlier airdrop that paid wallets, for the sender to leave behind. */
  readonly earlier: AirdropLeft | null;
  constructor(message: string, refused: boolean, earlier: AirdropLeft | null = null) {
    super(message);
    this.refused = refused;
    this.earlier = earlier;
  }
}

/** A later airdrop took this one's place: it may send nothing more, and Sui has answered for what it sent. */
export class AirdropReplaced extends AirdropHeld {}

export function runRecipients(run: Pick<AirdropRun, "recipients">): Recipient[] {
  return run.recipients.map(([address, atoms]) => ({ address, atoms: BigInt(atoms) }));
}

/** A kept airdrop's own wallets and amounts, for the form to show instead of its draft: Resume pays these. */
export function runList(run: Pick<AirdropRun, "recipients" | "decimals">) {
  const recipients = runRecipients(run);
  const parsed: RecipientList = { recipients, issues: [], notes: new Map(), repeated: 0, notWallets: 0, unwritten: [] };
  const rows = recipients.map(({ address, atoms }, id) => ({ id, address, amount: atomsText(atoms, run.decimals) }));
  return { rows, mode: "listed", amount: "", undo: null, parsed } as const;
}

/** The unit beside this airdrop's amounts. A record without one and without decimals may count atoms, so it says so. */
export function runUnit(run: Pick<AirdropRun, "symbol" | "unit" | "decimals">): string {
  return run.unit ?? (run.decimals === 0 ? "atoms" : run.symbol);
}

/** Another tab may have sent more of this airdrop, or replaced it: only what is kept says who was paid. */
export function isSameProgress(kept: AirdropRun, shown: AirdropRun): boolean {
  return kept.id === shown.id && JSON.stringify(kept.batches) === JSON.stringify(shown.batches);
}

export function newRun(input: Readonly<{ sender: string; coinType: string; symbol: string; unit: string; decimals: number; recipients: readonly Recipient[]; batchSize: number }>): AirdropRun {
  const recipients = input.recipients.map(({ address, atoms }) => [address, atoms.toString()] as const);
  return {
    version: 1,
    id: crypto.randomUUID(),
    sender: input.sender,
    coinType: normalizeStructTag(input.coinType),
    symbol: input.symbol,
    unit: input.unit,
    decimals: input.decimals,
    recipients,
    batchSize: input.batchSize,
    batches: batchesOf(recipients, input.batchSize).map(() => ({})),
    startedAt: Date.now(),
  };
}

/** The phase a saved record shows before anything runs in this tab. */
export function recordPhase(record: BatchRecord): BatchPhase {
  if (record.outcome === "success") return "sent";
  if (record.outcome === "failure") return "failed";
  if (record.digest) return "unconfirmed";
  return "waiting";
}

export function runDone(run: AirdropRun): boolean {
  return run.batches.every((record) => record.outcome === "success");
}

/**
 * Sends every batch not yet sent. The first runs alone and sets aside, in the sender's own
 * address balance, the coin and gas the rest need; the rest then run side by side, signed
 * one at a time (a wallet shows one approval at a time). A batch that still needs coins
 * runs alone, so no two transactions ever spend the same coin.
 */
export async function runAirdrop(initial: AirdropRun, deps: AirdropDeps): Promise<AirdropRun> {
  let run = initial;
  const recipients = runRecipients(run);
  const groups = batchesOf(recipients, run.batchSize);
  const setRecord = (index: number, record: BatchRecord): boolean => {
    run = { ...run, batches: run.batches.map((current, at) => (at === index ? record : current)) };
    return deps.save(run);
  };

  await Promise.all(run.batches.map((record, index) => (record.digest && !record.outcome ? reconcile(index) : null)));
  const open = run.batches.flatMap((record, index) => (record.outcome === "success" ? [] : [index]));
  if (open.length === 0) return run;
  // Before the wallet is asked to approve anything.
  await deps.claim(null);

  const signLock = lock();
  const aloneLock = lock();
  // The first failure stops the run: no further approval is asked for, and batches already signed finish.
  let halted: unknown = null;
  const [first, ...rest] = open;
  // The rest spend what the first sets aside (or coins it may still hold), so they wait for it to land.
  if (!(await send(first!, rest))) return run;
  const queue = [...rest];
  const worker = async () => {
    while (queue.length > 0 && halted === null) {
      const index = queue.shift()!;
      try {
        await send(index, []);
      } catch (error) {
        halted ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(deps.concurrency, queue.length)) }, worker));
  if (halted !== null) throw halted;
  return run;

  /**
   * A kept transaction with no outcome: recorded if it landed. It is dropped for a new one only
   * when it can no longer run: its last epoch had passed before the node was asked, and two
   * reads apart both find nothing (a lagging node answers once, not twice).
   */
  async function reconcile(index: number) {
    const record = run.batches[index]!;
    const epoch = record.lastEpoch === undefined ? null : await deps.epoch();
    const status = await deps.status(record.digest!);
    if (settled(index, status)) return;
    if (status !== "missing" || epoch === null || epoch <= BigInt(record.lastEpoch!)) return;
    await pause((deps.settleWaits ?? SETTLE_WAITS_MS)[0] ?? 0);
    const again = await deps.status(record.digest!);
    if (settled(index, again) || again !== "missing") return;
    setRecord(index, {});
    deps.update(index, "waiting");
  }

  /** Records a landed transaction's outcome; false while it is not known. */
  function settled(index: number, status: ChainStatus): boolean {
    if (status !== "success" && status !== "failure") return false;
    setRecord(index, { digest: run.batches[index]!.digest, outcome: status });
    deps.update(index, status === "success" ? "sent" : "failed", status === "failure" ? FAILED_ON_CHAIN : null);
    return true;
  }

  /** Sends one batch; true once it is on chain. */
  async function send(index: number, later: readonly number[]): Promise<boolean> {
    deps.signal?.throwIfAborted();
    const record = run.batches[index]!;
    if (record.bytes && record.signature && !record.outcome) return deliver(index, fromBase64(record.bytes), record.signature);
    const tx = airdropBatchTransaction({
      sender: run.sender,
      coinType: run.coinType,
      recipients: groups[index]!,
      setAside: later.length > 0 ? await setAside(index, later) : undefined,
    });
    const bytes = await deps.build(tx);
    if (later.length > 0 || runsInParallel(Transaction.from(bytes).getData())) return signAndDeliver(index, bytes);
    // A batch that needs coins runs alone, built again inside the lock so it sees their latest versions,
    // and the lock is held until it lands: a coin is never in two unsettled transactions.
    return aloneLock(async () => {
      if (halted !== null) throw halted;
      const landed = await signAndDeliver(index, await deps.build(airdropBatchTransaction({ sender: run.sender, coinType: run.coinType, recipients: groups[index]! })));
      if (!landed) halted ??= new AirdropStopped(NOT_CONFIRMED);
      return landed;
    });
  }

  async function setAside(index: number, later: readonly number[]): Promise<SetAside | undefined> {
    const laterAtoms = later.reduce((sum, at) => sum + totalAtoms(groups[at]!), 0n);
    // A resumed run can start on a short batch; the budget is measured on the largest one left.
    const largest = [index, ...later].reduce((best, at) => (groups[at]!.length > groups[best]!.length ? at : best), index);
    const gas = gasToSetAside(deps.measuredBudget ?? await measure(largest), later.length);
    const own = await deps.addressBalances();
    const needed = totalAtoms(groups[index]!) + laterAtoms;
    const sui = run.coinType === SUI_COIN_TYPE;
    const coinReady = own.coin >= needed + (sui ? gas : 0n);
    const gasReady = sui ? coinReady : own.sui >= gas;
    if (coinReady && gasReady) return undefined;
    return { coinAtoms: coinReady && !sui ? 0n : laterAtoms, gasAtoms: gasReady && !sui ? 0n : gas };
  }

  async function measure(index: number): Promise<bigint> {
    const probe = await deps.build(airdropBatchTransaction({ sender: run.sender, coinType: run.coinType, recipients: groups[index]! }));
    return BigInt(Transaction.from(probe).getData().gasData.budget!);
  }

  async function signAndDeliver(index: number, bytes: Uint8Array) {
    const signature = await signLock(async () => {
      deps.signal?.throwIfAborted();
      if (halted !== null) throw halted;
      deps.update(index, "signing");
      try {
        return await deps.sign(bytes);
      } catch (error) {
        deps.update(index, "waiting");
        throw error;
      }
    });
    const data = Transaction.from(bytes).getData();
    const digest = await Transaction.from(bytes).getDigest();
    const lastEpoch = lastValidEpoch(data);
    // Nothing is sent that a reload could not find: without the record a reload would build this batch again.
    if (!setRecord(index, { bytes: toBase64(bytes), signature, digest, ...(lastEpoch === null ? {} : { lastEpoch: lastEpoch.toString() }) })) {
      setRecord(index, {});
      deps.update(index, "waiting");
      throw new AirdropStopped(NOT_SAVED);
    }
    return deliver(index, bytes, signature, true);
  }

  async function deliver(index: number, bytes: Uint8Array, signature: string, fresh = false): Promise<boolean> {
    deps.update(index, "sending");
    const record = run.batches[index]!;
    let paid: string | null;
    try {
      let askedAt: number;
      // A yes is good for a moment: a laptop that slept on it asks again, because the server may have given the batch up.
      do {
        askedAt = Date.now();
        paid = await deps.claim({ batch: index, digest: record.digest! });
      } while (paid === null && Date.now() - askedAt > CLAIM_GOOD_FOR_MS);
    } catch (error) {
      // Bytes that never left and that the server does not know are let go; any others stay, to go out as they are.
      const unknown = fresh && error instanceof AirdropHeld && error.refused;
      if (unknown) setRecord(index, {});
      deps.update(index, unknown ? "waiting" : "unconfirmed");
      throw error;
    }
    if (paid !== null) {
      setRecord(index, { digest: paid, outcome: "success" });
      deps.update(index, "sent");
      return true;
    }
    let status = await deps.execute(bytes, signature);
    if (status === "unknown" || status === "missing") status = await settle(record.digest!);
    if (status === "success" || status === "failure") {
      setRecord(index, { digest: record.digest, outcome: status });
      deps.update(index, status === "success" ? "sent" : "failed", status === "failure" ? FAILED_ON_CHAIN : null);
      return status === "success";
    }
    deps.update(index, "unconfirmed", NOT_CONFIRMED);
    return false;
  }

  async function settle(digest: string): Promise<ChainStatus> {
    for (const wait of deps.settleWaits ?? SETTLE_WAITS_MS) {
      await pause(wait);
      const status = await deps.status(digest);
      if (status === "success" || status === "failure") return status;
    }
    return "unknown";
  }
}

/** Well under the ten minutes after which the server believes a node that has not seen the batch. */
const CLAIM_GOOD_FOR_MS = 60_000;
const SETTLE_WAITS_MS = [800, 1_500, 2_500, 4_000];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const NOT_SAVED = "This browser couldn't save the airdrop's progress, so nothing more was sent. Free up storage or leave private browsing, then Resume.";
export const FAILED_ON_CHAIN = "Failed on chain. Nothing in this batch was sent.";
export const NOT_CONFIRMED = "Not confirmed yet. Resume sends the same transaction, so no one is paid twice.";

/** Runs one task at a time, in call order. */
function lock() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const result = tail.then(task, task);
    tail = result.catch(() => undefined);
    return result;
  };
}
