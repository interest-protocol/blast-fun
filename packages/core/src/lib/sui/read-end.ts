import { bcs } from "@mysten/sui/bcs";
import { fromBase64, normalizeSuiAddress } from "@mysten/sui/utils";

type Program = NonNullable<ReturnType<typeof bcs.TransactionKind.parse>["ProgrammableTransaction"]>;

const CLOCK = normalizeSuiAddress("0x6");
/** The three calls that `endingAt` (modules/sponsor/end-time.ts) puts last, in their order. */
const END_CALLS = [`${normalizeSuiAddress("0x2")}::clock::timestamp_ms`, `${normalizeSuiAddress("0x1")}::u64::checked_sub`, `${normalizeSuiAddress("0x1")}::option::destroy_some`];

const targetOf = (command: Program["commands"][number]) => {
  const call = command.MoveCall;
  return call ? `${normalizeSuiAddress(call.package)}::${call.module}::${call.function}` : "";
};

/**
 * Until when Sui lets a program run, and the program without the three calls that say so. Null unless exactly those
 * three stand last, once, each fed by the one before.
 */
export function readEnd(program: Program, endCalls: readonly string[] = END_CALLS): Readonly<{ endMs: number; rest: Program }> | null {
  const first = program.commands.length - endCalls.length;
  if (first <= 0) return null;
  const [commands, last] = [program.commands.slice(0, first), program.commands.slice(first)];
  const [now, left, some] = last.map((command) => command.MoveCall);
  const once = last.every((command, at) => targetOf(command) === endCalls[at]) && !commands.some((command) => endCalls.includes(targetOf(command)));
  if (!once || !now || !left || !some) return null;

  const [clock, end] = [now.arguments[0], left.arguments[0]].map((argument) => (argument?.$kind === "Input" ? program.inputs[argument.Input] : undefined));
  const time = clock?.Object?.SharedObject;
  const endBytes = end?.Pure ? fromBase64(end.Pure.bytes) : null;
  const fits = now.arguments.length === 1 && left.arguments.length === 2 && some.arguments.length === 1
    && now.typeArguments.length === 0 && left.typeArguments.length === 0 && some.typeArguments.length === 1 && some.typeArguments[0] === "u64"
    && time !== undefined && normalizeSuiAddress(time.objectId) === CLOCK && !time.mutable
    && left.arguments[1]?.Result === first && some.arguments[0]?.Result === first + 1;
  if (!fits || endBytes?.length !== 8) return null;
  return { endMs: Number(bcs.u64().parse(endBytes)), rest: { ...program, commands } };
}
