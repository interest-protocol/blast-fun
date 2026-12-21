import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { linksFixture } from "./linked-holders.example-data.ts";
import { groupPreview } from "./wallet-layers.ts";
import { walletRoles } from "./wallet-roles.ts";
import { WalletTiers } from "./WalletTiers.tsx";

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
