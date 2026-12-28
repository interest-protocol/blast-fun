import type { ClientWithCoreApi } from "@mysten/sui/client";
import { normalizeStructTag, normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";
import { z } from "zod";

import { USDC_COIN_TYPE, USDC_MIN_WITHDRAW_ATOMS } from "@blast/core/lib/sui/coin-types.ts";
import { payeeProblem } from "@blast/core/lib/sui/ids.ts";
import { missingTransaction, MISSING_PROVES_UNSENT_FOR_MS } from "@blast/core/lib/sui/sent-transaction.ts";
import { buildGaslessWithdrawal, isShortBalance, withdrawTransaction } from "@blast/core/lib/sui/withdraw-transaction.ts";
import type { createSponsorExecution } from "@blast/server/modules/sponsor/execute.ts";
import type { SponsorExecutionStore } from "@blast/server/modules/sponsor/executions.ts";
import type { TradeChain } from "@blast/server/modules/social/trades/chain.ts";

import type { createManualPrivy } from "../../telegram/privy-manual.ts";
import { SigningRequestError } from "../../telegram/privy-sui.ts";
import type { BuildResult, BuiltTransaction, ChainPort, Outcome, SendPort } from "../chains.ts";
import { coinTypeOf, suiTransaction, WRITTEN_WITHIN_MS, type SuiFacts, type SuiGas } from "./gas.ts";

/** How long a send may hold the person's call. It goes on after that, and the order looks for its result. */
const SEND_WAIT_MS = 5_000;
/** The phone's time to sign a transaction that needs no gas reservation. */
const FREE_APPROVE_MS = 60_000;
/** Sui nodes drop a transaction after about 14 days, so one that is missing this many epochs after its last proves nothing. */
const MISSING_PROVES_FOR_EPOCHS = 7;

const factsSchema = z.object({ reservationId: z.string().nullable(), lastEpoch: z.number().int(), endMs: z.number().nullable() });
const sendableSchema = z.object({ reservationId: z.string().nullable(), sender: z.string(), bytes: z.string(), signature: z.string() });

export type SuiChainDependencies = Readonly<{
  client: () => ClientWithCoreApi;
  chain: () => Pick<TradeChain, "balance">;
  /** Privy with the app's credentials only: it is given no signing key of ours. */
  privy: () => Pick<NonNullable<ReturnType<typeof createManualPrivy>>, "approve">;
  executions: () => Pick<SponsorExecutionStore, "find" | "revoke">;
  execute: () => ReturnType<typeof createSponsorExecution>;
  ownerOf(address: string): Promise<string>;
  gas: Pick<SuiGas, "reserveWithdrawal">;
  now?: () => number;
}>;

const senderOf = (built: BuiltTransaction) => z.object({ address: z.string() }).parse(built.payload).address;

const refusesBudgets = async (): Promise<never> => {
  throw new Error("The app's trades and withdrawals count no daily budget.");
};

export function createSuiChain(dependencies: SuiChainDependencies): Readonly<{ chain: ChainPort; send: SendPort }> {
  const { client, privy, executions, execute, ownerOf, gas } = dependencies;
  const now = dependencies.now ?? Date.now;
  const balance = (address: string, assetId: string, signal: AbortSignal) => dependencies.chain().balance(address, coinTypeOf(assetId), signal);

  async function sendNow({ reservationId, sender, bytes, signature }: z.infer<typeof sendableSchema>): Promise<void> {
    if (reservationId === null) {
      await client().core.executeTransaction({ transaction: Buffer.from(bytes, "base64"), signatures: [signature] });
      return;
    }
    const row = await executions().find(reservationId, await ownerOf(sender));
    if (!row) throw new Error("The gas reservation is gone.");
    await execute()({ consume: refusesBudgets, signal: AbortSignal.timeout(SEND_WAIT_MS) }, { row, userSignature: signature });
  }

  /** What `to` got of the coin. Blast pays the gas, or nobody does, so no fee hides in it. */
  function receivedBy(changes: readonly Readonly<{ address: string; coinType: string; amount: string }>[], { to, assetId }: BuiltTransaction["receive"]): bigint | null {
    const got = changes
      .filter((change) => normalizeSuiAddress(change.address) === to && normalizeStructTag(change.coinType) === coinTypeOf(assetId))
      .reduce((sum, change) => sum + BigInt(change.amount), 0n);
    return got > 0n ? got : null;
  }

  /**
   * Whether a transaction that a node does not have can never run any more. Three proofs:
   * - its gas reservation ended before we sent it, so Blast's signature was never made, and without it Sui refuses;
   * - its own calls stop it by now, and the node that does not have it is past that time;
   * - its last epoch is over, and the node that does not have it is well into the next one.
   * A result that our own sender wrote down comes before all of them.
   */
  async function canNeverRun(built: BuiltTransaction, missingAtMs: number | null, signal: AbortSignal): Promise<boolean> {
    const { reservationId, lastEpoch, endMs } = factsSchema.parse(built.facts);
    if (reservationId !== null) {
      const state = (await executions().find(reservationId, await ownerOf(senderOf(built))))?.state;
      if (state === "expired") return true;
      // We have its result ourselves, so it ran. The node will have it in a moment.
      if (state === "executed" || state === "failed_execution") return false;
    }
    if (missingAtMs === null) return false;
    const pastEndMs = endMs === null ? 0 : missingAtMs - endMs - WRITTEN_WITHIN_MS;
    if (pastEndMs > 0 && pastEndMs <= MISSING_PROVES_UNSENT_FOR_MS) return true;
    const { systemState } = await client().core.getCurrentSystemState({ signal });
    const epochsSince = Number(systemState.epoch) - lastEpoch;
    return epochsSince > 0 && epochsSince <= MISSING_PROVES_FOR_EPOCHS && missingAtMs > Number(systemState.epochStartTimestampMs) + WRITTEN_WITHIN_MS;
  }

  /** With the time its last epoch is planned to end: a withdrawal carries no end in minutes. */
  async function withEpochEnd(built: BuiltTransaction): Promise<BuiltTransaction> {
    const { systemState } = await client().core.getCurrentSystemState().catch(() => ({ systemState: null }));
    if (!systemState) return built;
    const epochs = factsSchema.parse(built.facts).lastEpoch - Number(systemState.epoch) + 1;
    return { ...built, settledByMs: Number(systemState.epochStartTimestampMs) + epochs * Number(systemState.parameters.epochDurationMs) + WRITTEN_WITHIN_MS };
  }

  async function buildSend(ask: Parameters<SendPort["build"]>[0], signal: AbortSignal): Promise<BuildResult> {
    const coinType = coinTypeOf(ask.assetId);
    const transaction = withdrawTransaction({ coinType, atoms: ask.atoms, recipient: ask.recipient }, ask.sender);
    const amounts = { pay: { assetId: ask.assetId, atoms: ask.atoms }, receive: { assetId: ask.assetId, minAtoms: ask.atoms, to: ask.recipient, promised: true } };
    try {
      if (coinType !== USDC_COIN_TYPE) {
        const reserved = await gas.reserveWithdrawal({ sender: ask.sender, kindBytes: await transaction.build({ client: client(), onlyTransactionKind: true }), signal, ...amounts });
        return "refused" in reserved ? reserved : await withEpochEnd(reserved);
      }
      const bytes = await buildGaslessWithdrawal(client(), transaction);
      return await withEpochEnd(suiTransaction(ask.sender, toBase64(bytes), { reservationId: null, endMs: null }, now() + FREE_APPROVE_MS, amounts));
    } catch (error) {
      if (isShortBalance(error)) return { refused: "balance_changed" };
      throw error;
    }
  }

  return Object.freeze({
    chain: {
      chain: "sui",
      balance,
      async sign({ built, approval, wallet }) {
        if (approval.type !== "sui_transaction") return null;
        const { bytes, digest } = z.object({ bytes: z.string(), digest: z.string() }).parse(built.payload);
        const facts: SuiFacts = factsSchema.parse(built.facts);
        try {
          const { signature } = await privy().approve(wallet, Buffer.from(bytes, "base64"), { expiresAtMs: approval.expires_at_ms, signature: approval.authorization_signature });
          const sendable: z.infer<typeof sendableSchema> = { reservationId: facts.reservationId, sender: wallet.address, bytes, signature };
          return { reference: digest, sendable: Buffer.from(JSON.stringify(sendable)) };
        } catch (error) {
          if (error instanceof SigningRequestError && error.proofRefused) return null;
          throw error;
        }
      },
      async release(built) {
        const { reservationId } = factsSchema.parse(built.facts);
        if (reservationId !== null) await executions().revoke(reservationId, await ownerOf(senderOf(built)));
      },
      async send(signed) {
        const sending = sendNow(sendableSchema.parse(JSON.parse(Buffer.from(signed.sendable).toString())));
        let timer: ReturnType<typeof setTimeout> | undefined;
        const waited = new Promise<void>((resolve) => { timer = setTimeout(resolve, SEND_WAIT_MS); });
        await Promise.race([sending, waited]).finally(() => clearTimeout(timer));
      },
      async outcome({ reference: digest }, built, signal): Promise<Outcome> {
        let answer;
        try {
          answer = await client().core.getTransaction({ digest, include: { effects: true, balanceChanges: true }, signal });
        } catch (error) {
          const missing = missingTransaction(error);
          return missing && await canNeverRun(built, missing.missingAtMs, signal) ? { status: "never" } : { status: "unknown" };
        }
        const { effects, balanceChanges } = answer.Transaction ?? answer.FailedTransaction ?? {};
        if (!effects || effects.transactionDigest !== digest) return { status: "unknown" };
        if (!effects.status.success) return { status: "failed", transactionId: digest };
        return { status: "landed", transactionId: digest, receivedAtoms: receivedBy(balanceChanges ?? [], built.receive) };
      },
    },
    send: {
      chain: "sui",
      validRecipient: (address) => payeeProblem(address) === null && normalizeSuiAddress(address) === address,
      async most({ sender, assetId }, signal) {
        return { atoms: await balance(sender, assetId, signal) };
      },
      least: (assetId) => (coinTypeOf(assetId) === USDC_COIN_TYPE ? USDC_MIN_WITHDRAW_ATOMS : 1n),
      build: buildSend,
    },
  });
}
