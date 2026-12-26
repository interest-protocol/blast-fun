import { normalizeSuiAddress } from "@mysten/sui/utils";
import { payeeProblem } from "@blast/core/lib/sui/ids.ts";
import { parseVestingAmount } from "@blast/core/modules/vesting/model.ts";

/**
 * Recipients per transaction. Every recipient is one amount in the batch's single split
 * (Sui allows 512 arguments to a command; the batch's set-aside takes one more) and one
 * address-balance deposit (1,024 accumulator events per transaction).
 */
export const AIRDROP_BATCH_SIZE = 500;

/** One airdrop stays within what a browser can keep for recovery and a wallet can sign through. */
export const AIRDROP_MAX_RECIPIENTS = 10_000;

export type AirdropMode = "same" | "listed";

export type Recipient = Readonly<{ address: string; atoms: bigint }>;

/** One editable row: what the trader typed or pasted, kept as text until it reads. */
export type DraftRow = Readonly<{ id: number; address: string; amount: string }>;

/** `field`: which input of the row is wrong, for an issue. A caution is sent as it is. */
export type RowNote = Readonly<{ kind: "issue" | "caution" | "repeat"; text: string; field?: "address" | "amount" }>;

export type RecipientList = Readonly<{
  recipients: readonly Recipient[];
  /** Rows that cannot be sent as they are, by row id, in row order. */
  issues: readonly Readonly<{ id: number; reason: string }>[];
  /** What each row needs fixing, that it pays no wallet, or that it repeats an earlier one. */
  notes: ReadonlyMap<number, RowNote>;
  /** Rows whose wallet appeared earlier: sent once (same amount) or added together (amounts per wallet). */
  repeated: number;
  /** Rows that pay one of Sui's own addresses, where coins are lost. */
  notWallets: number;
  /** Rows whose system address still stands in its short form, by row id: nothing is sent before someone read it in full. */
  unwritten: readonly number[];
}>;

const SEPARATOR = /[\s,;]+/;
const HEADER = /^(address|wallet|recipient)\b/i;

/**
 * One of Sui's own addresses: at most four digits after its zeros, as 0x2, 0x403 and 0xdee9. Only these may be typed
 * short. A wallet copied from our short form without its dots (0x7a3f0b3d) has eight, and is missing characters.
 */
const SYSTEM_ADDRESS = /^0x(?=[0-9a-f]{1,64}$)0*[0-9a-f]{0,4}$/i;

/** A short system address (0x2) in full; any other text stays as typed. A list keeps the short form until the trader asks to read it. */
export function writtenOut(address: string): string {
  const text = address.trim();
  return SYSTEM_ADDRESS.test(text) ? normalizeSuiAddress(text) : address;
}

/** The wallet a row's text pays, however it is typed: spaces, capitals and left-out zeros are no other wallet. */
export const walletOf = (address: string): string => normalizeSuiAddress(address.trim());

/**
 * Turns pasted or uploaded text into rows: one wallet per line, optionally followed by an
 * amount (comma, semicolon, tab or space between). Blank lines, `#` comments and a header
 * row are dropped. `amounts` says every row brought its own amount.
 */
export function rowsFromText(text: string, firstId: number): Readonly<{ rows: DraftRow[]; amounts: boolean }> {
  const rows: DraftRow[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || (index === 0 && HEADER.test(line))) continue;
    const [address = "", ...rest] = line.split(SEPARATOR);
    rows.push({ id: firstId + rows.length, address, amount: rest.join(" ") });
  }
  return { rows, amounts: rows.length > 0 && rows.every((row) => row.amount !== "") };
}

/** The one amount every row carries ("1.50" and "1.5" agree), or null when rows differ or one has none. */
export function commonAmount(rows: readonly DraftRow[]): string | null {
  const plain = (text: string) => {
    const trimmed = text.trim().replace(/^0+(?=\d)/, "");
    return trimmed.includes(".") ? trimmed.replace(/\.?0+$/, "") : trimmed;
  };
  const first = rows[0] ? plain(rows[0].amount) : "";
  if (!first || rows.length < 2) return null;
  return rows.every((row) => plain(row.amount) === first) ? first : null;
}

/** The rows after a list is pasted into row `id`: the list takes that row's place and empty rows elsewhere go. */
export function pasteRows(rows: readonly DraftRow[], id: number, pasted: readonly DraftRow[]): DraftRow[] {
  const kept = rows.filter((row) => row.id === id || row.address.trim() || row.amount.trim());
  const index = kept.findIndex((row) => row.id === id);
  if (index < 0) return [...kept, ...pasted];
  return [...kept.slice(0, index), ...pasted, ...kept.slice(index + 1)];
}

/**
 * Text that should become rows: more than one line, or a 0x address followed by an amount.
 * "1,000" pasted into an amount stays the field's own text.
 */
export function isListPaste(text: string): boolean {
  const trimmed = text.trim();
  if (/\r?\n/.test(trimmed)) return true;
  const [first = "", ...rest] = trimmed.split(SEPARATOR);
  return rest.length > 0 && /^0x[0-9a-f]+$/i.test(first);
}

/** The rows with the amounts mode and the same-amount field they are read with. */
export type RowsDraft = Readonly<{ rows: readonly DraftRow[]; mode: AirdropMode; amount: string }>;

export const isFilled = (row: DraftRow) => row.address.trim() !== "" || row.amount.trim() !== "";

/**
 * A pasted list lands in row `id` (-1: pasted on the page, added at the end). When it replaces
 * everything, the list decides: one shared amount becomes "Same amount" with it filled in, any
 * amounts make it "Amount per wallet". Beside rows already there it never changes what those
 * rows send: rows bringing amounts turn on "Amount per wallet" and the earlier rows keep the
 * same amount they had, written into their own amount.
 */
export function applyPaste(draft: RowsDraft, id: number, pasted: readonly DraftRow[]): RowsDraft {
  const rows = pasteRows(draft.rows, id, pasted);
  const others = draft.rows.some((row) => row.id !== id && isFilled(row));
  const withAmounts = pasted.filter((row) => row.amount.trim() !== "").length;
  if (!others) return { ...readMode(draft, pasted, withAmounts), rows };
  if (withAmounts === 0 || draft.mode === "listed") return { ...draft, rows };
  const kept = new Set(pasted.map((row) => row.id));
  return {
    ...draft,
    mode: "listed",
    rows: rows.map((row) => (kept.has(row.id) || row.amount.trim() || !row.address.trim() ? row : { ...row, amount: draft.amount.trim() })),
  };
}

/** A file replaces every row; the list decides the amounts as a paste over an empty list does. */
export function applyLoad(draft: RowsDraft, loaded: readonly DraftRow[]): RowsDraft {
  return { ...readMode(draft, loaded, loaded.filter((row) => row.amount.trim() !== "").length), rows: loaded };
}

/** A whole list of addresses alone is a same-amount airdrop; addresses with amounts are amounts per wallet, unless they all match. */
function readMode(draft: RowsDraft, rows: readonly DraftRow[], withAmounts: number): Pick<RowsDraft, "mode" | "amount"> {
  if (withAmounts === 0) return { mode: "same", amount: draft.amount };
  const shared = withAmounts === rows.length ? commonAmount(rows) : null;
  return shared === null ? { mode: "listed", amount: draft.amount } : { mode: "same", amount: shared };
}

/** A row without a wallet, and without an amount that would still ask for one. */
const isUnused = (row: DraftRow, mode: AirdropMode) => !row.address.trim() && (mode === "same" || !row.amount.trim());

/**
 * Reads the rows. Empty rows are ignored. With the same amount, only addresses count; with
 * amounts per wallet, each row needs its own. A wallet that repeats is sent once (same
 * amount) or gets its amounts added together.
 */
export function parseRows(rows: readonly DraftRow[], mode: AirdropMode, decimals: number | null, sameAtoms: bigint | null): RecipientList {
  const totals = new Map<string, bigint>();
  const issues: { id: number; reason: string }[] = [];
  const notes = new Map<number, RowNote>();
  let repeated = 0;
  let notWallets = 0;
  const unwritten: number[] = [];
  for (const row of rows) {
    if (isUnused(row, mode)) continue;
    const read = readRow(row, mode, decimals, sameAtoms);
    if ("reason" in read) {
      issues.push({ id: row.id, reason: read.reason });
      notes.set(row.id, { kind: "issue", text: read.reason, field: read.field });
      continue;
    }
    if (writtenOut(row.address) !== row.address) unwritten.push(row.id);
    const before = totals.get(read.address);
    if (before !== undefined) {
      repeated += 1;
      notes.set(row.id, { kind: "repeat", text: mode === "same" ? "Repeat, sent once" : "Repeat, amounts added together" });
    } else if (SYSTEM_ADDRESS.test(read.address)) {
      notWallets += 1;
      notes.set(row.id, { kind: "caution", text: "Not a wallet. Coins sent here can’t come back." });
    }
    totals.set(read.address, mode === "listed" ? (before ?? 0n) + read.atoms : read.atoms);
  }
  const recipients = [...totals].map(([address, atoms]) => ({ address, atoms }));
  return { recipients, issues, notes, repeated, notWallets, unwritten };
}

/**
 * One row's wallet and amount (0 while the same amount is not entered yet), or why it cannot be read.
 * Before a coin is chosen (`decimals` null) an amount only has to be a positive number; its atoms wait for the coin.
 */
function readRow(row: DraftRow, mode: AirdropMode, decimals: number | null, sameAtoms: bigint | null): Recipient | Readonly<{ reason: string; field: "address" | "amount" }> {
  const address = row.address.trim();
  if (!address) return { reason: "Add the wallet address", field: "address" };
  if (address.toLowerCase().endsWith(".sui")) return { reason: "Use the 0x address, not a .sui name", field: "address" };
  const problem = payeeProblem(writtenOut(address));
  if (problem) return { reason: problem, field: "address" };
  const wallet = walletOf(address);
  if (mode === "same") return { address: wallet, atoms: sameAtoms ?? 0n };
  const amount = row.amount.trim();
  if (!amount) return { reason: "Add an amount", field: "amount" };
  if (SEPARATOR.test(amount)) return { reason: "One amount per wallet", field: "amount" };
  if (decimals === null) return /^\d+(\.\d+)?$/.test(amount) && Number(amount) > 0 ? { address: wallet, atoms: 0n } : { reason: "Amount must be a number above 0", field: "amount" };
  try {
    return { address: wallet, atoms: BigInt(parseVestingAmount(amount, decimals)) };
  } catch {
    return { reason: decimals ? `Amount must be above 0 with at most ${decimals} decimals` : "Amount must be a whole number above 0", field: "amount" };
  }
}

/** The recipients in send order, `size` to a transaction. */
export function batchesOf<T>(items: readonly T[], size = AIRDROP_BATCH_SIZE): T[][] {
  const batches: T[][] = [];
  for (let start = 0; start < items.length; start += size) batches.push(items.slice(start, start + size));
  return batches;
}

export function totalAtoms(recipients: readonly Recipient[]): bigint {
  return recipients.reduce((sum, recipient) => sum + recipient.atoms, 0n);
}

export type AirdropDraftIssue =
  | "coin"
  | "amount"
  | "recipients"
  | "too_many"
  | "list"
  | "unwritten"
  | "balance";

/** What the Send button waits for, in the order a trader fixes them. */
export function draftIssue(input: Readonly<{
  coinChosen: boolean;
  mode: AirdropMode;
  sameAtoms: bigint | null;
  list: RecipientList;
  balanceAtoms: bigint | null;
}>): AirdropDraftIssue | null {
  if (!input.coinChosen) return "coin";
  if (input.mode === "same" && (input.sameAtoms === null || input.sameAtoms <= 0n)) return "amount";
  if (input.list.issues.length > 0) return "list";
  if (input.list.unwritten.length > 0) return "unwritten";
  if (input.list.recipients.length === 0) return "recipients";
  if (input.list.recipients.length > AIRDROP_MAX_RECIPIENTS) return "too_many";
  if (input.balanceAtoms !== null && totalAtoms(input.list.recipients) > input.balanceAtoms) return "balance";
  return null;
}

/** The amount field's atoms, or null while it does not read as a positive amount. */
export function sameAmountAtoms(text: string, decimals: number): bigint | null {
  try {
    return BigInt(parseVestingAmount(text.trim(), decimals));
  } catch {
    return null;
  }
}

/** How the wallet rows are listed: as added, largest amount first, or only the rows to fix or to check. */
export type RowsView = "added" | "largest" | "fix" | "check";

/**
 * The rows a view lists, narrowed by a search. "To fix" and "To check" list the `picked` ones. "Largest first" follows
 * `order`, the ids sorted when it was chosen, so a row being edited never jumps under the cursor; rows added since go last.
 */
export function listedRows(rows: readonly DraftRow[], picked: ReadonlySet<number>, view: RowsView, query: string, order: readonly number[] | null): readonly DraftRow[] {
  const needle = query.trim().toLowerCase();
  let listed = needle ? rows.filter((row) => row.address.toLowerCase().includes(needle)) : rows;
  if (view === "fix" || view === "check") listed = listed.filter((row) => picked.has(row.id));
  if (view === "largest" && order) {
    const rank = new Map(order.map((id, at) => [id, at]));
    listed = [...listed].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
  }
  return listed;
}

/** Row ids, largest amount first; an amount that does not read sorts last. */
export function largestFirst(rows: readonly DraftRow[]): number[] {
  const size = (text: string) => (/^\d+(\.\d+)?$/.test(text.trim()) ? Number(text.trim()) : -Infinity);
  return [...rows].sort((a, b) => size(b.amount) - size(a.amount)).map((row) => row.id);
}
