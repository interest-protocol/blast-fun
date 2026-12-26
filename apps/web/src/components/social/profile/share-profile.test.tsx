import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { window } = installTestDom();
const { shareProfile } = await import("./share-profile.tsx");

/** Each Share press ends in one of four outcomes; only "copied" earns the in-place "Link copied". */
test("Share: the sheet, a closed sheet, a refused sheet and a desktop press each report what happened", async () => {
  const copied: string[] = [];
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); } } });
  let sheet: () => Promise<void> = async () => {};
  Object.defineProperty(window.navigator, "share", { configurable: true, value: () => sheet() });
  try {
    assert.equal(await shareProfile("kai", "Kai"), "shared");
    sheet = async () => { throw new DOMException("closed", "AbortError"); };
    assert.equal(await shareProfile("kai"), "dismissed", "closing the sheet copies nothing");
    sheet = async () => { throw new DOMException("refused", "NotAllowedError"); };
    assert.equal(await shareProfile("kai"), "copied", "a refused sheet falls through to the clipboard");
    sheet = async () => assert.fail("a desktop press never opens the sheet");
    assert.equal(await shareProfile("kai", "Kai", false), "copied");
    assert.deepEqual(copied, [new URL("/@kai", window.location.origin).toString(), new URL("/@kai", window.location.origin).toString()]);
  } finally {
    Reflect.deleteProperty(window.navigator, "share");
  }
});
