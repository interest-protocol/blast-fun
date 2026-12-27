/**
 * The stub's Sui fullnode: gRPC-web on loopback, answering only the calls the specs' flows make, encoded with the
 * Sui SDK's own message types. The app's node is a constant (`SUI_MAINNET_GRPC_URL`), so the harness routes the
 * browser's calls to it here (lib/home.ts); nothing reaches a real node, and nothing executes.
 *
 * - NameService/LookupName: `SUI_NAMES` (a SuiNS name typed in an address field); others NOT_FOUND.
 * - NameService/ReverseLookupName: the alternate header-test wallet’s name, or NOT_FOUND.
 * - StateService/GetBalance and ListOwnedObjects (coins): the viewer's wallet coins (`walletCoins`, with what the
 *   stub chain moved), one coin object each; USDC sits in the address balance (Sui's gasless transfer draws from
 *   it). Any other owner or coin holds nothing. Trades and withdrawals build their transactions from these.
 * - StateService/GetCoinInfo: SUI, USDC and board coins' metadata.
 * - LedgerService/GetServiceInfo (the mainnet manifest's chain id), GetEpoch (epoch, gas price, system state),
 *   GetObject and BatchGetObjects (the manifest's shared objects and each curve coin's `Launch`, chain.ts; Sui's clock and
 *   each graduated coin's pool, with the fields an order reads its price from),
 *   GetTransaction (what the chain executed, checkpointed).
 * - TransactionExecutionService/SimulateTransaction (BCS bytes: the chain's dry run, with effects and the trade
 *   event) and ExecuteTransaction (signed bytes: the chain lands them). Nothing reaches a real node. A wallet that pays its
 *   own gas (a limit or a DCA) builds its bytes here too: an unbuilt transaction comes back with the viewer's SUI as its gas.
 * Any other method answers UNIMPLEMENTED and is listed in `unanswered`, so a spec sees what its flow asked for.
 */
import { createHash } from "node:crypto";

import { fromBase64, normalizeStructTag, normalizeSuiAddress, toBase58, toBase64 } from "@mysten/sui/utils";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { VIEWER } from "./board.ts";
import { ALTERNATE_ADDRESS, ALTERNATE_NAME } from "./header-account.ts";
import { EPOCH, execute, resetChain, MANIFEST, NETWORK_FEE, objectOf, REFERENCE_GAS_PRICE, simulate, SUI_TYPE, transactionOf, type NodeObject, type Ran } from "./chain.ts";
import { venuePoolObject } from "./coin-market.ts";
import type { StubLive } from "./route.ts";
import { heldAtoms, walletCoins } from "./trades.ts";

/** SuiNS names the stub resolves: the name a person types, and the wallet it points at. */
export const SUI_NAMES: Readonly<Record<string, string>> = {
  "pal.sui": `0x${"a1".repeat(32)}`,
};
/** A name whose lookup fails as a node outage does (UNAVAILABLE): the address field's retry message. */
export const SUI_NAME_DOWN = "outage.sui";

/** Methods asked for that the stub does not answer, oldest first ("Service/Method"). */
export const unanswered: string[] = [];

// The SDK's generated messages live outside its package exports: loaded by path, typed at the call sites.
const PROTO = new URL("../../../../node_modules/@mysten/sui/dist/grpc/proto/sui/rpc/v2/", import.meta.url).pathname;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loaded by path, so typed by the call sites
type Message = { fromBinary(bytes: Uint8Array): any; toBinary(message: unknown): Uint8Array; create(value?: unknown): unknown };
type Service = { typeName: string; methods: { name: string; I: Message; O: Message }[] };
const services = new Map<string, Service>();
for (const [file, name] of [
  ["name_service.mjs", "NameService"], ["state_service.mjs", "StateService"], ["ledger_service.mjs", "LedgerService"],
  ["transaction_execution_service.mjs", "TransactionExecutionService"],
] as const) {
  const service = (await import(`${PROTO}${file}`))[name] as Service;
  services.set(service.typeName, service);
}

const { Value } = await import(new URL("../../../google/protobuf/struct.mjs", `file://${PROTO}`).href) as { Value: { fromJson(value: unknown): unknown } };

const STATUS = { NOT_FOUND: 5, UNIMPLEMENTED: 12, UNAVAILABLE: 14, INVALID_ARGUMENT: 3 } as const;
class GrpcStatus extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

const sameType = (a: string, b: string) => normalizeStructTag(a) === normalizeStructTag(b);
const digestOf = (seed: string) => toBase58(createHash("sha256").update(`digest:${seed}`).digest());
/** Coins held in the address balance rather than as coin objects. */
const inAddressBalance = (coinType: string) => sameType(coinType, USDC_COIN_TYPE);

/** An object as the gRPC `Object` message carries it. */
const objectMessage = (o: NodeObject) => ({
  objectId: o.objectId, version: o.version, digest: o.digest, owner: o.owner, objectType: o.objectType,
  contents: { name: o.objectType, value: o.contents }, previousTransaction: digestOf(`previous:${o.objectId}`),
});

const CLOCK = normalizeSuiAddress("0x6");

/** Any object the node holds, as its message: the chain's own, Sui's clock, or a graduated coin's pool. Null for another id. */
function objectAt({ board }: StubLive, objectId: string) {
  const held = objectOf(board, objectId);
  if (held) return objectMessage(held);
  const id = normalizeSuiAddress(objectId);
  const shared = { objectId: id, version: 1n, digest: digestOf(`object:${id}`), owner: { kind: 3, version: 1n } };
  if (id === CLOCK) return { ...shared, objectType: "0x2::clock::Clock", json: Value.fromJson({ id, timestamp_ms: String(Date.now()) }) };
  const pool = venuePoolObject(board.coins.values(), id);
  return pool && { ...shared, objectType: `0x1::pool::Pool<${pool.coinType}, ${SUI_TYPE}>`, json: Value.fromJson({ id, ...pool.json }) };
}

/** A transaction the chain ran, as the gRPC `ExecutedTransaction` message carries it. */
function executedMessage(ran: Ran) {
  const shared = (version: bigint) => ({ kind: 3, version });
  return {
    digest: ran.digest,
    transaction: { bcs: { name: "TransactionData", value: ran.bytes }, digest: ran.digest, sender: ran.sender },
    effects: {
      status: ran.error
        ? { success: false, error: { description: ran.error.description, ...(ran.error.abort ? {
          command: BigInt(ran.error.abort.command), kind: 13,
          errorDetails: { oneofKind: "abort", abort: { abortCode: BigInt(ran.error.abort.code), location: { package: MANIFEST.packages.launchpad.originalPackageId, module: ran.error.abort.module, functionName: ran.error.abort.functionName } } },
        } : {}) } }
        : { success: true },
      epoch: EPOCH,
      gasUsed: { computationCost: NETWORK_FEE, storageCost: 0n, storageRebate: 0n, nonRefundableStorageFee: 0n },
      transactionDigest: ran.digest,
      changedObjects: ran.changed.map((c) => ({
        objectId: c.objectId, objectType: c.objectType, idOperation: 1,
        inputState: 2, inputVersion: c.inputVersion, inputDigest: digestOf(`object:${c.objectId}:${c.inputVersion}`), inputOwner: shared(c.initialSharedVersion),
        outputState: 2, outputVersion: c.outputVersion, outputDigest: digestOf(`object:${c.objectId}:${c.outputVersion}`), outputOwner: shared(c.initialSharedVersion),
      })),
      unchangedConsensusObjects: [],
      dependencies: [],
    },
    events: { events: ran.events.map((e) => ({ ...e, contents: { name: e.eventType, value: e.contents } })) },
    balanceChanges: ran.moved.map(({ coinType, amount }) => ({ address: ran.sender, coinType, amount: amount.toString() })),
    ...(ran.checkpoint === null ? {} : { checkpoint: ran.checkpoint }),
    timestamp: { seconds: BigInt(Math.floor(ran.timestampMs / 1_000)), nanos: (ran.timestampMs % 1_000) * 1_000_000 },
  };
}

const GAS_BUDGET = 10_000_000n;

type Kind = { data?: { oneofKind?: string; programmableTransaction?: { inputs: { mutable?: boolean; mutability?: number }[] } } };
/** The node says of each shared input whether it is only read (1) or written (2). */
function sayAccess(kind: Kind) {
  for (const input of kind.data?.programmableTransaction?.inputs ?? []) if (input.mutable !== undefined) input.mutability ??= input.mutable ? 2 : 1;
}

/** A transaction the wallet pays for itself, as the node completes it before it is signed: gas from the sender's SUI. */
function withGas(transaction: { sender?: string; kind?: Kind } | undefined, live: StubLive) {
  const gas = coinObjects(live, transaction?.sender ?? "", SUI_TYPE);
  if (!transaction?.kind || !gas.length) throw new GrpcStatus(STATUS.INVALID_ARGUMENT, "no transaction, or no SUI for its gas");
  sayAccess(transaction.kind);
  return {
    transaction: { ...transaction, gasPayment: { owner: transaction.sender, price: REFERENCE_GAS_PRICE, budget: GAS_BUDGET, objects: gas.map(({ objectId, version, digest }) => ({ objectId, version, digest })) } },
    effects: { status: { success: true }, epoch: EPOCH },
  };
}

/** The bytes of a request's `Transaction`: what is signed is always built. */
function transactionBytes(input: { transaction?: { bcs?: { value?: Uint8Array } } }): Uint8Array {
  const bytes = input.transaction?.bcs?.value;
  if (!bytes?.length) throw new GrpcStatus(STATUS.UNIMPLEMENTED, "the e2e fullnode takes built transaction bytes only");
  return bytes;
}
const idOf = (seed: string) => `0x${createHash("sha256").update(`coin:${seed}`).digest("hex")}`;

/** The viewer's coins as the node holds them: type, total, and one coin object carrying it. */
function coinsOf(live: StubLive, owner: string) {
  if (!owner || normalizeSuiAddress(owner) !== VIEWER.address) return [];
  return walletCoins(live.board).map((coin) => ({ coinType: coin.coin_type, atoms: BigInt(coin.atoms) }));
}
/** The viewer's coin objects of one type; a coin in the address balance has none. */
const coinObjects = (live: StubLive, owner: string, wanted: string) => coinsOf(live, owner).filter((c) => sameType(c.coinType, wanted) && c.atoms > 0n && !inAddressBalance(c.coinType)).map((c) => ({
  objectId: idOf(c.coinType),
  version: 1_000n,
  digest: digestOf(c.coinType),
  owner: { kind: 1, address: VIEWER.address },
  objectType: `0x2::coin::Coin<${c.coinType}>`,
  balance: c.atoms,
}));
const balanceOf = (live: StubLive) => (owner: string, coinType: string) => heldAtoms(live.board, owner, coinType);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- requests are the SDK's decoded messages
type Handler = (input: any, live: StubLive) => unknown;
const handlers: Record<string, Handler> = {
  "sui.rpc.v2.NameService/LookupName"(input: { name?: string }) {
    const name = input.name ?? "";
    if (name === SUI_NAME_DOWN) throw new GrpcStatus(STATUS.UNAVAILABLE, "node unavailable");
    const target = SUI_NAMES[name];
    if (!target) throw new GrpcStatus(STATUS.NOT_FOUND, "name not found");
    return { record: { id: idOf(`name:${name}`), name, targetAddress: target } };
  },
  "sui.rpc.v2.NameService/ReverseLookupName"({ address }: { address?: string }) {
    if (address !== ALTERNATE_ADDRESS) throw new GrpcStatus(STATUS.NOT_FOUND, "no default name");
    return { record: { id: idOf(`name:${ALTERNATE_NAME}`), name: ALTERNATE_NAME, targetAddress: address } };
  },
  "sui.rpc.v2.StateService/GetBalance"(input: { owner?: string; coinType?: string }, live) {
    const coin = coinsOf(live, input.owner ?? "").find((c) => sameType(c.coinType, input.coinType ?? ""));
    const atoms = coin?.atoms ?? 0n;
    const address = inAddressBalance(input.coinType ?? "");
    return { balance: { coinType: input.coinType, balance: atoms, coinBalance: address ? 0n : atoms, addressBalance: address ? atoms : 0n } };
  },
  "sui.rpc.v2.StateService/ListOwnedObjects"(input: { owner?: string; objectType?: string }, live) {
    const wanted = /^0x2::coin::Coin<(.+)>$/.exec(input.objectType ?? "")?.[1];
    if (!wanted) throw new GrpcStatus(STATUS.UNIMPLEMENTED, "the stub lists coins only");
    return { objects: coinObjects(live, input.owner ?? "", wanted) };
  },
  "sui.rpc.v2.StateService/GetCoinInfo"(input: { coinType?: string }, live) {
    const type = input.coinType ?? "";
    const known = sameType(type, SUI_TYPE) ? { decimals: 9, name: "Sui", symbol: "SUI" }
      : sameType(type, USDC_COIN_TYPE) ? { decimals: 6, name: "USDC", symbol: "USDC" }
      : [...live.board.coins.values()].filter((c) => sameType(c.coinType, type)).map((c) => ({ decimals: 9, name: c.name, symbol: c.symbol }))[0];
    if (!known) throw new GrpcStatus(STATUS.NOT_FOUND, "coin not found");
    return { coinType: type, metadata: { id: idOf(`metadata:${type}`), ...known, description: "", iconUrl: "" } };
  },
  "sui.rpc.v2.LedgerService/GetServiceInfo"() {
    return { chainId: MANIFEST.chainIdentifier, chain: "mainnet", epoch: EPOCH, checkpointHeight: 250_000_000n };
  },
  "sui.rpc.v2.LedgerService/GetEpoch"() {
    const startMs = BigInt(Date.now() - 3_600_000);
    return {
      epoch: {
        epoch: EPOCH, referenceGasPrice: REFERENCE_GAS_PRICE,
        start: { seconds: startMs / 1_000n, nanos: 0 },
        systemState: { version: 2n, epoch: EPOCH, protocolVersion: 100n, referenceGasPrice: REFERENCE_GAS_PRICE, epochStartTimestampMs: startMs, safeMode: false },
      },
    };
  },
  "sui.rpc.v2.LedgerService/GetObject"(input: { objectId?: string }, live) {
    const object = objectAt(live, input.objectId ?? "0x0");
    if (!object) throw new GrpcStatus(STATUS.NOT_FOUND, "object not found");
    return { object };
  },
  "sui.rpc.v2.LedgerService/BatchGetObjects"(input: { requests?: { objectId?: string }[] }, live) {
    return {
      objects: (input.requests ?? []).map(({ objectId }) => {
        const object = objectAt(live, objectId ?? "0x0");
        return { result: object ? { oneofKind: "object", object } : { oneofKind: "error", error: { code: STATUS.NOT_FOUND, message: `object ${objectId} not found` } } };
      }),
    };
  },
  "sui.rpc.v2.LedgerService/GetTransaction"(input: { digest?: string }) {
    const ran = transactionOf(input.digest ?? "");
    if (!ran) throw new GrpcStatus(STATUS.NOT_FOUND, "transaction not found");
    return { transaction: executedMessage(ran) };
  },
  "sui.rpc.v2.TransactionExecutionService/SimulateTransaction"(input, live) {
    if (!input.transaction?.bcs?.value?.length) return { transaction: withGas(input.transaction, live) };
    return { transaction: executedMessage(simulate(live.board, transactionBytes(input), balanceOf(live))) };
  },
  async "sui.rpc.v2.TransactionExecutionService/ExecuteTransaction"(input: { transaction?: { bcs?: { value?: Uint8Array } }; signatures?: { bcs?: { value?: Uint8Array } }[] }, live) {
    const signature = input.signatures?.[0]?.bcs?.value;
    if (!signature) throw new GrpcStatus(STATUS.INVALID_ARGUMENT, "a signature is required");
    try {
      return { transaction: executedMessage(await execute(live.board, transactionBytes(input), toBase64(signature), balanceOf(live))) };
    } catch (error) {
      if (error instanceof GrpcStatus) throw error;
      throw new GrpcStatus(STATUS.INVALID_ARGUMENT, error instanceof Error ? error.message : "invalid transaction");
    }
  },
};

/** One gRPC-web frame: flag byte, big-endian length, payload. */
function frame(flag: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = flag;
  new DataView(out.buffer).setUint32(1, payload.length);
  out.set(payload, 5);
  return out;
}

function grpcError(code: number, message: string): Response {
  return new Response(null, {
    status: 200,
    headers: { "content-type": "application/grpc-web+proto", "grpc-status": String(code), "grpc-message": encodeURIComponent(message) },
  });
}

/** Answers one gRPC-web call (`/sui.rpc.v2.<Service>/<Method>`), or null when the path is not one. */
export async function fullnode(request: Request, path: string, live: StubLive): Promise<Response | null> {
  const [, serviceName, methodName] = /^\/(sui\.rpc\.v2\.\w+)\/(\w+)$/.exec(path) ?? [];
  if (!serviceName || !methodName) return null;
  const key = `${serviceName}/${methodName}`;
  const method = services.get(serviceName)?.methods.find((m) => m.name === methodName);
  const handler = handlers[key];
  if (!method || !handler) {
    unanswered.push(key.replace("sui.rpc.v2.", ""));
    return grpcError(STATUS.UNIMPLEMENTED, `the e2e fullnode does not answer ${key}`);
  }
  // The SDK's gRPC-web transport speaks either binary frames or `grpc-web-text` (the same frames, base64);
  // the curve read sends text, so the answer goes back in the format asked.
  const text = (request.headers.get("content-type") ?? "").startsWith("application/grpc-web-text");
  const raw = new Uint8Array(await request.arrayBuffer());
  const body = text ? fromBase64(new TextDecoder().decode(raw).trim()) : raw;
  if (body.length < 5 || body[0] !== 0) return grpcError(STATUS.INVALID_ARGUMENT, "expected one uncompressed gRPC-web frame");
  const length = new DataView(body.buffer, body.byteOffset).getUint32(1);
  try {
    const answer = method.O.create(await handler(method.I.fromBinary(body.subarray(5, 5 + length)), live));
    const trailer = new TextEncoder().encode("grpc-status:0\r\ngrpc-message:\r\n");
    const message = frame(0, method.O.toBinary(answer));
    const out = new Uint8Array(message.length + trailer.length + 5);
    out.set(message);
    out.set(frame(0x80, trailer), message.length);
    return text
      ? new Response(toBase64(out), { status: 200, headers: { "content-type": "application/grpc-web-text+proto" } })
      : new Response(out, { status: 200, headers: { "content-type": "application/grpc-web+proto" } });
  } catch (error) {
    if (error instanceof GrpcStatus) return grpcError(error.code, error.message);
    throw error;
  }
}

export function resetFullnode() {
  unanswered.length = 0;
  resetChain();
}
