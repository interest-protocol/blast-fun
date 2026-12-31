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
  let [good, refused, emptied] = [0, 0, 0];
  for (let step = 0; step < 1_500; step += 1) {
    const { did, text, behind, cleared } = await act(async () => randomEdit(input, roll));
    const says = `${did}: "${input.value}"`;
    const paid = parseAtoms(input.value, DECIMALS);
    assert.equal(paid, shownAtoms(input.value, DECIMALS), says);
    // Text that is no amount always has its reason on the button, but for an empty field.
    assert.equal(typedProblem(input.value, DECIMALS) === null, paid !== null || input.value.trim() === "", says);
    // Any comma left in the field is its own grouping, so no later edit can turn one into thousands.
    assert.match(input.value, /^[^,]*$|^[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/, says);
    if (cleared) { emptied += 1; assert.equal(input.value, "", says); continue; }
    if (text === null) { refused += 1; assert.equal(paid, null, says); continue; }
    good += 1;
    // A space in front of the number is nothing, and neither is a zero typed right behind that space.
    assert.equal(input.value.replaceAll(",", "").trimStart().replace(/^0+(?=\d)/, ""), text, says);
    const front = input.value.length - input.value.trimStart().length;
    assert.equal(input.value.slice(Math.max(input.selectionStart!, front)).replaceAll(",", "").length, Math.min(behind!, text.length), `the caret, after ${says}`);
    assert.equal(input.selectionStart, input.selectionEnd);
  }
  assert.ok(good > 700 && refused > 40 && emptied > 40, `${good} read, ${refused} refused, ${emptied} emptied`);
});
