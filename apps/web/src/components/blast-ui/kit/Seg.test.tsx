import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { Seg, SegLinks, SegTabs } from "./Seg.tsx";

/**
 * Home's tab keys float below the tabs: at rest they take no room, and the tab still names its key
 * to assistive tech. Every other tab strip keeps its key inline.
 */
test("a tab key placed below floats (kt-b dn); the default stays inline; the tab still names its key", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");

  for (const placement of ["below", undefined] as const) {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(
      <SegTabs aria-label="Lists" hotkeyPlacement={placement} items={[{ value: "a", label: "A", hotkey: "Q" }]} onValueChange={() => {}} value="a" />,
    ));
    const chip = host.querySelector(".k-key")!;
    assert.equal(chip.getAttribute("aria-hidden"), "true", "the chip is drawn, not read");
    assert.equal(chip.classList.contains("kt-b"), placement === "below", `${placement ?? "inline"}: floats only below`);
    assert.equal(chip.classList.contains("dn"), placement === "below", `${placement ?? "inline"}: opens downward only below`);
    assert.equal(host.querySelector('[role="tab"]')!.getAttribute("aria-keyshortcuts"), "Q");
    await act(async () => root.unmount());
    host.remove();
  }
});

test("links draw the same switch: the thumb sits under the current one, which the address names", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const html = renderToStaticMarkup(<SegLinks aria-label="Archive" items={[
    { href: "/competitions", label: "Current", current: false },
    { href: "/competitions?period=past", label: "Past", current: true },
  ]} />);
  assert.match(html, /<nav aria-label="Archive" class="k-seg[^"]*" data-i="1" data-n="2">/);
  assert.match(html, /<a href="\/competitions">Current<\/a><a aria-current="page" href="\/competitions\?period=past">Past<\/a>/);
  assert.match(html, /k-thumb/);
  const none = renderToStaticMarkup(<SegLinks aria-label="Archive" items={[{ href: "/competitions", label: "Current", current: false }]} />);
  assert.doesNotMatch(none, /k-thumb|aria-current/, "with no current link none is marked");
});

test("a choice that is off cannot be picked, and the others still can", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const picked: string[] = [];
  await act(async () => root.render(<Seg aria-label="Pool venue" value="bluefin" onValueChange={(venue) => picked.push(venue)}
    items={[{ value: "cetus", label: "Cetus", disabled: true }, { value: "bluefin", label: "Bluefin" }, { value: "other", label: "Other" }]} />));
  const [cetus, , other] = host.querySelectorAll<HTMLElement>('[role="radio"]');
  await act(async () => { cetus!.click(); other!.click(); });
  assert.deepEqual(picked, ["other"]);
  await act(async () => root.unmount());
  host.remove();
});

test("the keyboard reaches a switch whose picked choice is off, also when it goes off later", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = (value: string, off: string | null) => act(async () => root.render(<Seg aria-label="Creator" value={value} onValueChange={() => {}}
    items={["x", "wallet"].map((item) => ({ value: item, label: item, disabled: item === off }))} />));
  const stop = () => [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((radio) => radio.tabIndex === 0 && !radio.disabled).map((radio) => radio.textContent);
  await draw("x", "x");
  assert.deepEqual(stop(), ["wallet"], "a saved choice that is off");
  await draw("x", null);
  assert.deepEqual(stop(), ["x"], "it is back");
  await draw("x", "x");
  assert.deepEqual(stop(), ["wallet"], "it goes off while the switch is open");
  await draw("wallet", "x");
  assert.deepEqual(stop(), ["wallet"], "the picked choice");
  await act(async () => root.unmount());
  host.remove();
});
