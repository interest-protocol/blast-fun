import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ListEnd } = await import("./ListEnd");

test("the foot of a list: the ring while more is coming, a button only when the ask failed", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });

  await act(async () => root.render(<ListEnd label="Loading more coins" more={false} onMore={() => {}} shown={10} />));
  assert.equal(container.innerHTML, "", "a list with nothing under it draws no foot at all");

  await act(async () => root.render(<ListEnd label="Loading more coins" more onMore={() => {}} shown={10} />));
  assert.equal(container.querySelectorAll("button").length, 0, "a list that can grow by itself asks nobody to press anything");
  assert.ok(container.querySelector(".k-spinrow"), "it shows the ring at its end instead");
  assert.match(container.textContent ?? "", /Loading more coins/, "and says so where only a reader of screens can hear it");

  let asked = 0;
  const retry = () => { asked++; };
  const grow = () => assert.fail("retry should not grow the page");
  const renderRetry = (pending = false, waiting = false) => root.render(<ListEnd label="Loading more coins" more onMore={grow} pending={pending} retry={retry} shown={10} waiting={waiting} />);
  await act(async () => renderRetry());
  const button = container.querySelector("button");
  assert.equal(button?.textContent?.trim(), "Try again", "a read that failed hands the reader the button back");
  assert.equal(button!.querySelector("svg:not(.k-spin)"), null, "retry does not expand the list");
  button!.focus();
  await act(async () => { button!.click(); });
  assert.equal(asked, 1, "which asks for the rows again");
  await act(async () => renderRetry(true, true));
  assert.equal(document.activeElement, button, "cooldown keeps Retry focusable");
  assert.equal(button!.getAttribute("aria-label"), "Try again (waiting)");
  assert.equal(button!.getAttribute("aria-disabled"), "true");
  assert.equal(button!.hasAttribute("aria-busy"), false, "waiting for the deadline is not a request");
  await act(async () => { button!.click(); });
  assert.equal(asked, 1, "the cooldown also guards manual activations");
  await act(async () => renderRetry(true));
  assert.equal(document.activeElement, button, "do not replace the retry while the read is pending");
  assert.equal(button!.getAttribute("aria-busy"), "true", "announce the retry without waiting for the visual ring");
  assert.equal(button!.getAttribute("aria-disabled"), "true");
  assert.match(button!.className, /delayedSpinner/, "apply the visual delay to the same focused action");
  await act(async () => { button!.click(); });
  assert.equal(asked, 1, "a repeat activation while pending does not retry again");
  await act(async () => renderRetry());
  assert.equal(document.activeElement, button, "a failed retry stays focused and can be tried again");
  await act(async () => { button!.click(); });
  assert.equal(asked, 2);
});

test("the Home retry ring is invisible for 300 ms, including in the legacy shell", () => {
  const tokens = readFileSync(new URL("../../blast-ui/blast-ui.css", import.meta.url), "utf8");
  const shell = readFileSync(new URL("../../blast-ui/AppShell.module.css", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../../blast-ui/blocks/home/HomeRetry.module.css", import.meta.url), "utf8");
  assert.match(tokens, /--t4:\s*\.3s;\s*--loading-delay:\s*var\(--t4\)/);
  assert.doesNotMatch(shell, /--loading-delay\s*:/, "the shell can time its own transitions without shortening the feedback delay");
  assert.equal((styles.match(/showRetrySpinner var\(--loading-delay\) step-end/g) ?? []).length, 2, "both motion preferences use the same delay");
  assert.match(styles, /@keyframes showRetrySpinner\s*\{\s*from\s*\{\s*opacity:\s*0;/);
});
