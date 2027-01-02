import type { CoinLinks, HolderLink, LinkedHolder } from "@blast/core/modules/launchpad-contract/links.ts";
import { atomsValue } from "@blast/core/web/format.ts";
import { frameOf, layoutBubbles, type Bubble, type BubbleLayout } from "./bubble-layout.ts";
import type { Shape } from "./map-shape.ts";
import { linkKey } from "./map-view.ts";

/** Where the wallets of an answer stand on the map, and which of them are lit. */

export type MapNode = Bubble & Readonly<{ address: string; cluster: number | null }>;
export type Edge = Readonly<{ key: string; kind: HolderLink["kind"]; paidBack: boolean; cluster: number; source: MapNode; target: MapNode }>;
/** The drawn wallets and links. */
export type Placed = Readonly<{ nodes: readonly MapNode[]; edges: readonly Edge[]; layout: BubbleLayout; shape: Shape }>;

/** An unlinked wallet under one basis point (0.01%) is too small to draw... */
const DUST_BPS = 1n;
/** ...unless leaving them out would leave fewer bubbles than this. */
const MIN_DRAWN = 3;

/** The wallets the map draws. Linked and tied wallets always are, dust or not: the link is the finding. */
function drawnHolders(links: CoinLinks, open: string | null): readonly LinkedHolder[] {
  const tied = new Set(links.mediumGroups.flatMap(({ members }) => members));
  const visible = links.holders.filter(({ address, cluster, shareBps }) => cluster !== null || links.liveSupply === 0n || shareBps >= DUST_BPS || tied.has(address) || address === open);
  return links.clusters.length > 0 || visible.length >= MIN_DRAWN ? visible : links.holders;
}

/** Lays an answer out, from where an earlier one left each wallet. `open` is a wallet to draw however little it holds. */
export function placeHolders(links: CoinLinks, shape: Shape, previous: Placed | null, open: string | null = null): Placed {
  const holders = drawnHolders(links, open);
  const tied = new Set(links.mediumGroups.flatMap(({ members }) => members));
  // Cluster ids are positions in one answer, so a group is known by who is in it.
  const groups = new Map(links.clusters.map(({ id, members }) => [id, [...members].sort().join(",")]));
  const layout = layoutBubbles(holders.map(({ address, balance, cluster }) => ({
    id: address, size: Math.max(atomsValue(balance, 0) ?? 0, 1), group: cluster === null ? undefined : groups.get(cluster), tied: cluster !== null || tied.has(address),
  })), frameOf(shape), previous?.layout ?? null);
  const nodes = holders.map(({ address, cluster }): MapNode => ({ ...layout.bubbles.get(address)!, address, cluster }));
  const byAddress = new Map(nodes.map((node) => [node.address, node]));
  const paid = new Set(links.links.map(({ from, to }) => `${from}>${to}`));
  const edges = links.links.flatMap((link): Edge[] => {
    const source = byAddress.get(link.from);
    const target = byAddress.get(link.to);
    return source && target && source.cluster !== null ? [{ key: linkKey(link), kind: link.kind, paidBack: paid.has(`${link.to}>${link.from}`), cluster: source.cluster, source, target }] : [];
  });
  return { nodes, edges, layout, shape };
}

/** What lights up on the map: a group, one wallet, or nothing. */
export type Lit = Readonly<{ cluster: number } | { address: string }> | null;

/** Lights one group or wallet and dims the rest, straight in the page: pointing at two hundred bubbles renders none of them. */
export function light(map: SVGSVGElement | null, lit: Lit) {
  if (!map) return;
  for (const element of map.querySelectorAll("[data-lit]")) element.removeAttribute("data-lit");
  const found = !lit ? [] : [...map.querySelectorAll("cluster" in lit ? `[data-cluster="${lit.cluster}"]` : `[data-id="${CSS.escape(lit.address)}"]`)];
  for (const element of found) element.setAttribute("data-lit", "");
  map.toggleAttribute("data-focus", found.length > 0 && lit !== null && "cluster" in lit);
  map.toggleAttribute("data-alone", found.length > 0 && lit !== null && "address" in lit);
}
