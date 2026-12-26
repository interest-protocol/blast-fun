import { z } from "zod";

import { BALANCE_EVENT_SLOT, EVENT_CURSOR } from "../launchpad-contract/cursor.ts";
import { ACTIVITY_VENUES } from "../launchpad-contract/venues.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

/**
 * What of blast-infra's `/v1/ws` crosses to a browser as a hint. The market
 * stream relay uses it, carrying hints beside a chart's trades.
 *
 * A hint is a signal, not data: "look now" plus the fields that select which
 * reads it affects. Nothing else of the engine's frame crosses, so neither a
 * malformed nor a malicious upstream frame can paint anything; the page reads
 * its own route.
 *
 * Bounded trade and commitment details also support activity cues without a
 * read. A cue does not determine a balance, price, or transaction input.
 */

/** A canonical coin type, as blast-infra names one: `0x<64 hex>::<module>::<Name>`. */
const LIFECYCLE_STATES = ["opened", "funded", "migrated", "cancelled"] as const;
type LifecycleState = (typeof LIFECYCLE_STATES)[number];

const U64_MAX = "18446744073709551615";
const atoms = z.string().regex(/^(?:0|[1-9][0-9]{0,19})$/).refine((value) => value.length < U64_MAX.length || value <= U64_MAX);
const feesSchema = z.object({ quote: atoms, meme: atoms });

export type ActivityTradeFees = Readonly<z.infer<typeof feesSchema>>;

const activityCueHint = z.object({
  kind: z.enum(["trade_buy", "trade_sell", "presale_commit"]),
  presale_id: z.string().regex(SUI_OBJECT_ID_PATTERN).nullish().catch(undefined),
  coin_type: z.string().max(320).regex(COIN_TYPE).nullish().catch(undefined),
  /** The trader's wallet: lets a signed-in tab tell a buy by someone it follows without a read. */
  actor: z.string().regex(SUI_OBJECT_ID_PATTERN).nullish().catch(undefined),
  venue: z.enum(ACTIVITY_VENUES).nullish().catch(undefined),
  timestamp_ms: z.number().int().positive().nullish().catch(undefined),
  /** The event's quote amount in atoms (a u64), quote coin and USD value. */
  quote_atoms: atoms.nullish().catch(undefined),
  fees: feesSchema.nullish().catch(undefined),
  // Bounded so a hint with every field stays under its 1,024-byte budget.
  quote_type: z.string().max(160).regex(COIN_TYPE).nullish().catch(undefined),
  usd: z.string().max(48).regex(/^(?:0|[1-9][0-9]{0,28})(?:\.[0-9]{1,18})?$/).nullish().catch(undefined),
});

type Present<T> = { [K in keyof T]?: NonNullable<T[K]> };

const usdSchema = z.string().max(48).regex(/^(?:0|[1-9][0-9]{0,28})(?:\.[0-9]{1,18})?$/);

/**
 * A native curve trade blast-infra saw executed, before its checkpoint committed (`activity_provisional`).
 * Its `activity_id` is the committed trade's, so the committed hint and any read of the row repeat it.
 * `usd`, when present, is the relay's estimate from the latest committed price of the quote coin.
 */
const provisionalTradeHint = z.object({
  type: z.literal("activity_provisional"),
  activity_id: z.string().max(128).regex(EVENT_CURSOR),
  kind: z.enum(["trade_buy", "trade_sell"]),
  coin_type: z.string().max(320).regex(COIN_TYPE),
  actor: z.string().regex(SUI_OBJECT_ID_PATTERN).nullish().catch(undefined),
  quote_atoms: atoms,
  quote_type: z.string().max(160).regex(COIN_TYPE),
  usd: usdSchema.nullish().catch(undefined),
  timestamp_ms: z.number().int().positive().nullish().catch(undefined),
});

export type ProvisionalTradeHint = Readonly<{
  type: "activity_provisional"; activity_id: string; kind: "trade_buy" | "trade_sell"; coin_type: string;
  quote_atoms: string; quote_type: string; venue: "blast_curve"; actor?: string; usd?: string; timestamp_ms?: number;
}>;

export type Hint =
  | Readonly<{ type: "activity"; activity_id: string } & Present<z.infer<typeof activityCueHint>>>
  | ProvisionalTradeHint
  | Readonly<{ type: "presale_lifecycle"; presale_id: string; state: LifecycleState }>
  /** A coin's identity (name, symbol, description, icon) changed: blast-infra's `metadata` state message. */
  | Readonly<{ type: "metadata"; coin: string; cursor: string }>;

export const hintSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("activity"), activity_id: z.string().max(128) }),
  z.object({ type: z.literal("presale_lifecycle"), presale_id: z.string().regex(SUI_OBJECT_ID_PATTERN), state: z.enum(LIFECYCLE_STATES) }),
  z.object({ type: z.literal("metadata"), coin: z.string().regex(COIN_TYPE), cursor: z.string().regex(EVENT_CURSOR) }),
]);

/** The fields that hold a value. */
function present<T extends Record<string, string | number | null | undefined>>(fields: T): Present<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as Present<T>;
}

/** A provisional trade's hint, or null when the frame is not a well-formed one. */
function provisionalHintOf(frame: Readonly<Record<string, unknown>>): ProvisionalTradeHint | null {
  const provisional = provisionalTradeHint.safeParse(frame);
  if (!provisional.success || provisional.data.quote_atoms === "0") return null;
  const { actor, usd, timestamp_ms, ...trade } = provisional.data;
  return { ...trade, venue: "blast_curve", ...present({ actor, usd, timestamp_ms }) };
}

/** The hint `frame` becomes in a browser, or null when it carries none. */
export function hintOf(frame: Readonly<Record<string, unknown>>): Hint | null {
  if (frame.type === "activity_provisional") return provisionalHintOf(frame);
  const parsed = hintSchema.safeParse(frame);
  if (!parsed.success) return null;
  if (parsed.data.type === "activity" && EVENT_CURSOR.test(parsed.data.activity_id)) {
    const cue = activityCueHint.safeParse(frame);
    if (cue.success) {
      const { kind, presale_id, coin_type, actor, venue, timestamp_ms, quote_atoms, quote_type, usd, fees } = cue.data;
      const commitment = kind === "presale_commit";
      if (commitment ? presale_id : presale_id || coin_type) {
        const fields = { presale_id, coin_type, timestamp_ms, quote_atoms, quote_type, usd };
        const [, , eventSlot, part] = parsed.data.activity_id.split(":");
        const fill = eventSlot !== BALANCE_EVENT_SLOT && part === "0";
        return {
          ...parsed.data, kind, ...present(fields), ...(!commitment && present({ actor, venue })),
          ...(!commitment && fill && fees && quote_type && { fees }),
        };
      }
    }
  }
  return parsed.data;
}

const USD_SCALE = 10n ** 18n;
/** A committed trade older than this no longer prices a provisional one. */
export const PROVISIONAL_USD_RATE_MAX_AGE_MS = 2 * 60_000;

/** `usd` as an integer of 18 fractional digits. */
function scaledUsd(usd: string): bigint {
  const [whole, fraction = ""] = usd.split(".");
  return BigInt(whole) * USD_SCALE + BigInt(fraction.padEnd(18, "0"));
}

/** An integer of 18 fractional digits as a decimal string, without trailing zeros. */
function usdText(scaled: bigint): string {
  const whole = scaled / USD_SCALE;
  const fraction = (scaled % USD_SCALE).toString().padStart(18, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/**
 * The dollar rate of each quote coin, taken from the latest committed trade hint that priced it, so a
 * provisional trade (which has no price yet) shows dollars at once. The estimate is that trade's dollars
 * per atom times this trade's atoms, rounded down. The committed hint for the same trade carries the same
 * activity_id, so screens that already showed the estimate keep it; a short rate age keeps it close.
 */
export class QuoteUsdRates {
  readonly #rates = new Map<string, Readonly<{ usd: bigint; atoms: bigint; atMs: number }>>();

  /** Records a committed trade hint's rate. */
  observe(hint: Hint, nowMs: number): void {
    if (hint.type !== "activity" || (hint.kind !== "trade_buy" && hint.kind !== "trade_sell")) return;
    if (!hint.usd || !hint.quote_atoms || !hint.quote_type || hint.quote_atoms === "0") return;
    this.#rates.set(hint.quote_type, { usd: scaledUsd(hint.usd), atoms: BigInt(hint.quote_atoms), atMs: nowMs });
  }

  /** A provisional trade with its estimated `usd`, or as it is when no fresh rate prices its quote coin. */
  price(hint: ProvisionalTradeHint, nowMs: number): ProvisionalTradeHint {
    const rate = this.#rates.get(hint.quote_type);
    if (!rate || nowMs - rate.atMs > PROVISIONAL_USD_RATE_MAX_AGE_MS) return hint;
    const usd = usdText(rate.usd * BigInt(hint.quote_atoms) / rate.atoms);
    return usdSchema.safeParse(usd).success ? { ...hint, usd } : hint;
  }
}
