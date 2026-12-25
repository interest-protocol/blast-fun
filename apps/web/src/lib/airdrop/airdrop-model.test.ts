import assert from "node:assert/strict";
import test from "node:test";

import { AIRDROP_MAX_RECIPIENTS, batchesOf, draftIssue, applyLoad, applyPaste, commonAmount, isListPaste, largestFirst, listedRows, parseRows, pasteRows, rowsFromText, sameAmountAtoms, totalAtoms, writtenOut, type DraftRow } from "./airdrop-model.ts";

const A = `0x${"a".repeat(64)}`;
const B = `0x${"B".repeat(64)}`;
const b = `0x${"b".repeat(64)}`;
const rows = (...pairs: [string, string?][]): DraftRow[] => pairs.map(([address, amount = ""], id) => ({ id, address, amount }));

test("a pasted or uploaded list becomes rows: header, blank lines and comments dropped", () => {
  const read = rowsFromText(`address,amount\n${A}, 1.5\n\n# team\n${b}\t2\r\n`, 10);
  assert.deepEqual(read.rows, [{ id: 10, address: A, amount: "1.5" }, { id: 11, address: b, amount: "2" }]);
  assert.equal(read.amounts, true, "every row brought an amount");
  assert.equal(rowsFromText(`${A}\n${b} 3`, 0).amounts, false);
  assert.deepEqual(rowsFromText("\n# only a comment\n", 0).rows, []);
});

test("a list where every wallet gets the same amount is read as one amount", () => {
  assert.equal(commonAmount(rows([A, "1.50"], [b, "1.5"], [B, "01.5"])), "1.5");
  assert.equal(commonAmount(rows([A, "100"], [b, "100.000"])), "100");
  assert.equal(commonAmount(rows([A, "1"], [b, "2"])), null);
  assert.equal(commonAmount(rows([A, "1"], [b, ""])), null);
  assert.equal(commonAmount(rows([A, "1"])), null, "one row says nothing about the rest");
});

test("only a list or an address with an amount splits on paste; one address goes into the field", () => {
  assert.equal(isListPaste(A), false);
  assert.equal(isListPaste(`  ${A}  `), false);
  assert.equal(isListPaste(`${A}\n${b}`), true);
  assert.equal(isListPaste(`${A},5`), true);
  assert.equal(isListPaste("1,000"), false, "a grouped amount stays in its field");
  assert.equal(isListPaste("1 000"), false);
});

test("a paste over an empty list decides the amounts; beside existing rows it never changes what they send", () => {
  const empty = { rows: rows([""]), mode: "same" as const, amount: "" };
  const shared = rowsFromText(`${A},5\n${b},5`, 10).rows;
  assert.deepEqual(applyPaste(empty, 0, shared).mode, "same");
  assert.equal(applyPaste(empty, 0, shared).amount, "5");
  const mixed = rowsFromText(`${A},5\n${b}`, 10).rows;
  assert.equal(applyPaste(empty, 0, mixed).mode, "listed", "a row without an amount is flagged, not ignored");

  const listed = { rows: rows([A, "100"], [b, "200"], [""]), mode: "listed" as const, amount: "" };
  const after = applyPaste(listed, 2, rowsFromText(`${B},5\n0x${"c".repeat(64)},5`, 10).rows);
  assert.equal(after.mode, "listed", "two pasted rows sharing 5 do not turn A and B into 5");
  assert.deepEqual(after.rows.slice(0, 2).map((row) => row.amount), ["100", "200"]);

  const same = { rows: rows([A], [b], [""]), mode: "same" as const, amount: "10" };
  const joined = applyPaste(same, 2, rowsFromText(`${B},5`, 10).rows);
  assert.equal(joined.mode, "listed");
  assert.equal(joined.amount, "10");
  assert.deepEqual(joined.rows.map((row) => row.amount), ["10", "10", "5"], "earlier rows keep the 10 they had");
  assert.equal(applyPaste(same, 2, rowsFromText(`${B}\n${A}`, 10).rows).mode, "same", "addresses alone keep the mode");
});

test("a file replaces the rows and its amounts decide the mode", () => {
  const listed = { rows: rows([A, "100"]), mode: "listed" as const, amount: "" };
  const loaded = applyLoad(listed, rowsFromText(`${A},7\n${b},7`, 5).rows);
  assert.deepEqual([loaded.mode, loaded.amount, loaded.rows.length], ["same", "7", 2]);
  assert.equal(applyLoad(listed, rowsFromText(`address\n${A}\n${b}`, 5).rows).mode, "same", "a file of addresses alone is a same-amount airdrop");
  assert.equal(applyLoad(listed, rowsFromText(`${A},7\n${b},9`, 5).rows).mode, "listed");
  const blank = { rows: rows([""]), mode: "listed" as const, amount: "" };
  assert.equal(applyPaste(blank, 0, rowsFromText(`${A}\n${b}`, 5).rows).mode, "same", "so is a list of addresses pasted into an empty list");
});

test("before a coin is chosen an amount only has to be a positive number", () => {
  const list = parseRows(rows([A, "75.5"], [b, "0"], [B.toLowerCase().replace("0xb", "0xc"), "abc"]), "listed", null, null);
  assert.deepEqual(list.issues.map((issue) => issue.reason), ["Amount must be a number above 0", "Amount must be a number above 0"]);
  assert.equal(list.recipients.length, 1);
});

test("a list pasted into a row takes its place; other empty rows go, filled ones stay in order", () => {
  const before = rows([A], [""], [""], [b]);
  const pasted: DraftRow[] = [{ id: 7, address: "x", amount: "" }, { id: 8, address: "y", amount: "" }];
  assert.deepEqual(pasteRows(before, 2, pasted).map((row) => row.id), [0, 7, 8, 3]);
  assert.deepEqual(pasteRows(before, 99, pasted).map((row) => row.id), [0, 3, 7, 8], "a row gone meanwhile: the list goes at the end");
});

test("the same amount: addresses only, repeats sent once and noted on the repeat row", () => {
  const list = parseRows(rows([A, "99"], [""], [B], [b]), "same", 6, 5_000_000n);
  assert.deepEqual(list.recipients, [{ address: A, atoms: 5_000_000n }, { address: b, atoms: 5_000_000n }]);
  assert.equal(list.repeated, 1);
  assert.deepEqual(list.issues, []);
  assert.deepEqual(list.notes.get(3), { kind: "repeat", text: "Repeat, sent once" });
  assert.equal(list.notes.has(1), false, "an empty row is ignored");
});

test("amounts per wallet: repeats added together; each bad row says what to fix", () => {
  const list = parseRows(rows([A, "1.5"], [b, "2"], [A, "0.25"], [A.slice(0, -2), "1"], [b], [b, "1 2"], [b, "1.1234567"], ["kai.sui", "1"], ["", "4"], ["", ""]), "listed", 6, null);
  assert.deepEqual(list.recipients, [{ address: A, atoms: 1_750_000n }, { address: b, atoms: 2_000_000n }]);
  assert.equal(list.repeated, 1);
  assert.deepEqual(list.issues, [
    { id: 3, reason: "2 characters missing" },
    { id: 4, reason: "Add an amount" },
    { id: 5, reason: "One amount per wallet" },
    { id: 6, reason: "Amount must be above 0 with at most 6 decimals" },
    { id: 7, reason: "Use the 0x address, not a .sui name" },
    { id: 8, reason: "Add the wallet address" },
  ]);
  assert.equal(list.notes.get(2)?.text, "Repeat, amounts added together");
});

test("a system address is sent in full and called what it is; Send waits while one stands short, typed or pasted, and 0x0 is refused", () => {
  const framework = `0x${"2".padStart(64, "0")}`;
  assert.deepEqual(["0x2", "0X2", B, A.slice(0, -2)].map(writtenOut), [framework, framework, B, A.slice(0, -2)], "only a system address is ever written out");
  const pasted = rowsFromText(`${B}\n0x7a3f\n0x0\n0x2\n0x7a3f0b3d\n0x${"0".repeat(64)}`, 0).rows;
  assert.equal(pasted[1]!.address, "0x7a3f", "as it was pasted");
  const { unwritten, issues } = parseRows(pasted, "same", 6, 5n);
  assert.deepEqual([unwritten, issues], [[1, 3], [{ id: 2, reason: "Not a wallet" }, { id: 4, reason: "56 characters missing" }, { id: 5, reason: "Not a wallet" }]]);
  const read = (...typed: string[]) => parseRows(rows(...typed.map((address): [string] => [address])), "same", 6, 5n);
  const list = read(framework, A, "0x2");
  assert.deepEqual(list.recipients.map((to) => to.address), [framework, A]);
  assert.deepEqual([list.notes.get(0), list.notes.get(2)?.kind, list.notWallets], [{ kind: "caution", text: "Not a wallet. Coins sent here can’t come back." }, "repeat", 1]);
  const issue = (typed: string) => draftIssue({ coinChosen: true, mode: "same", sameAtoms: 5n, list: read(typed), balanceAtoms: null });
  assert.deepEqual([issue("0x2"), issue(framework), issue(B)], ["unwritten", null, null]);
});

test("batches keep send order and the last one carries the remainder", () => {
  assert.deepEqual(batchesOf([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.equal(batchesOf(Array.from({ length: 1_001 }, (_, i) => i)).length, 3);
});

test("Send waits for a coin, an amount, a clean list, a size limit and enough balance, in that order", () => {
  const empty = parseRows(rows([""]), "same", 6, 1n);
  const one = parseRows(rows([A]), "same", 6, 10n);
  const issue = (patch: Partial<Parameters<typeof draftIssue>[0]>) => draftIssue({ coinChosen: true, mode: "same", sameAtoms: 10n, list: one, balanceAtoms: 100n, ...patch });
  assert.equal(issue({ coinChosen: false }), "coin");
  assert.equal(issue({ sameAtoms: null }), "amount");
  assert.equal(issue({ list: parseRows(rows(["nope"]), "same", 6, 10n) }), "list");
  assert.equal(issue({ list: empty }), "recipients");
  assert.equal(issue({ list: { ...one, recipients: Array.from({ length: AIRDROP_MAX_RECIPIENTS + 1 }, () => one.recipients[0]!) } }), "too_many");
  assert.equal(issue({ balanceAtoms: 9n }), "balance");
  assert.equal(issue({ balanceAtoms: null }), null, "an unread balance does not block; the build checks it");
  assert.equal(issue({}), null);
  assert.equal(totalAtoms(one.recipients), 10n);
});

test("the amount field reads a positive amount within the coin's decimals", () => {
  assert.equal(sameAmountAtoms("1.5", 9), 1_500_000_000n);
  assert.equal(sameAmountAtoms(" 2 ", 0), 2n);
  assert.equal(sameAmountAtoms("0", 9), null);
  assert.equal(sameAmountAtoms("1.5", 0), null);
  assert.equal(sameAmountAtoms("1,000", 9), null);
});

test("rows list as added, largest first in the order frozen when chosen, or only those to fix; search narrows each", () => {
  const list = rows([A, "5"], [b, "50"], ["kai.sui", "1"], [B, "x"]);
  const order = largestFirst(list);
  assert.deepEqual(order, [1, 0, 2, 3]);
  const edited = list.map((row) => (row.id === 0 ? { ...row, amount: "500" } : row));
  assert.deepEqual(listedRows(edited, new Set(), "largest", "", order).map((row) => row.id), [1, 0, 2, 3], "editing a row does not move it");
  assert.deepEqual(listedRows([...list, { id: 9, address: "", amount: "999" }], new Set(), "largest", "", order).at(-1)?.id, 9, "a row added since goes last");
  assert.deepEqual(listedRows(list, new Set([2]), "fix", "", null).map((row) => row.id), [2]);
  assert.deepEqual(listedRows(list, new Set(), "added", "KAI", null).map((row) => row.id), [2]);
});
