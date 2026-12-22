import assert from "node:assert/strict";
import test from "node:test";
import { holderAddress } from "./holder-address.ts";
import { LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";
import { MapTools } from "./MapTools.tsx";
import { NO_FILTER } from "./map-view.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();

test("typing part of an address lists the wallet with what it holds, and picking it opens it", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const links = linksFixture([[0, 1]]);
  const wanted = links.holders[3]!;
  const opened: string[] = [];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => root.render(<MapTools links={links} units={LINKED_UNITS} names={new Map()} dev={null} rows={[]}
    filter={NO_FILTER} onFilter={() => {}} target={{ kind: "all" }} onFind={address => opened.push(address)} />));
  const input = host.querySelector<HTMLInputElement>('[aria-label="Find a wallet"]')!;
  const type = async (value: string) => act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await type(wanted.address);
  const [option, ...others] = host.querySelectorAll('[role="option"]');
  assert.equal(others.length, 0);
  assert.ok(option!.textContent!.includes(holderAddress(wanted.address)) && option!.textContent!.includes("%"), option!.textContent!);
  await act(async () => (option as HTMLElement).click());
  assert.deepEqual(opened, [wanted.address]);
  await type("nobody");
  assert.match(host.textContent!, /Not in the top/);
});
