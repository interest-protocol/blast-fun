import {
  linearVestedAt,
  validateCheckpointSchedule,
  validateLinearSchedule,
} from "@interest-protocol/blast-util-sdk/vesting";
import {
  createVestingSchema,
  formatVestingAmount,
  parseVestingAmount,
  type CreateVesting,
} from "@blast/core/modules/vesting/model.ts";
import { NOT_A_WALLET, wholeSuiAddressProblem } from "@blast/core/lib/sui/ids.ts";
import { isValidSuiNSName } from "@mysten/sui/utils";
const DAY = 86_400_000n;
export type Release = Readonly<{ key: string; date: string; amount: string }>;
export type ScheduleInput = Readonly<{
  kind: "linear" | "checkpoints";
  start: string;
  end: string;
  cliffDays: string;
  periodDays: string;
  periods: string;
  releases: readonly Release[];
  decimals: number;
}>;
export type CreationInput = ScheduleInput &
  Readonly<{
    coinType: string;
    total: string;
    beneficiary: string;
    cancelable: boolean;
    refund: string;
    capRecipient: string;
  }>;
/** What stops a creation: the whole story beside its field, and the few words the main button says. */
export class CreationFieldError extends Error {
  readonly field: string;
  /** The button's words: what to add, or what to change. */
  readonly action: string;
  /** Still to be filled in: nothing is wrong yet. */
  readonly missing: boolean;
  constructor(field: string, message: string, action: string, missing = false) {
    super(message);
    this.field = field;
    this.action = action;
    this.missing = missing;
  }
}

function integer(text: string, field: string, minimum: bigint): bigint {
  if (
    !/^\d+$/.test(text) ||
    BigInt(text) < minimum ||
    BigInt(text) > 18_446_744_073_709_551_615n
  )
    throw new CreationFieldError(
      field,
      `Enter a whole number of at least ${minimum}.`,
      `Check the ${field}`,
    );
  return BigInt(text);
}

/** "YYYY-MM-DDTHH:mm[:ss[.sss]][Z]", always read as UTC. */
const UTC_WALL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{3}))?)?Z?$/;

const DATE_ACTIONS = new Map([["start", "Choose a start date"], ["end", "Choose an end date"]]);

export function releaseTimestamp(text: string, field: string): bigint {
  const parts = UTC_WALL.exec(text)?.slice(1).map((part) => Number(part ?? 0));
  if (parts) {
    const [year, month, day, hour, minute, second, ms] = parts as [number, number, number, number, number, number, number];
    const value = Date.UTC(year, month - 1, day, hour, minute, second, ms);
    const date = new Date(value);
    // Date.UTC rolls 30 Feb into March and 24:00 into the next day; refuse those.
    if (
      value > 0 &&
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day &&
      date.getUTCHours() === hour &&
      date.getUTCMinutes() === minute &&
      date.getUTCSeconds() === second
    )
      return BigInt(value);
  }
  throw new CreationFieldError(field, "Choose a valid date and time in UTC.", DATE_ACTIONS.get(field) ?? "Choose a release date", !parts);
}

/** An empty box and a zero still wait for a number. */
function amountAction(text: string, field: string): [action: string, missing: boolean] {
  const total = field === "total";
  if (!/[1-9]/.test(text)) return [total ? "Enter an amount" : "Enter a release amount", true];
  return [total ? "Check the amount" : "Check the release amount", false];
}

export function amountAtoms(
  text: string,
  decimals: number,
  field = "total",
): bigint {
  try {
    return BigInt(parseVestingAmount(text, decimals));
  } catch {
    throw new CreationFieldError(
      field,
      `Enter a positive amount with up to ${decimals} decimal places.`,
      ...amountAction(text, field),
    );
  }
}

/** The preview and transaction intent share this exact construction and SDK validation. */
export function createSchedule(
  input: ScheduleInput,
  total: bigint,
  now = BigInt(Date.now()),
): CreateVesting["schedule"] {
  if (input.kind === "linear") {
    const start = releaseTimestamp(input.start, "start");
    const end = releaseTimestamp(input.end, "end");
    if (end <= start)
      throw new CreationFieldError("end", "Choose an end after the start.", "Choose a later end date");
    const schedule = {
      startMs: start,
      // An empty cliff is no cliff: the box starts empty so typing never joins a "0" (#1012).
      cliffMs: integer(input.cliffDays.trim() || "0", "cliff", 0n) * DAY,
      // At Sui Clock's millisecond precision this is exactly total * elapsed / duration.
      periodMs: 1n,
      periods: end - start,
    };
    if (schedule.startMs < now + 60_000n)
      throw new CreationFieldError(
        "start",
        "Choose a start at least one minute in the future.",
        "Choose a later start date",
      );
    if (schedule.cliffMs > schedule.periodMs * schedule.periods)
      throw new CreationFieldError(
        "cliff",
        "The cliff cannot end after vesting ends.",
        "Choose a shorter cliff",
      );
    try {
      validateLinearSchedule(schedule, now);
    } catch {
      throw new CreationFieldError(
        "end",
        "This schedule exceeds the supported duration.",
        "Choose an earlier end date",
      );
    }
    return {
      kind: "linear",
      start_ms: String(schedule.startMs),
      cliff_ms: String(schedule.cliffMs),
      period_ms: String(schedule.periodMs),
      periods: String(schedule.periods),
    };
  }
  if (input.releases.length < 1 || input.releases.length > 256)
    throw new CreationFieldError("releases", "Choose 1–256 releases.", "Use 1 to 256 releases");
  let cumulative = 0n;
  let previous = 0n;
  const checkpoints = input.releases.map((release, index) => {
    const time = releaseTimestamp(release.date, `date-${release.key}`);
    if (index === 0 && time < now + 60_000n)
      throw new CreationFieldError(
        `date-${release.key}`,
        "Choose a release at least one minute in the future.",
        "Choose a later release date",
      );
    if (time <= previous)
      throw new CreationFieldError(
        `date-${release.key}`,
        "Each release must be later than the previous one.",
        "Put the release dates in order",
      );
    previous = time;
    cumulative += amountAtoms(
      release.amount,
      input.decimals,
      `amount-${release.key}`,
    );
    return { timestampMs: time, cumulativeAmount: cumulative };
  });
  if (cumulative !== total)
    throw new CreationFieldError(
      "releases",
      "Release amounts must add up to the entire locked amount.",
      "Match the releases to the amount",
    );
  validateCheckpointSchedule(checkpoints, total, now);
  return {
    kind: "checkpoints",
    checkpoints: checkpoints.map((point) => ({
      timestamp_ms: String(point.timestampMs),
      cumulative_amount: String(point.cumulativeAmount),
    })),
  };
}

const ADDRESS_ACTIONS = {
  beneficiary: "Add a recipient",
  refund: "Add a refund wallet",
  capRecipient: "Add who can cancel",
} as const;

function addressAction(field: keyof typeof ADDRESS_ACTIONS, address: string): [action: string, missing: boolean] {
  if (!address) return [ADDRESS_ACTIONS[field], true];
  // Leaving the field looks the name up and puts its address there.
  if (isValidSuiNSName(address)) return ["Check the wallet name", true];
  return ["Use a 0x address or name.sui", false];
}

function addressMessage(address: string): string {
  if (!address || isValidSuiNSName(address)) return "Enter a full Sui address: 0x followed by 64 hexadecimal characters.";
  return wholeSuiAddressProblem(address) ?? NOT_A_WALLET;
}

export function createIntent(
  input: CreationInput,
  now = BigInt(Date.now()),
): CreateVesting {
  const total = amountAtoms(input.total, input.decimals);
  const addresses: (keyof typeof ADDRESS_ACTIONS)[] = input.cancelable ? ["beneficiary", "refund", "capRecipient"] : ["beneficiary"];
  for (const field of addresses) {
    const address = input[field].trim();
    if (
      !/^0x[\da-f]{64}$/i.test(address) ||
      /^0x0{64}$/i.test(address)
    )
      throw new CreationFieldError(
        field,
        addressMessage(address),
        ...addressAction(field, address),
      );
  }
  return createVestingSchema.parse({
    action: "create",
    coinType: input.coinType,
    total: String(total),
    beneficiary: input.beneficiary.trim(),
    refundRecipient: input.cancelable ? input.refund.trim() : null,
    cancelCapRecipient: input.cancelable ? input.capRecipient.trim() : null,
    schedule: createSchedule(input, total, now),
  });
}

export function linearReleaseSummary(
  schedule: Extract<CreateVesting["schedule"], { kind: "linear" }>,
  total: bigint,
) {
  const state = {
    startMs: BigInt(schedule.start_ms),
    cliffMs: BigInt(schedule.cliff_ms),
    periodMs: BigInt(schedule.period_ms),
    periods: BigInt(schedule.periods),
  };
  const firstNonzeroPeriod = (state.periods + total - 1n) / total;
  const firstStep = state.startMs + state.periodMs * firstNonzeroPeriod;
  const cliffEnd = state.startMs + state.cliffMs;
  const first = firstStep > cliffEnd ? firstStep : cliffEnd;
  const final = state.startMs + state.periodMs * state.periods;
  return {
    start: state.startMs,
    first,
    final,
    firstAmount: linearVestedAt(total, state, first),
    cliffEnd,
  };
}

/** Equal, dated tranches use the checkpoint contract, including exact atom remainders. */
export function regularCheckpointReleases(
  input: ScheduleInput,
  total: bigint,
): readonly Release[] {
  const count = integer(input.periods, "periods", 1n);
  if (count > 256n)
    throw new CreationFieldError("periods", "Choose 1–256 releases.", "Use 1 to 256 releases");
  const start = releaseTimestamp(input.start, "start");
  const interval = integer(input.periodDays, "interval", 1n) * DAY;
  const amounts = splitReleaseAtoms(total, Number(count));
  return amounts.map((amount, index) => {
    const time = start + interval * BigInt(index + 1);
    // releaseTimestamp reads four-digit years only, so stop before 10000-01-01T00:00Z.
    if (time >= 253_402_300_800_000n)
      throw new CreationFieldError("periods", "Choose a shorter schedule.", "Choose a shorter schedule");
    return {
      key: `regular-${index}`,
      date: new Date(Number(time)).toISOString(),
      amount: formatVestingAmount(amount, input.decimals),
    };
  });
}

/** First rows receive one extra atom; every row remains positive and sums exactly. */
export function splitReleaseAtoms(
  total: bigint,
  count: number,
): readonly bigint[] {
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > 256 ||
    total < BigInt(count)
  )
    throw new Error("Each release needs at least one atomic unit.");
  const rows = BigInt(count);
  return Array.from(
    { length: count },
    (_, index) => total / rows + (BigInt(index) < total % rows ? 1n : 0n),
  );
}
