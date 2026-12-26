import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import type { CoinDistributions } from "@blast/core/modules/launchpad-contract/distributions.ts";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { installTestDom, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import { evidenceFixture, LINKED_UNITS, linksFixture } from "./linked-holders.example-data.ts";
import { share } from "./distribution-model.ts";
import { SERIES } from "./map-series.ts";
import { LinkedHolders } from "./LinkedHolders.tsx";
import { mediumKey } from "./linked-holders.ts";
import { NO_FILTER, type MapFilter, type MapView } from "./map-view.ts";
import { ownTrail, trailBalances } from "./wallet-layers.ts";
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
    // The rings keep the colour the group has on the map.
    assert.equal(diagram.querySelectorAll(`g.series[data-series="${SERIES[0]}"]`).length, mode === "mixed" ? 3 : 2, mode);
    // Every wallet inside the group can be pulled, and still has its own button for the keyboard.
    const wallets = diagram.querySelectorAll("circle[data-wallet]").length;
    assert.equal(wallets, mode === "mixed" ? 3 : 2);
    assert.equal(diagram.querySelectorAll("button").length, wallets);
    assert.match(host.textContent!, /Group 1/);
    // Both totals count the same wallets here, and read as the group's row did, however its wallets paid.
    const held = share(data.clusters[0]!.balance, data.liveSupply);
    assert.deepEqual([...host.querySelectorAll(".trailShare b")].map(figure => figure.textContent), [held, held], mode);
    const reciprocal = mode !== "one-way";
    assert.equal(Boolean(diagram.querySelector("path[marker-start]")), reciprocal);
    for (const region of [diagram, list]) {
      const drawn = [...region.querySelectorAll(".both")].filter(element => !element.closest("defs"));
      assert.equal(drawn.length >= 2, reciprocal, mode);
      assert.equal(region.textContent!.includes("Both ways"), reciprocal);
      if (!reciprocal) assert.match(region.textContent!, /Sender.*Recipient/);
      if (mode === "mixed") assert.match(region.textContent!, /Recipient/);
    }
  }
});

test("a busy wallet's tie says the wallet is busy, not that it paid many holders", async t => {
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const client = createTestQueryClient();
  t.after(() => client.clear());
  const links = evidenceFixture();
  const read = (relation: string) => {
    const initial = { target: { kind: "tie", key: mediumKey(links.mediumGroups.find(group => group.relation === relation)!) } as const, filter: NO_FILTER };
    return new JSDOM(renderToStaticMarkup(withQueryClient(client, <LinkedHolders links={links} units={LINKED_UNITS} initial={initial} />))).window.document.querySelector(".relation")!.textContent!;
  };
  assert.match(read("busy_holder"), /is tied to many wallets, so a payment from it does not mark one owner\. Not counted as one owner\.$/);
  assert.match(read("same_funder"), /^First funded by .+ within 3 days\. Not counted as one owner\.$/);
});

test("a payment between the outer wallets stays visible above the middle bubble", () => {
  const links = linksFixture([[0, 1, 2]]);
  const [sender, recipient, other] = links.clusters[0]!.members;
  const trail = ownTrail(links, { ...links.clusters[0]!, members: [sender!, other!, recipient!] });
  const view = { ...trail, ...trailBalances(links, trail.members, new Map()), loading: false, checking: false, failed: false, partial: false, retry: null };
  const doc = new JSDOM(renderToStaticMarkup(<WalletTiers view={view} roles={walletRoles(trail, null)}
    select={() => {}} amount={() => "42 X69"} size={() => "1%"} />)).window.document;
  assert.equal(doc.querySelectorAll("circle[data-wallet]").length, 3);
  assert.equal(doc.querySelectorAll("path[marker-end]").length, 1);
  assert.match(doc.body.textContent!, /42 X69/);
});

test("a group's ring empties by what it sold, the same on the map, in the list and beside the wallets", () => {
  const data = linksFixture([[0, 1], [2, 3]], 8);
  const [sold, whole] = data.clusters;
  const links = { ...data, clusters: [{ ...sold!, soldBps: 2_500n }, { ...whole!, soldBps: 0n }] };
  const doc = new JSDOM(renderToStaticMarkup(<LinkedHolders links={links} units={LINKED_UNITS} />)).window.document;
  // What a trader sees lit: the dash and the round ends past it. Null is a ring drawn whole.
  const lit = (region: Element) => {
    const arc = region.querySelector("circle[pathLength]")!;
    const dash = arc.getAttribute("stroke-dasharray");
    const ends = Number(arc.getAttribute("stroke-width")) / (2 * Math.PI * Number(arc.getAttribute("r"))) * 100;
    return dash === null ? null : Math.round(Number(dash.split(" ")[0]) + ends);
  };
  const map = doc.querySelector('svg[role="img"]')!;
  const wallets = [...map.querySelectorAll("g:has(> circle[data-wallet])")];
  const grouped = wallets.filter(wallet => wallet.querySelector("circle[pathLength]"));
  assert.equal(grouped.length, 4, "a wallet in no group has no ring");
  assert.deepEqual(grouped.map(lit).sort(), [75, 75, null, null], "a quarter is dark on the group that sold");
  // The list says it in figures.
  assert.deepEqual([...doc.querySelectorAll('[aria-label="Connected wallets"] > li')].map(row => row.querySelector(".figure:last-child")!.textContent), ["25%", "0%"]);
});

test("unknown sales draw a plain outline and no Sold column, so nothing looks like a holder who never sold", () => {
  const data = linksFixture([[0, 1], [2, 3]], 8);
  const [first, second] = data.clusters;
  const draw = (soldBps: (bigint | null)[]) => new JSDOM(renderToStaticMarkup(<LinkedHolders units={LINKED_UNITS}
    links={{ ...data, clusters: [{ ...first!, soldBps: soldBps[0]! }, { ...second!, soldBps: soldBps[1]! }] }} />)).window.document;
  const none = draw([null, null]);
  assert.equal(none.querySelectorAll('svg[role="img"] circle[pathLength]').length, 0);
  assert.equal(none.querySelectorAll('svg[role="img"] .outline').length, 4);
  assert.doesNotMatch(none.body.textContent!, /Sold|unsold/);
  const one = draw([null, 0n]);
  assert.equal(one.querySelectorAll('svg[role="img"] circle[pathLength]').length, 2, "0% sold is a full ring, unknown is not");
  assert.deepEqual([...one.querySelectorAll('[aria-label="Connected wallets"] .figure:last-child')].map(figure => figure.textContent), ["\u2014", "0%"]);
});

test("wallets in an opened group keep their relative size, and the smallest still takes a finger", () => {
  const links = linksFixture([[0, 1, 2]]);
  const [whale, half, dust] = links.clusters[0]!.members;
  const trail = ownTrail(links, links.clusters[0]!);
  const held = trailBalances({ ...links, holders: [] }, trail.members, new Map([[whale!, 4_000_000n], [half!, 2_000_000n], [dust!, 1n]]));
  const view = { ...trail, ...held, loading: false, checking: false, failed: false, partial: false, retry: null };
  const doc = new JSDOM(renderToStaticMarkup(<WalletTiers view={view} roles={walletRoles(trail, null)} select={() => {}} amount={() => ""} size={() => "1%"} />)).window.document;
  const radii = [...doc.querySelectorAll("circle[data-wallet]")].map(circle => Number(circle.getAttribute("r"))).sort((a, b) => b - a);
  assert.deepEqual(radii.map(Math.round), [46, 33, 28]);
});

test("ties that join no group are drawn only where there is no group, or when asked for", () => {
  const drawn = (links: CoinLinks, ties?: boolean) => {
    const initial = ties === undefined ? undefined : { target: { kind: "all" as const }, filter: { ...NO_FILTER, ties } };
    return new JSDOM(renderToStaticMarkup(<LinkedHolders links={links} units={LINKED_UNITS} initial={initial} />)).window.document.querySelectorAll(":not([data-off]) > line[data-tie]").length;
  };
  assert.equal(drawn(evidenceFixture()), 0);
  assert.ok(drawn(evidenceFixture(), true) > 0);
  assert.ok(drawn(evidenceFixture({ groups: [] })) > 0);
});

test("a tie to a wallet too small to draw still shows both ends", () => {
  const data = evidenceFixture({ groups: [] });
  const drawn = (links: CoinLinks) => new JSDOM(renderToStaticMarkup(<LinkedHolders links={links} units={LINKED_UNITS} />)).window.document.querySelectorAll(":not([data-off]) > line[data-tie]").length;
  const speck = data.mediumGroups.find(group => group.relation === "one_way_transfer")!.members[1];
  const holders = data.holders.map(holder => holder.address === speck ? { ...holder, balance: 1n, shareBps: 0n } : holder);
  assert.equal(drawn({ ...data, holders }), drawn(data));
});

test("the map's age is its data's, however recently the page read it", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  const root = createRoot(host);
  t.after(() => act(async () => root.unmount()));
  const hoursAgo = (hours: number) => Date.now() - hours * 3_600_000;
  const open = async (data: number, read: number) => {
    const links = { ...linksFixture([[0, 1]], 8), timestampMs: hoursAgo(data) };
    await act(async () => root.render(<LinkedHolders key={read} links={links} units={LINKED_UNITS} updatedAt={hoursAgo(read)} />));
  };
  const shows = (text: string) => waitFor(() => host.querySelector(".updated")?.textContent === text, text);
  await open(3, 0);
  await shows("Updated 3h ago");
  await open(3, 5);
  await shows("Updated 5h ago");
});

test("the rows add up to the headline, and an unknown supply shows coins instead of dashes", () => {
  const data = linksFixture([[0, 1], [2, 3]], 8);
  // The first group's funder is another holder: it joins when the group opens, never in the closed row.
  const funder = { ...evidenceFixture().holders.find(holder => holder.funder)!.funder!, address: data.holders[5]!.address, isHolder: true, service: null };
  const holders = data.holders.map((holder, i) => i === 0 ? { ...holder, funder } : holder);
  const figures = (links: CoinLinks) => {
    const doc = new JSDOM(renderToStaticMarkup(<LinkedHolders links={links} units={LINKED_UNITS} />)).window.document;
    return [...doc.querySelectorAll('[aria-label="Connected wallets"] > li')].map(row => [row.querySelector(".strength")!.textContent, row.querySelector(".figure")!.textContent]);
  };
  const known = figures({ ...data, holders });
  assert.deepEqual(known.map(([wallets, held]) => [wallets!.split(" · ")[0], held]), data.clusters.map(group => ["2 wallets", share(group.balance, data.liveSupply)]));
  const unknown = figures({ ...data, holders, liveSupply: 0n });
  assert.ok(unknown.every(([, held]) => /^[\d.]+[KMB]?$/.test(held!)), JSON.stringify(unknown));
});

test("a filter reads every payment a trail lists: lines, loose legs, first funding and payments from outside", async t => {
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const client = createTestQueryClient();
  t.after(() => client.clear());
  const links = evidenceFixture();
  const usdc = [...links.coins].find(([, coin]) => coin.symbol === "USDC")![0];
  const draw = (target: MapView["target"], change: Partial<MapFilter>) => new JSDOM(renderToStaticMarkup(withQueryClient(client,
    <LinkedHolders links={links} units={LINKED_UNITS} initial={{ target, filter: { ...NO_FILTER, ...change } }} />))).window.document;
  const count = (doc: Document) => Number(/Transfers · (\d+)/.exec(doc.body.textContent!)![1]);
  const note = (doc: Document) => /Showing (\d+) of (\d+) payments/.exec(doc.body.textContent!)!.slice(1).map(Number);
  // The first group: paid from outside in this coin, and first funded by an exchange in SUI.
  const group = { kind: "group", address: links.clusters[0]!.members[0]! } as const;
  const whole = count(draw(group, {}));
  const paid = draw(group, { coin: usdc });
  assert.deepEqual(note(paid), [count(paid), whole]);
  assert.equal(count(paid), 1, "only the USDC payment");
  assert.ok(count(draw(group, { coin: links.coin })) > 1);
  // An exchange's first funding the filter hides is still the funder, and there is nothing to see under Transfers.
  const funded = links.holders.find(holder => holder.funder?.service && !holder.service)!;
  const wallet = { kind: "wallet", address: funded.address } as const;
  assert.match(draw(wallet, {}).body.textContent!, /Service funding · See transfers/);
  const out = draw(wallet, { flow: "out" }).body.textContent!;
  assert.match(out, /Service funding(?! · See)/);
  // An outside payment nobody knows the total of passes a minimum, and the count says so.
  const untold = { ...links, inflows: links.inflows.map(row => ({ ...row, amount: 0n })) };
  assert.match(new JSDOM(renderToStaticMarkup(withQueryClient(client, <LinkedHolders links={untold} units={LINKED_UNITS}
    initial={{ target: group, filter: { ...NO_FILTER, coin: links.coin, min: "1" } }} />))).window.document.body.textContent!, /with no known amount/);
  // One transaction with a large and a small payment between the same wallets: a minimum hides the small one.
  const tie = links.mediumGroups.find(row => row.proofs.length > 0)!;
  const [pair] = tie.proofs;
  const outside = "0x" + "9".repeat(64);
  const twice = { ...links, clusters: [], links: [], inflows: [], mediumGroups: [{ ...tie, proofs: [1n, 10n ** 24n].map(amount => ({ ...pair!, to: outside, amount })) }] };
  const named = { kind: "tie", key: mediumKey(twice.mediumGroups[0]!) } as const;
  const large = new JSDOM(renderToStaticMarkup(withQueryClient(client, <LinkedHolders links={twice} units={LINKED_UNITS}
    initial={{ target: named, filter: { ...NO_FILTER, coin: pair!.coinType, min: "1000" } }} />))).window.document;
  assert.equal(count(large), 1);
  // A tie whose lines on the map are its payments: the one that moved another coin is not drawn.
  const spread = links.mediumGroups.find(row => row.relation === "received_from")!;
  const mixed = { ...links, clusters: [], links: [], mediumGroups: [{ ...spread, proofs: spread.proofs.map((leg, i) => i ? leg : { ...leg, coinType: usdc }) }] };
  const lines = (change: Partial<MapFilter>) => new JSDOM(renderToStaticMarkup(<LinkedHolders links={mixed} units={LINKED_UNITS}
    initial={{ target: { kind: "all" }, filter: { ...NO_FILTER, ...change } }} />)).window.document.querySelectorAll(":not([data-off]) > line[data-tie]").length;
  assert.deepEqual([lines({}), lines({ coin: usdc })], [3, 1]);
});

test("a filter that hides every group leaves the tab counting groups, and a tie's name says how it was paid", () => {
  const links = evidenceFixture();
  const usdc = [...links.coins].find(([, coin]) => coin.symbol === "USDC")![0];
  const draw = (change: Partial<MapFilter>) => new JSDOM(renderToStaticMarkup(<LinkedHolders links={links} units={LINKED_UNITS}
    initial={{ target: { kind: "all" }, filter: { ...NO_FILTER, ...change } }} />)).window.document;
  const none = draw({ coin: usdc, min: "1000000" });
  assert.match(none.body.textContent!, /Groups · 2/);
  assert.equal(none.querySelectorAll('[aria-label="Connected wallets"] > li').length, 0);
  assert.match(draw({}).querySelector('button[aria-label*="Direct send"]')!.getAttribute("aria-label")!, /paid one way$/);
});

test("what is open or filtered is reported as it changes, and nothing is reported on arrival", async t => {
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
  const seen: MapView[] = [];
  const links = evidenceFixture();
  await act(async () => root.render(withQueryClient(client, <LinkedHolders links={links} units={LINKED_UNITS} onShown={view => seen.push(view)} />)));
  assert.equal(seen.length, 0);
  const press = (name: string) => act(async () => host.querySelector<HTMLButtonElement>(name)!.click());
  await press('[aria-label^="Group 1,"]');
  const [group] = links.clusters;
  assert.equal(seen.at(-1)!.target.kind, "group");
  assert.ok(group!.members.includes((seen.at(-1)!.target as { address: string }).address));
  // Another wallet's trail from inside the group, and back to the group.
  const wallet = host.querySelector<HTMLButtonElement>('[aria-label="Wallet connections by layer"] button')!;
  await act(async () => wallet.click());
  assert.equal(seen.at(-1)!.target.kind, "wallet");
  const back = () => act(async () => [...host.querySelectorAll("button")].find(button => /^(Back|Group 1|Map)/.test(button.textContent!) || /^Back/.test(button.getAttribute("aria-label") ?? ""))!.click());
  await back();
  assert.equal(seen.at(-1)!.target.kind, "group");
  await back();
  assert.deepEqual(seen.at(-1), { target: { kind: "all" }, filter: NO_FILTER });
});

test("what is open and filtered stays when the distribution sample arrives", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { HoldersMapSwitch } = await import("./LinkedWallets.tsx");
  const client = createTestQueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
  });
  const links = { ...evidenceFixture(), balanceHistory: "snapshot" } as const;
  const show = (snapshot: CoinDistributions | null) => act(async () => root.render(withQueryClient(client,
    <HoldersMapSwitch view="map" onView={() => {}} units={LINKED_UNITS} read={{ links, updatedAt: null, failed: false, pending: false, retry() {}, uncovered: false,
      distributions: { coin: links.coin, snapshot, pending: snapshot === null, failed: false, retry() {} } }}>List</HoldersMapSwitch>)));
  await show(null);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label^="Group 1,"]')!.click());
  const diagram = host.querySelector('[aria-label="Wallet connections by layer"]');
  assert.ok(diagram);
  await show({ coin: links.coin, checkpoint: 100, timestampMs: links.timestampMs, originalSupply: 1000n, liveSupply: 850n, sources: [], positions: [],
    coverage: { status: "bounded", reason: null, holdersChecked: 5, changesPerHolder: 64, firstCheckpoint: 1, lastCheckpoint: 80 } });
  assert.equal(host.querySelector('[aria-label="Wallet connections by layer"]'), diagram);
});

test("a wallet pulled in the diagram follows the pointer, also when the page around it renders again", async t => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const links = linksFixture([[0, 1, 2]]);
  const trail = ownTrail(links, links.clusters[0]!);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const show = () => act(async () => root.render(<WalletTiers roles={walletRoles(trail, null)} select={() => {}} amount={() => ""} size={() => "1%"}
    view={{ ...trail, ...trailBalances(links, trail.members, new Map()), loading: false, checking: false, failed: false, partial: false, retry: null }} />));
  await show();
  const wallet = host.querySelector<SVGElement>("circle[data-wallet]")!;
  wallet.setPointerCapture = () => undefined;
  const place = () => (wallet.closest("[transform]")?.getAttribute("transform") ?? "") + [wallet.getAttribute("cx"), wallet.getAttribute("cy")].join(" ");
  const point = (type: string, clientX: number) => act(async () => {
    wallet.dispatchEvent(testEvent(type, { pointerId: 1, isPrimary: true, button: 0, clientX, clientY: 50 }));
    await new Promise(requestAnimationFrame);
  });
  const rest = place();
  await point("pointerdown", 180);
  await point("pointermove", 205);
  const pulled = place();
  assert.notEqual(pulled, rest);
  await show();
  assert.equal(place(), pulled);
});
