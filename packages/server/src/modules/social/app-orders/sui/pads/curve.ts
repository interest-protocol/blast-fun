import { z } from "zod";
import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { padKind, POPULAR_SHARED, sameId, type PadKind } from "./contracts.ts";

const ALL_BPS = 10_000n;
const CLOCK = { objectId: normalizeSuiAddress("0x6"), initialSharedVersion: "1", mutable: false } as const;
const atoms = z.string().regex(/^[0-9]{1,20}$/).transform(BigInt);

/** What a curve takes and gives, in atoms. */
type Fill = Readonly<{ out: bigint; /** The launchpad's and the creator's fees, in the coin the curve takes. */ fee: bigint }>;

/** Another launchpad's curve while it trades. */
export type PadCurve = Readonly<{
  kind: PadKind;
  curve: Readonly<{ objectId: string; initialSharedVersion: string }>;
  quoteType: string;
  feeBps: number;
  creatorFeeBps: number;
  /** Why nobody can buy now. Sales go on. */
  buysStopped: "changed" | "paused" | "launching" | "locked" | null;
  /** Null when the curve has less left than that. The buy that fills a curve ends its trading, so we leave it to others. */
  buy(paid: bigint): Fill | null;
  /** Null when the amount is too small to give anything. */
  sell(sold: bigint): Fill | null;
}>;

/** `graduated`: it trades in a pool, as any other coin. `closed`: full, and its pool is not open yet. `not_ours`: a curve we don't trade. */
export type PadCurveState = PadCurve | "graduated" | "closed" | "not_ours";

const up = (value: bigint, by: bigint) => (value + by - 1n) / by;

const popularSchema = z.object({
  params: z.object({ trade_fee_bps: atoms }),
  virtuals: atoms, virtual_tokens: atoms, x: atoms, y: atoms, token_reserve: atoms,
  created_ms: atoms, snipe_window_ms: atoms, status: z.number().int(),
});
type PopularState = z.infer<typeof popularSchema>;
type PopularFlags = Readonly<{ sellOnly: boolean; phase: number; vested: boolean; taxBps: bigint; snipeStartMs: bigint }>;

/** Popular's own arithmetic (`curve::price_buy` and `price_sell`), which rounds for the curve. */
function popularCurve(state: PopularState, { sellOnly, phase, vested, taxBps, snipeStartMs }: PopularFlags, nowMs: number) {
  const k = state.virtuals * state.virtual_tokens;
  const bps = state.params.trade_fee_bps + taxBps;
  const early = BigInt(nowMs) < snipeStartMs + state.snipe_window_ms;
  const stopped = sellOnly ? "paused" : phase !== 0 || early ? "launching" : vested ? "locked" : null;
  return {
    stopped,
    feeBps: Number(state.params.trade_fee_bps),
    creatorFeeBps: Number(taxBps),
    buy(paid: bigint): Fill | null {
      const fee = up(paid * bps, ALL_BPS);
      const out = state.y - up(k, state.x + paid - fee);
      return paid > fee && out > 0n && out < state.token_reserve ? { out, fee } : null;
    },
    sell(sold: bigint): Fill | null {
      const gross = state.x - up(k, state.y + sold);
      const fee = up(gross * bps, ALL_BPS);
      return gross > fee ? { out: gross - fee, fee } : null;
    },
  } as const;
}

const suipumpSchema = z.object({
  sui_reserve: atoms, token_reserve: atoms, graduated: z.boolean(), paused: z.boolean(),
  anti_bot_delay: z.number().int(), created_at_ms: atoms, current_grad_threshold: atoms, version: z.string(), price_config_id: z.string(),
});
type SuiPumpState = z.infer<typeof suipumpSchema>;

const SUIPUMP = { feeBps: 100n, virtualSui: 4_369_000_000_000n, virtualTokens: 1_073_000_000_000_000n, onCurve: 800_000_000_000_000n } as const;

function suipumpCurve(state: SuiPumpState, kind: Extract<PadKind, { pad: "suipump" }>, nowMs: number) {
  const x = state.sui_reserve + SUIPUMP.virtualSui;
  const y = SUIPUMP.virtualTokens - (SUIPUMP.onCurve - state.token_reserve);
  const early = BigInt(nowMs) < state.created_at_ms + BigInt(state.anti_bot_delay) * 1_000n;
  const known = kind.versions.includes(state.version) && sameId(state.price_config_id, kind.prices.objectId);
  const stopped = !known ? "changed" : state.paused ? "paused" : early ? "launching" : null;
  return {
    stopped,
    feeBps: Number(SUIPUMP.feeBps),
    creatorFeeBps: 0,
    buy(paid: bigint): Fill | null {
      const fee = paid * SUIPUMP.feeBps / ALL_BPS;
      const net = paid - fee;
      const out = net * y / (x + net);
      return out > 0n && out < state.token_reserve && state.sui_reserve + net < state.current_grad_threshold ? { out, fee } : null;
    },
    sell(sold: bigint): Fill | null {
      const gross = sold * x / (y + sold);
      const fee = gross * SUIPUMP.feeBps / ALL_BPS;
      return gross > fee && gross <= state.sui_reserve ? { out: gross - fee, fee } : null;
    },
  } as const;
}

/** What Popular keeps beside the curve's own fields, asked of its contract in one run without a wallet. */
async function popularFlags(client: ClientWithCoreApi, kind: PadKind, curve: PadCurve["curve"], typeArguments: string[], signal?: AbortSignal): Promise<PopularFlags> {
  const tx = new Transaction();
  tx.setSender(normalizeSuiAddress("0x0"));
  const object = tx.sharedObjectRef({ ...curve, mutable: false });
  const read = (name: string, ...more: ReturnType<typeof tx.sharedObjectRef>[]) =>
    tx.moveCall({ target: `${kind.packageId}::${kind.module}::${name}`, typeArguments, arguments: [object, ...more] });
  tx.moveCall({ target: `${kind.packageId}::config::is_sell_only`, arguments: [tx.sharedObjectRef({ ...POPULAR_SHARED.config, mutable: false })] });
  read("launch_phase", tx.sharedObjectRef(CLOCK));
  read("is_vested");
  read("creator_tax_bps");
  read("snipe_start");
  const { commandResults } = await client.core.simulateTransaction({ transaction: tx, include: { commandResults: true }, checksEnabled: false, signal });
  const answer = (at: number) => {
    const bytes = commandResults?.[at]?.returnValues[0]?.bcs;
    if (!bytes) throw new Error("The curve's own reads gave no answer.");
    return bytes;
  };
  return {
    sellOnly: bcs.bool().parse(answer(0)), phase: bcs.u8().parse(answer(1)), vested: bcs.bool().parse(answer(2)),
    taxBps: BigInt(bcs.u64().parse(answer(3))), snipeStartMs: BigInt(bcs.u64().parse(answer(4))),
  };
}

/** The curve of a coin as the chain has it now. Its state decides, never our own list, which can be seconds behind. */
export async function readPadCurve(client: ClientWithCoreApi, launchId: string, coinType: string, nowMs: number, signal?: AbortSignal): Promise<PadCurveState> {
  const { objects: [object] } = await client.core.getObjects({ objectIds: [launchId], include: { json: true }, signal });
  if (!object || object instanceof Error) throw object ?? new Error("The curve was not read.");
  const known = padKind(object.type);
  if (!known || known.coinType !== coinType || !object.owner.Shared) return "not_ours";
  const { kind, quoteType } = known;
  const curve = { objectId: launchId, initialSharedVersion: object.owner.Shared.initialSharedVersion };
  const upgraded = async () => {
    const { objects: [cap] } = await client.core.getObjects({ objectIds: [kind.upgradeCap], include: { json: true }, signal });
    const { success, data } = z.object({ package: z.string() }).safeParse(cap instanceof Error ? null : cap?.json);
    return !success || !sameId(data.package, kind.packageId);
  };
  const facts = async (): Promise<ReturnType<typeof popularCurve> | ReturnType<typeof suipumpCurve> | "graduated" | "closed"> => {
    if (kind.pad === "suipump") {
      const state = suipumpSchema.parse(object.json);
      if (state.graduated) return "graduated";
      return state.sui_reserve >= state.current_grad_threshold || state.token_reserve === 0n ? "closed" : suipumpCurve(state, kind, nowMs);
    }
    // The curve that takes USDC names the same number after its quote.
    const { virtual_sui: sui, virtual_quote: quote = sui, ...fields } = object.json as Record<string, unknown>;
    const state = popularSchema.parse({ ...fields, virtuals: quote });
    if (state.status !== 0) return state.status === 2 ? "graduated" : "closed";
    return popularCurve(state, await popularFlags(client, kind, curve, kind.namesQuote ? [coinType, quoteType] : [coinType], signal), nowMs);
  };
  const [changed, state] = await Promise.all([upgraded(), facts()]);
  if (typeof state === "string") return state;
  const { stopped, ...rest } = state;
  return { kind, curve, quoteType, buysStopped: changed ? "changed" : stopped, ...rest };
}
