import { z } from "zod";

import type { AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";
import type { BuiltTransaction } from "../chains.ts";
import { readTables } from "./accounts.ts";
import { changesOf, effectsSchema, paidByBlast, type Effects } from "./effects.ts";
import {
  compileMessage, MAX_PRIORITY_LAMPORTS, MAX_TRANSACTION_BYTES, MAX_UNITS, payerIsSafe, readMessage, transactionBytes, wireTransaction,
  type SolanaMessage, type SolanaTables,
} from "./message.ts";
import { ASSOCIATED_TOKEN, JUPITER, mintOf, sameBytes, unitLimit, unitPrice, type SolanaInstruction } from "./programs.ts";
import type { SolanaRpc } from "./rpc.ts";

/** The person has this long to sign. A block takes about 0.22 s now, so all 150 blocks pass in about 33 s. */
const APPROVE_MS = 20_000;
/** More than this for deposits and the network fee is not something we pay for. Ours. */
const MAX_BLAST_LAMPORTS = 3_000_000n;
/** Jupiter's "less came out than the least asked". */
const SLIPPAGE_ERROR = 6001;

const latestBlock = z.object({ value: z.object({ blockhash: z.string(), lastValidBlockHeight: z.int().positive() }) });
const dryRun = z.object({ value: z.looseObject({ err: z.unknown(), unitsConsumed: z.int().nonnegative().nullish() }) });
const stepError = z.object({ InstructionError: z.tuple([z.int(), z.object({ Custom: z.int() })]) });

/** A key made for one transaction, such as the one of an account that a bridge opens. */
export type SolanaSigner = Readonly<{ address: string; sign(message: Uint8Array): Uint8Array }>;

export type SolanaBuildAsk = Readonly<{
  /** The person, who signs. */
  sender: string;
  /** Without the compute budget: we add its two instructions in front. */
  instructions: readonly SolanaInstruction[];
  /** They sign here and now. The places of Blast and of the person stay empty. */
  signers?: readonly SolanaSigner[];
  tables?: SolanaTables;
  /** Addresses that must stay readable in the message itself. The person and Blast's wallet always do. */
  open?: readonly string[];
  /** In millionths of a lamport for each compute unit. Held under our own limit. */
  priorityPrice?: bigint;
  pay: BuiltTransaction["pay"];
  receive: BuiltTransaction["receive"];
  /** Kept with the step, for whoever asked. */
  facts?: Readonly<Record<string, unknown>>;
}>;

export type SolanaBuildResult = BuiltTransaction | Readonly<{ refused: AppStopReason }> | Readonly<{ bytesOver: number }>;
export type SolanaBuilder = Readonly<{ feePayer: string; buildTransaction(ask: SolanaBuildAsk, signal: AbortSignal): Promise<SolanaBuildResult> }>;

/** Why the dry run stopped. Null when it says nothing about the transaction itself. */
function stopReason(error: unknown, instructions: readonly SolanaInstruction[]): AppStopReason | null {
  // The sender's own wallet cannot be missing here: it pays no fee, so this is ours.
  if (error === "AccountNotFound" || error === "InsufficientFundsForFee") return "network_fee_unavailable";
  if (error === "BlockhashNotFound") return null;
  const [at, code] = stepError.safeParse(error).data?.InstructionError ?? [];
  const program = at === undefined ? undefined : instructions[at]?.programId;
  if (program === JUPITER && code?.Custom === SLIPPAGE_ERROR) return "price_changed";
  // Too few lamports for the deposit of a new account, which Blast pays.
  if (program === ASSOCIATED_TOKEN && code?.Custom === 1) return "network_fee_unavailable";
  return "no_route";
}

/** Whether the dry run took no more from the person than agreed, and brought what was promised on this chain. */
function isAgreed(effects: Effects, accounts: readonly string[], { sender, pay, receive }: SolanaBuildAsk): boolean {
  const changes = changesOf(effects, accounts, sender);
  const payMint = mintOf(pay.assetId);
  const isTaken = [...changes].every(([mint, moved]) => moved >= (mint === payMint ? -pay.atoms : 0n));
  const receiveMint = mintOf(receive.assetId);
  return isTaken && (receiveMint === null || (changesOf(effects, accounts, receive.to).get(receiveMint) ?? 0n) >= receive.minAtoms);
}

/** The same instructions. Whether an account can be written is decided for the whole transaction, so it is left out. */
const sameInstructions = (a: readonly SolanaInstruction[], b: readonly SolanaInstruction[]) =>
  a.length === b.length && a.every((one, at) => {
    const two = b[at]!;
    return one.programId === two.programId && sameBytes(one.data, two.data)
      && one.accounts.map(({ pubkey }) => pubkey).join() === two.accounts.map(({ pubkey }) => pubkey).join();
  });

/**
 * Makes every Solana transaction that a person signs and Blast pays for: a trade, a withdrawal or a move. It runs each
 * one without sending it, and answers only those that take and bring what was agreed.
 */
export function createSolanaBuilder({ rpc, feePayer, now = Date.now }: Readonly<{ rpc: SolanaRpc; feePayer: string; now?: () => number }>): SolanaBuilder {
  /** Reads the finished bytes back, with the lookup tables from the chain and not from whoever gave the route. */
  async function check(message: Uint8Array, ask: SolanaBuildAsk, meant: readonly SolanaInstruction[], signal: AbortSignal): Promise<SolanaMessage> {
    const read = readMessage(message);
    const signers = [feePayer, ask.sender, ...(ask.signers ?? []).map(({ address }) => address)];
    const isRight = read !== null && read.signers[0] === feePayer
      && read.signers.length === signers.length && signers.every((one) => read.signers.includes(one))
      && (ask.open ?? []).every((one) => read.open.includes(one)) && payerIsSafe(read)
      && sameInstructions(read.instructions(await readTables(rpc, read.tables, signal)), meant);
    if (!isRight) throw new Error("The finished transaction is not the one that was meant.");
    return read;
  }

  async function buildTransaction(ask: SolanaBuildAsk, signal: AbortSignal): Promise<SolanaBuildResult> {
    const { sender, instructions, signers = [], tables = {}, open = [], priorityPrice = 0n, pay, receive } = ask;
    const block = latestBlock.parse(await rpc("getLatestBlockhash", [{ commitment: "confirmed" }], signal)).value;
    const builtAt = now();
    const instructionsAt = (units: number) => {
      const most = (MAX_PRIORITY_LAMPORTS * 1_000_000n) / BigInt(units);
      return [unitLimit(units), unitPrice(priorityPrice < most ? priorityPrice : most), ...instructions];
    };
    const compile = (units: number) => compileMessage({
      payer: feePayer, instructions: instructionsAt(units), tables, open, blockhash: block.blockhash, lastBlockHeight: BigInt(block.lastValidBlockHeight),
    });

    const trial = compile(MAX_UNITS);
    const bytesOver = transactionBytes(trial) - MAX_TRANSACTION_BYTES;
    if (bytesOver > 0) return { bytesOver };
    const run = dryRun.parse(await rpc("simulateTransaction", [
      Buffer.from(wireTransaction(trial)).toString("base64"), { encoding: "base64", sigVerify: false, commitment: "confirmed" },
    ], signal)).value;
    if (run.err !== null) {
      const refused = stopReason(run.err, instructionsAt(MAX_UNITS));
      if (!refused) throw new Error("The Solana node is behind.");
      return { refused };
    }

    // Jupiter's advice: a fifth more than the dry run used.
    const units = Math.min(Math.ceil((run.unitsConsumed ?? MAX_UNITS) * 1.2), MAX_UNITS);
    const message = compile(units);
    const read = await check(message, ask, instructionsAt(units), signal);
    const effects = effectsSchema.parse(run);
    if (!isAgreed(effects, read.open, ask)) return { refused: "price_changed" };
    const blastLamports = paidByBlast(effects);
    if (blastLamports > MAX_BLAST_LAMPORTS) return { refused: "no_route" };

    const signatures = read.signers.map((one) => signers.find(({ address }) => address === one)?.sign(message));
    return {
      payload: {
        type: "solana_transaction", address: sender, bytes: Buffer.from(wireTransaction(message, signatures)).toString("base64"),
        fee_payer: feePayer, last_block_height: block.lastValidBlockHeight,
      },
      approveByMs: builtAt + APPROVE_MS,
      facts: {
        ...ask.facts, blockhash: block.blockhash, last_block_height: block.lastValidBlockHeight,
        // By the dry run: the network fee and the deposits that stay behind.
        blast_lamports: String(blastLamports),
      },
      pay, receive,
    };
  }

  return { feePayer, buildTransaction };
}
