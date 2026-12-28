import { bcs } from "@mysten/sui/bcs";
import { normalizeSuiAddress } from "@mysten/sui/utils";

const CLOCK = normalizeSuiAddress("0x6");
const STD = normalizeSuiAddress("0x1");
const SUI = normalizeSuiAddress("0x2");

/** The server gives an app's transaction this long: more than its gas reservation. */
export const APP_ENDS_AFTER_MS = 150_000;
/** A phone signs nothing that ends later than this from now, and neither do we. */
export const APP_LATEST_END_MS = 180_000;

/**
 * The same transaction, which Sui aborts as a whole once its clock is past `endMs`. Its bytes can name only epochs as
 * their end on mainnet (protocol 145), so these three calls carry the time:
 * `option::destroy_some(u64::checked_sub(endMs, clock::timestamp_ms(clock)))`, and `none` aborts.
 * They stand last, so no other command's number changes. Delete this once mainnet takes `max_timestamp`.
 */
export function endingAt(kindBytes: Uint8Array, endMs: number): Uint8Array {
  const program = bcs.TransactionKind.parse(kindBytes).ProgrammableTransaction;
  if (!program) throw new Error("Only a programmable transaction can carry its end.");
  // Sui refuses a transaction that names one object twice.
  const named = program.inputs.findIndex((input) => input.Object?.SharedObject?.objectId === CLOCK);
  const end = program.inputs.length;
  const clock = named === -1 ? end + 1 : named;
  const inputs = [
    ...program.inputs,
    { Pure: { bytes: bcs.u64().serialize(endMs).toBase64() } },
    ...(named === -1 ? [{ Object: { SharedObject: { objectId: CLOCK, initialSharedVersion: "1", mutable: false } } }] : []),
  ];
  const first = program.commands.length;
  return bcs.TransactionKind.serialize({ ProgrammableTransaction: { inputs, commands: [
    ...program.commands,
    { MoveCall: { package: SUI, module: "clock", function: "timestamp_ms", typeArguments: [], arguments: [{ Input: clock }] } },
    { MoveCall: { package: STD, module: "u64", function: "checked_sub", typeArguments: [], arguments: [{ Input: end }, { Result: first }] } },
    { MoveCall: { package: STD, module: "option", function: "destroy_some", typeArguments: ["u64"], arguments: [{ Result: first + 1 }] } },
  ] } }).toBytes();
}
