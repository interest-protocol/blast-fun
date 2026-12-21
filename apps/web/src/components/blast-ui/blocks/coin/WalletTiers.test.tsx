import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";
import { LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";
import { LinkedHolders } from "./LinkedHolders.tsx";
import { groupPreview } from "./wallet-layers.ts";
import { walletRoles } from "./wallet-roles.ts";
import { WalletTiers } from "./WalletTiers.tsx";

installTestDom();

function groupFixture(mode: string) {
  const links = linksFixture([mode === "mixed" ? [0, 1, 2] : [0, 1]], 3);
  if (mode === "one-way") return links;
  const first = links.links[0]!;
  const back = { ...first, from: first.to, to: first.from, first: first.last };
  const onward = { ...first, to: links.holders[2]!.address };
  return { ...links, links: mode === "mixed" ? [first, back, onward] : [first, back] };
}

test("opening a group keeps its name and matches roles in the diagram and balances", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const client = createTestQueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  for (const mode of ["one-way", "two-way", "mixed"]) {
    const data = groupFixture(mode);
    await act(async () => root.render(withQueryClient(client, <LinkedHolders key={mode} links={data} units={LINKED_UNITS} />)));
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label^="Group 1,"]')!.click());
    const diagram = host.querySelector('[aria-label="Wallet connections by layer"]')!;
    const list = host.querySelector('[aria-label="Wallet balances"]')!;
    assert.match(host.textContent!, /Group 1/);
    assert.equal(host.textContent!.includes("Strong only"), mode === "mixed");
    const reciprocal = mode !== "one-way";
    assert.equal(Boolean(diagram.querySelector("path[marker-start]")), reciprocal);
    for (const region of [diagram, list]) {
      assert.equal(region.querySelectorAll(".both").length >= 2, reciprocal, mode);
      assert.equal(region.textContent!.includes("Both ways"), reciprocal);
      if (!reciprocal) assert.match(region.textContent!, /Sender.*Recipient/);
      if (mode === "mixed") assert.match(region.textContent!, /Recipient/);
    }
  }
});

test("a payment between the outer wallets stays visible above the middle bubble", () => {
  const links = linksFixture([[0, 1, 2]]);
  const [sender, recipient, other] = links.clusters[0]!.members;
  const trail = groupPreview(links, [sender!, other!, recipient!]);
  const view = { ...trail, loading: false, checking: false, failed: false, partial: false, retry: null };
  const doc = new JSDOM(renderToStaticMarkup(<WalletTiers view={view} roles={walletRoles(trail, null)}
    links={links} select={() => {}} amount={() => "42 X69"} />)).window.document;
  assert.equal(doc.querySelectorAll("circle").length, 3);
  assert.equal(doc.querySelectorAll("path[marker-end]").length, 1);
  assert.match(doc.body.textContent!, /42 X69/);
});
