import { Interface, zeroPadValue, type Wallet } from "ethers";
import { z } from "zod";

import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import { SigningRequestError, type createPrivyTransport } from "../../telegram/privy-sui.ts";
import { DOLLAR_ASSETS, type BuildResult, type BuiltTransaction, type ChainPort, type Outcome } from "../chains.ts";
import {
  ACCOUNT_CONTRACT, approvalRequest, delegationCode, executeData, executedNonce, freshNonce, nonceSlot, ROBINHOOD_CHAIN_ID, setupRequest,
  setupSignedBy, signedBy, type Batch, type BatchCall,
} from "./batch.ts";
import { hexData, hexNumber, RobinhoodNodeError, type RobinhoodNode } from "./node.ts";

export const tokenOf = (assetId: string) => assetId.slice("robinhood:".length);
/** Global Dollar, read on the chain: 6 decimals. */
export const USDG = tokenOf(DOLLAR_ASSETS.robinhood);
/** ETH itself, which only pays network fees here. What people trade as ETH is WETH. */
export const NATIVE = `0x${"0".repeat(40)}`;

/** A person has the first two minutes to approve. The third is left to send it and to see it land. */
const APPROVE_SECONDS = 120;
const RUN_SECONDS = 180;
const PROOF_LIFETIME_MS = 5 * 60_000;
/** Far more blocks than the chain makes before a deadline. It bounds the search for a trade that landed. */
const SEARCH_BLOCKS = 5_000n;
const SEND_ATTEMPTS = 3;

const hex = (value: bigint | number) => `0x${value.toString(16)}`;

const erc20 = new Interface([
  "event Transfer(address indexed from, address indexed to, uint256 atoms)",
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
const TRANSFER = erc20.getEvent("Transfer")!.topicHash;
export const transferCall = (token: string, to: string, atoms: bigint): BatchCall =>
  ({ to: token, value: "0", data: erc20.encodeFunctionData("transfer", [to, atoms]) });
export const approveCall = (token: string, spender: string, atoms: bigint): BatchCall =>
  ({ to: token, value: "0", data: erc20.encodeFunctionData("approve", [spender, atoms]) });

const block = z.object({ number: hexNumber, timestamp: hexNumber, baseFeePerGas: hexNumber });
const log = z.object({ address: hexData, topics: z.array(hexData), data: hexData, transactionHash: hexData });
const transaction = z.object({ from: hexData, to: hexData.nullable(), input: hexData });
const address = z.string().regex(/^0x[0-9a-f]{40}$/);
const batchFacts = z.object({
  batch: z.object({
    wallet: address, calls: z.array(z.object({ to: address, value: z.string(), data: hexData })).min(1).max(12),
    nonce: z.string(), executor: address, deadline: z.number().int(),
  }),
  setupNonce: z.number().int().nullable(),
  builtAtBlock: z.string(),
});
const setupSchema = z.object({ nonce: z.number().int(), r: hexData, s: hexData, yParity: z.union([z.literal(0), z.literal(1)]) });
const sendableSchema = z.object({ wallet: address, data: hexData, setup: setupSchema.nullable() });

const signedAnswer = z.object({ data: z.object({ signature: hexData }) });
const setupAnswer = z.object({ data: z.object({ authorization: z.object({
  chain_id: z.literal(ROBINHOOD_CHAIN_ID), nonce: z.number().int(), r: hexData, s: hexData, y_parity: z.union([z.literal(0), z.literal(1)]),
}) }) });

export class RobinhoodFeeLimitError extends Error {
  readonly code = "ROBINHOOD_FEE_LIMIT";

  constructor() {
    super("The network fee is above Blast's limit for one trade.");
    this.name = "RobinhoodFeeLimitError";
  }
}

/** What `owner` has more of after the transaction. */
function arrived(logs: readonly z.infer<typeof log>[], token: string, owner: string): bigint {
  const me = zeroPadValue(owner, 32).toLowerCase();
  return logs.reduce((sum, { address: from, topics, data }) => {
    if (from !== token || topics.length !== 3 || topics[0] !== TRANSFER) return sum;
    return sum + (topics[2] === me ? BigInt(data) : 0n) - (topics[1] === me ? BigInt(data) : 0n);
  }, 0n);
}

type Dependencies = Readonly<{
  node: RobinhoodNode;
  privy: Pick<NonNullable<ReturnType<typeof createPrivyTransport>>, "request" | "walletUrl">;
  /** Blast's own wallet on this chain. It pays the network fee and never holds a person's money. */
  feePayer: Wallet;
  /** The most one trade may cost Blast in network fees. */
  maxFeeWei: bigint;
  now?: () => number;
}>;

export type RobinhoodChain = ChainPort & Readonly<{
  /** A batch for the phone, from calls that a trade, a move or a withdrawal made. */
  buildBatch(ask: Readonly<{ sender: string; calls: readonly BatchCall[]; pay: BuiltTransaction["pay"]; receive: BuiltTransaction["receive"] }>, signal: AbortSignal): Promise<BuildResult>;
}>;

export function createRobinhoodChain({ node, privy, feePayer, maxFeeWei, now = Date.now }: Dependencies): RobinhoodChain {
  const executor = feePayer.address.toLowerCase();
  const latest = (signal?: AbortSignal) => node("eth_getBlockByNumber", ["latest", false], block, signal);

  /** Whether the batch ran, as of one block that is named, so the answer and the block's clock belong together. */
  async function used(batch: Batch, at: bigint, signal?: AbortSignal) {
    return (await node("eth_getStorageAt", [batch.wallet, nonceSlot(batch.nonce), hex(at)], hexNumber, signal)) > 0n;
  }

  async function buildBatch({ sender, calls, pay, receive }: Parameters<RobinhoodChain["buildBatch"]>[0], signal: AbortSignal): Promise<BuildResult> {
    const wallet = address.parse(sender);
    const [head, code, funds] = await Promise.all([
      latest(signal),
      node("eth_getCode", [wallet, "latest"], hexData, signal),
      node("eth_getBalance", [executor, "latest"], hexNumber, signal),
    ]);
    if (funds < maxFeeWei) return { refused: "network_fee_unavailable" };
    const setupNonce = code === delegationCode ? null
      : Number(await node("eth_getTransactionCount", [wallet, "latest"], hexNumber, signal));
    const deadline = Number(head.timestamp) + RUN_SECONDS;
    const batch: Batch = { wallet, calls: calls.map((call) => ({ ...call, to: call.to.toLowerCase() })), nonce: freshNonce(), executor, deadline };
    const facts: z.infer<typeof batchFacts> = { batch: { ...batch, calls: [...batch.calls] }, setupNonce, builtAtBlock: String(head.number) };
    return {
      payload: {
        type: "evm_batch", address: wallet, chain_id: ROBINHOOD_CHAIN_ID, calls: batch.calls, nonce: batch.nonce, executor, deadline,
        request: approvalRequest(batch), setup: setupNonce === null ? null : setupRequest(setupNonce),
      },
      approveByMs: Math.min((deadline - RUN_SECONDS + APPROVE_SECONDS) * 1_000, now() + APPROVE_SECONDS * 1_000),
      facts, pay, receive,
    };
  }

  /** The owner's proof goes to Privy with the exact request it covers. Null when Privy refuses it. */
  async function ask<T extends z.ZodType>(walletId: string, body: object, proof: string, expiresAtMs: number, schema: T): Promise<z.infer<T> | null> {
    try {
      const answer = schema.safeParse(await privy.request(`${privy.walletUrl(walletId)}/rpc`, {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json", "privy-request-expiry": String(expiresAtMs), "privy-authorization-signature": proof },
      }));
      if (!answer.success) throw new PrivyAdapterError("PROVIDER_RESPONSE_INVALID");
      return answer.data;
    } catch (error) {
      if (error instanceof SigningRequestError && error.proofRefused) return null;
      throw error;
    }
  }

  const sign: ChainPort["sign"] = async ({ built, approval, wallet }) => {
    const { batch, setupNonce } = batchFacts.parse(built.facts);
    if (approval.type !== "evm_batch" || wallet.address.toLowerCase() !== batch.wallet) return null;
    const { expires_at_ms: expires, authorization_signature: proof, setup_authorization_signature: setupProof } = approval;
    if (expires <= now() || expires > now() + PROOF_LIFETIME_MS || (setupNonce !== null && !setupProof)) return null;
    const [approved, authorized] = await Promise.all([
      ask(wallet.walletId, approvalRequest(batch), proof, expires, signedAnswer),
      setupNonce === null ? undefined : ask(wallet.walletId, setupRequest(setupNonce), setupProof!, expires, setupAnswer),
    ]);
    if (approved === null || authorized === null) return null;
    const given = authorized?.data.authorization;
    const setup = given ? { nonce: given.nonce, r: given.r, s: given.s, yParity: given.y_parity } : null;
    // Never pass on what this wallet did not sign, whatever the provider answered.
    if (!signedBy(batch, approved.data.signature) || (setup && (setup.nonce !== setupNonce || !setupSignedBy(batch.wallet, setup)))) {
      throw new PrivyAdapterError("PROVIDER_RESPONSE_INVALID");
    }
    const sendable: z.infer<typeof sendableSchema> = { wallet: batch.wallet, data: executeData(batch, approved.data.signature), setup };
    return { reference: `${batch.wallet}:${batch.nonce}`, sendable: Buffer.from(JSON.stringify(sendable)) };
  };

  // Only the fee payer's own number and the sending are one at a time in this process, so two orders never take the same
  // number here. Between processes one of them is refused and tried again.
  let line: Promise<unknown> = Promise.resolve();
  function inLine<T>(run: () => Promise<T>): Promise<T> {
    const turn = line.then(run);
    line = turn.catch(() => undefined);
    return turn;
  }

  const send: ChainPort["send"] = async (signed) => {
    const { wallet, data, setup } = sendableSchema.parse(JSON.parse(Buffer.from(signed.sendable).toString()));
    const rpcSetup = setup && [{ address: ACCOUNT_CONTRACT, chainId: hex(ROBINHOOD_CHAIN_ID), nonce: hex(setup.nonce), r: setup.r, s: setup.s, yParity: hex(setup.yParity) }];
    const [head, gas] = await Promise.all([
      latest(),
      // The node runs the whole batch first, so one that would fail, or already ran, is never sent and costs nothing.
      node("eth_estimateGas", [{ from: executor, to: wallet, data, ...(rpcSetup && { authorizationList: rpcSetup }) }], hexNumber),
    ]);
    const gasLimit = (gas * 13n) / 10n;
    const maxFeePerGas = head.baseFeePerGas * 2n;
    if (gasLimit * maxFeePerGas > maxFeeWei) throw new RobinhoodFeeLimitError();
    for (let attempt = 1; ; attempt += 1) {
      try {
        await inLine(async () => {
          const nonce = Number(await node("eth_getTransactionCount", [executor, "pending"], hexNumber));
          const raw = await feePayer.signTransaction({
            chainId: ROBINHOOD_CHAIN_ID, nonce, to: wallet, data, gasLimit, maxFeePerGas, maxPriorityFeePerGas: 0n,
            ...(setup ? { type: 4, authorizationList: [{ address: ACCOUNT_CONTRACT, chainId: ROBINHOOD_CHAIN_ID, nonce: setup.nonce, signature: { r: setup.r, s: setup.s, yParity: setup.yParity } }] } : { type: 2 }),
          });
          await node("eth_sendRawTransaction", [raw], hexData);
        });
        return;
      } catch (error) {
        if (attempt === SEND_ATTEMPTS || !(error instanceof RobinhoodNodeError && error.rejected)) throw error;
      }
    }
  };

  /** The transaction that ran the batch, found by the coin that left the wallet in it. */
  async function landed(batch: Batch, from: bigint, to: bigint, { pay, receive }: BuiltTransaction, signal: AbortSignal): Promise<Outcome> {
    const last = to < from + SEARCH_BLOCKS ? to : from + SEARCH_BLOCKS;
    const logs = await node("eth_getLogs", [{
      address: tokenOf(pay.assetId), fromBlock: hex(from), toBlock: hex(last), topics: [TRANSFER, zeroPadValue(batch.wallet, 32)],
    }], z.array(log), signal);
    for (const transactionId of new Set(logs.map((entry) => entry.transactionHash))) {
      const sent = await node("eth_getTransactionByHash", [transactionId], transaction, signal);
      if (sent.from !== batch.executor || sent.to !== batch.wallet || executedNonce(sent.input) !== batch.nonce) continue;
      const receipt = await node("eth_getTransactionReceipt", [transactionId], z.object({ status: hexNumber, logs: z.array(log) }), signal);
      if (receipt.status !== 1n) continue;
      return { status: "landed", transactionId, receivedAtoms: receive.assetId.startsWith("robinhood:") ? arrived(receipt.logs, tokenOf(receive.assetId), receive.to) : null };
    }
    // The batch ran, and this node doesn't show us where yet.
    return { status: "unknown" };
  }

  const outcome: ChainPort["outcome"] = async (_signed, built, signal) => {
    const { batch, builtAtBlock } = batchFacts.parse(built.facts);
    const head = await latest(signal);
    if (await used(batch, head.number, signal)) return landed(batch, BigInt(builtAtBlock), head.number, built, signal);
    // This block is past the deadline and the batch hadn't run, so the account contract refuses it from now on.
    return { status: head.timestamp > BigInt(batch.deadline) ? "never" : "unknown" };
  };

  const balance: ChainPort["balance"] = async (owner, assetId, signal) => {
    const token = tokenOf(assetId);
    try {
      return token === NATIVE
        ? await node("eth_getBalance", [owner, "latest"], hexNumber, signal)
        : await node("eth_call", [{ to: token, data: erc20.encodeFunctionData("balanceOf", [owner]) }, "latest"], hexNumber, signal);
    } catch (error) {
      if (error instanceof RobinhoodNodeError) return null;
      throw error;
    }
  };

  return { chain: "robinhood", buildBatch, sign, send, outcome, balance };
}
