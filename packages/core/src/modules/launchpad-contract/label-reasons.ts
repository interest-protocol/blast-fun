import { z } from "zod";
import { EVENT_CURSOR } from "./cursor.ts";

/**
 * Why blast-infra stamped a trade's labels (`label_reasons`, asked with `label_reasons=true`
 * beside `wallet_labels=true`). Each figure comes with the cutoff it was judged against, so the
 * interface never states a threshold of its own. Older rows and engines without the field carry
 * none: the tag is then shown without a reason.
 */
export type WhaleReason =
  | Readonly<{ rule: "trade_usd"; value: string; cutoff: string }>
  | Readonly<{ rule: "holding_bps"; value: string; cutoff: string; balance: string; liveSupply: string }>;

export type SniperReason = Readonly<{
  rule: "first_minute_buy";
  /** Seconds from public trading opening to the wallet's first buy. */
  value: number;
  cutoff: number;
  amountUsd: string | null;
  coinAmount: string;
  /** The first buy's activity position. */
  position: string;
}>;

export type LabelReasons = Readonly<{ whale?: readonly WhaleReason[]; sniper?: readonly SniperReason[] }>;

// Dollar strings: trailing zeros (`12400.50`) are accepted, so a formatting choice never hides a reason.
const usd = z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/);
const uint = z.string().regex(/^(0|[1-9][0-9]*)$/);
const seconds = z.number().int().nonnegative();

const tradeUsd = z.object({ rule: z.literal("trade_usd"), value: usd, cutoff: usd })
  .transform(({ rule, value, cutoff }): WhaleReason => ({ rule, value, cutoff }));
const holdingBps = z.object({ rule: z.literal("holding_bps"), value: uint, cutoff: uint, balance: uint, live_supply: uint })
  .transform(({ rule, value, cutoff, balance, live_supply }): WhaleReason => ({ rule, value, cutoff, balance, liveSupply: live_supply }));
const firstMinuteBuy = z.object({
  rule: z.literal("first_minute_buy"),
  value: seconds,
  cutoff: seconds,
  amount_usd: usd.nullable(),
  coin_amount: uint,
  position: z.string().regex(EVENT_CURSOR),
}).transform(({ rule, value, cutoff, amount_usd, coin_amount, position }): SniperReason => ({
  rule, value, cutoff, amountUsd: amount_usd, coinAmount: coin_amount, position,
}));

/**
 * Each entry stands alone: one with a rule this client does not know yet, or that does not read
 * as its rule, is left out and the others still explain the tag. A known rule's extra fields are
 * ignored, so the engine can add detail without a web release.
 */
function entries<T>(value: unknown, known: Readonly<Record<string, z.ZodType<T>>>): readonly T[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const rule = entry && typeof entry === "object" ? (entry as { rule?: unknown }).rule : undefined;
    const schema = typeof rule === "string" && Object.hasOwn(known, rule) ? known[rule] : undefined;
    const reason = schema?.safeParse(entry);
    return reason?.success ? [reason.data] : [];
  });
}

/**
 * A trade's label reasons, each kept only beside its own label. An explanation never fails the
 * page it rides on: what does not read as a reason is left out, and the tag shows without it.
 */
export function parseLabelReasons(value: unknown, labels: readonly string[]): LabelReasons | undefined {
  if (value === undefined || value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const whale = labels.includes("whale") ? entries(raw.whale, { trade_usd: tradeUsd, holding_bps: holdingBps }) : [];
  const sniper = labels.includes("sniper") ? entries(raw.sniper, { first_minute_buy: firstMinuteBuy }) : [];
  const reasons = {
    ...(whale.length ? { whale } : {}),
    ...(sniper.length ? { sniper } : {}),
  };
  return Object.keys(reasons).length ? reasons : undefined;
}
