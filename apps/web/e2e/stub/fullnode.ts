/**
 * The stub's Sui fullnode: gRPC-web on loopback, answering only the calls the specs' flows make, encoded with the
 * Sui SDK's own message types. The app's node is a constant (`SUI_MAINNET_GRPC_URL`), so the harness routes the
 * browser's calls to it here (lib/home.ts); nothing reaches a real node, and nothing executes.
 *
 * - NameService/LookupName: `SUI_NAMES` (a SuiNS name typed in an address field); others NOT_FOUND.
 * - NameService/ReverseLookupName: NOT_FOUND (no wallet has a default name).
 * - StateService/GetBalance and ListOwnedObjects (coins): the viewer's wallet coins (`walletCoins`), one coin
 *   object each; any other owner or coin holds nothing. A withdrawal builds its transaction kind from these.
 * Any other method answers UNIMPLEMENTED and is listed in `unanswered`, so a spec sees what its flow asked for.
 */
import { createHash } from "node:crypto";

import { normalizeStructTag, normalizeSuiAddress, toBase58 } from "@mysten/sui/utils";

import { VIEWER } from "./board.ts";
import type { StubLive } from "./route.ts";
import { walletCoins } from "./trades.ts";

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
for (const [file, name] of [["name_service.mjs", "NameService"], ["state_service.mjs", "StateService"]] as const) {
  const service = (await import(`${PROTO}${file}`))[name] as Service;
  services.set(service.typeName, service);
}

const STATUS = { NOT_FOUND: 5, UNIMPLEMENTED: 12, UNAVAILABLE: 14, INVALID_ARGUMENT: 3 } as const;
class GrpcStatus extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

const sameType = (a: string, b: string) => normalizeStructTag(a) === normalizeStructTag(b);
const digestOf = (seed: string) => toBase58(createHash("sha256").update(`digest:${seed}`).digest());
const idOf = (seed: string) => `0x${createHash("sha256").update(`coin:${seed}`).digest("hex")}`;

/** The viewer's coins as the node holds them: type, total, and one coin object carrying it. */
function coinsOf(live: StubLive, owner: string) {
  if (!owner || normalizeSuiAddress(owner) !== VIEWER.address) return [];
  return walletCoins(live.board).map((coin) => ({ coinType: coin.coin_type, atoms: BigInt(coin.atoms) }));
}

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
  "sui.rpc.v2.NameService/ReverseLookupName"() {
    throw new GrpcStatus(STATUS.NOT_FOUND, "no default name");
  },
  "sui.rpc.v2.StateService/GetBalance"(input: { owner?: string; coinType?: string }, live) {
    const coin = coinsOf(live, input.owner ?? "").find((c) => sameType(c.coinType, input.coinType ?? ""));
    const atoms = coin?.atoms ?? 0n;
    return { balance: { coinType: input.coinType, balance: atoms, coinBalance: atoms, addressBalance: 0n } };
  },
  "sui.rpc.v2.StateService/ListOwnedObjects"(input: { owner?: string; objectType?: string }, live) {
    const wanted = /^0x2::coin::Coin<(.+)>$/.exec(input.objectType ?? "")?.[1];
    if (!wanted) throw new GrpcStatus(STATUS.UNIMPLEMENTED, "the stub lists coins only");
    const objects = coinsOf(live, input.owner ?? "").filter((c) => sameType(c.coinType, wanted)).map((c) => ({
      objectId: idOf(c.coinType),
      version: 1_000n,
      digest: digestOf(c.coinType),
      owner: { kind: 1, address: VIEWER.address },
      objectType: `0x2::coin::Coin<${c.coinType}>`,
      balance: c.atoms,
    }));
    return { objects };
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
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length < 5 || body[0] !== 0) return grpcError(STATUS.INVALID_ARGUMENT, "expected one uncompressed gRPC-web frame");
  const length = new DataView(body.buffer, body.byteOffset).getUint32(1);
  try {
    const answer = method.O.create(handler(method.I.fromBinary(body.subarray(5, 5 + length)), live));
    const trailer = new TextEncoder().encode("grpc-status:0\r\ngrpc-message:\r\n");
    const message = frame(0, method.O.toBinary(answer));
    const out = new Uint8Array(message.length + trailer.length + 5);
    out.set(message);
    out.set(frame(0x80, trailer), message.length);
    return new Response(out, { status: 200, headers: { "content-type": "application/grpc-web+proto" } });
  } catch (error) {
    if (error instanceof GrpcStatus) return grpcError(error.code, error.message);
    throw error;
  }
}

export function resetFullnode() {
  unanswered.length = 0;
}
