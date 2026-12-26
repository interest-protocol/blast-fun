import assert from "node:assert/strict";
import test from "node:test";
import { LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";
import { NO_FILTER } from "./map-view.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MapTools } = await import("./MapTools.tsx");

test("the map is shared from its own button, as a picture with a link to what is open, but not on a past day", async t => {
  const links = linksFixture([[0, 1]]);
  const host = document.body.appendChild(document.createElement("div"));
  host.dataset.blastUi = "";
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const render = (past: boolean) => act(async () => root.render(<MapTools links={links} units={LINKED_UNITS} names={new Map()} dev={null} rows={[]} past={past}
    filter={NO_FILTER} onFilter={() => {}} target={{ kind: "wallet", address: links.holders[0]!.address }} onFind={() => {}} />));
  const share = () => host.querySelector<HTMLButtonElement>('[aria-label="Share this map"]');
  await render(true);
  assert.equal(share(), null, "a link opens the map as it is now");
  await render(false);
  await act(async () => share()!.click());
  const sheet = document.querySelector('[role="dialog"]')!;
  assert.match(sheet.querySelector('svg[role="img"]')!.getAttribute("aria-label")!, /This wallet holds/);
  assert.ok(sheet.querySelector('[aria-label="Map link"]'), "a code that opens this map");
  assert.match(sheet.textContent!, /Download/);
});
