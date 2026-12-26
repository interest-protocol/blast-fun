import assert from "node:assert/strict";
import test from "node:test";
import { evidenceFixture, LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";
import { NO_FILTER, type MapFilter, type MapTarget } from "./map-view.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MapTools } = await import("./MapTools.tsx");
const { MapShareCard } = await import("./MapShareCard.tsx");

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

/** The picture's drawing, as it is saved. */
async function picture(links = evidenceFixture(), filter: MapFilter = NO_FILTER, target: MapTarget = { kind: "all" }) {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<MapShareCard model={{ links, units: LINKED_UNITS, dev: null, target, filter, url: "https://blast.fun/c/frog" }} />));
  const drawn = {
    wallets: host.querySelectorAll("[data-wallet]").length,
    dimmed: host.querySelectorAll("[data-wallet][opacity]").length,
    payments: host.querySelectorAll("[data-payment]").length,
    ties: host.querySelectorAll("[data-tie]").length,
    chosen: host.querySelectorAll("[data-chosen]").length,
  };
  await act(async () => root.unmount());
  return drawn;
}

test("the picture shows what the filters show", async () => {
  const all = await picture();
  assert.equal(all.ties, 0, "other ties are off on a map with groups");
  assert.ok((await picture(undefined, { ...NO_FILTER, ties: true })).ties > 0);
  assert.equal((await picture(undefined, { ...NO_FILTER, services: false })).wallets, all.wallets - 2, "an exchange and a router");
  const gas = await picture(undefined, { ...NO_FILTER, proof: "gas" });
  assert.ok(gas.payments > 0 && gas.payments < all.payments);
  assert.ok(gas.dimmed > 0);
});

test("an open tie is drawn with its lines, and the rest dims", async () => {
  const links = evidenceFixture();
  const { via, members } = links.mediumGroups[0]!;
  const tie = await picture(links, NO_FILTER, { kind: "tie", key: ["same_funder", via, ...[...members].sort()].join(".") });
  assert.equal(tie.ties, 2);
  assert.equal(tie.dimmed, tie.wallets - members.length);
});

test("an open wallet is on its own picture, however little it holds", async () => {
  const links = linksFixture([[0, 1]], 40, 3);
  const { address } = links.holders.at(-1)!;
  const [whole, open] = [await picture(links), await picture(links, NO_FILTER, { kind: "wallet", address })];
  assert.equal(open.wallets, whole.wallets + 1);
  assert.deepEqual([open.chosen, open.wallets - open.dimmed], [1, 1]);
});

test("the picture of an open wallet shows what came in or went out of that wallet", async () => {
  const links = linksFixture([[0, 1]]);
  const paid = links.links[0]!;
  const at = (address: string, flow: "in" | "out") => picture(links, { ...NO_FILTER, flow }, { kind: "wallet", address });
  assert.equal((await at(paid.to, "in")).payments, 1);
  assert.equal((await at(paid.to, "out")).payments, 0, "it paid nobody");
  assert.equal((await at(paid.from, "out")).payments, 1);
});
