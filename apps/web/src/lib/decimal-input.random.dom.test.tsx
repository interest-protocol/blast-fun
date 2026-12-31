import assert from "node:assert/strict";
import test from "node:test";

import { dice, randomEdit, shownAtoms } from "../../test/fixtures/social/random-edits.ts";
import { installTestDom } from "../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { decimalFieldProps } = await import("./decimal-input.ts");
const { groupedText, parseAtoms, typedProblem } = await import("#web/components/social/trade/trade-ticket.ts");

const DECIMALS = 6;

/** Astra, 2026-12-31: the field showed one amount and the trade paid another. Every edit a browser makes must leave the number that was meant, or none. */
for (const seed of [1, 2, 3, 4]) test(`whatever is typed, pasted, deleted or picked, what is paid is what is shown: seed ${seed}`, async (t) => {
  const roll = dice(seed);
  function Field() {
    const [text, setText] = useState("");
    return <input inputMode="decimal" value={text} {...decimalFieldProps((next) => setText(groupedText(next)))} />;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Field />));
  const input = container.querySelector("input")!;
  input.focus();
  let [good, refused] = [0, 0];
  for (let step = 0; step < 1_500; step += 1) {
    const { did, text, behind } = await act(async () => randomEdit(input, roll));
    const says = `${did}: "${input.value}"`;
    const paid = parseAtoms(input.value, DECIMALS);
    assert.equal(paid, shownAtoms(input.value, DECIMALS), says);
    // Text that is no amount always has its reason on the button, but for an empty field and a lone point.
    assert.equal(typedProblem(input.value, DECIMALS) === null, paid !== null || !/[^.,]/.test(input.value) || input.value === "0.", says);
    if (text === null) { refused += 1; assert.equal(paid, null, says); continue; }
    good += 1;
    assert.equal(input.value.replaceAll(",", ""), text, says);
    assert.equal(input.value.slice(input.selectionStart!).replaceAll(",", "").length, Math.min(behind, text.length), `the caret, after ${says}`);
    assert.equal(input.selectionStart, input.selectionEnd);
  }
  assert.ok(good > 1_000 && refused > 40, `${good} read, ${refused} refused`);
});
