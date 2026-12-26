import type { CoinLinks, MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";
import { HEIGHT, type Bubble } from "./bubble-layout.ts";
import { heldText, mediumKey, type LinkedUnits } from "./linked-holders.ts";
import type { Edge, MapNode } from "./map-placing.ts";
import type { ShownLinks } from "./map-view.ts";
import { sharedWallet } from "./wallet-layers.ts";

/** The lines and tags between the bubbles, for the map on the page and the picture people share. */

/** The light on a bubble of radius 1, as on Blast's helmet: a streak along the upper left and a spark past its end. */
export const GLOSS = "M-.77 -.24C-.7 -.52 -.5 -.72 -.24 -.79C-.16 -.81 -.13 -.72 -.2 -.69C-.42 -.6 -.57 -.45 -.66 -.22C-.7 -.13 -.79 -.15 -.77 -.24Z"
  + "M-.06 -.79a.05 .05 0 1 0 .1 0a.05 .05 0 1 0 -.1 0Z";

export type Place = Pick<Bubble, "x" | "y" | "r">;

/** A line from edge to edge of the two bubbles, so the arrowhead lands on the receiver's rim. */
export function segment(a: Place, b: Place) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  // Overlapping rims during a pull would turn the arrow backwards.
  if (length <= a.r + b.r + 0.6) return null;
  const ux = dx / length;
  const uy = dy / length;
  return { x1: a.x + ux * (a.r + .3), y1: a.y + uy * (a.r + .3), x2: b.x - ux * (b.r + 0.6), y2: b.y - uy * (b.r + 0.6) };
}

/** How far a payment's path bows. */
const BOW = 1.4;
/** How far each of two payments between the same wallets stands off the middle, so both arrows show. */
const LANE = .75;
const ARROW = 1.5;

/** A payment's path from rim to rim, and the arrowhead on the rim of whoever received. */
export function flowPath({ source, target, paidBack }: Edge) {
  const line = segment(source, target);
  if (!line) return null;
  const length = Math.hypot(line.x2 - line.x1, line.y2 - line.y1) || 1;
  const aside = paidBack ? LANE / length : 0;
  const [sx, sy] = [-(line.y2 - line.y1) * aside, (line.x2 - line.x1) * aside];
  const [x1, y1, x2, y2] = [line.x1 + sx, line.y1 + sy, line.x2 + sx, line.y2 + sy];
  const bow = paidBack ? 0 : Math.min(BOW, length * .16);
  const x = (x1 + x2) / 2 - ((y2 - y1) / length) * bow;
  const y = (y1 + y2) / 2 + ((x2 - x1) / length) * bow;
  const last = Math.hypot(x2 - x, y2 - y) || 1;
  const [ux, uy] = [(x2 - x) / last, (y2 - y) / last];
  const [bx, by] = [x2 - ux * ARROW, y2 - uy * ARROW];
  const half = ARROW * .45;
  return { line: `M${x1} ${y1}Q${x} ${y} ${bx} ${by}`, head: `M${x2} ${y2}L${bx - uy * half} ${by + ux * half}L${bx + uy * half} ${by - ux * half}Z` };
}

/** Where each coloured group's share sits: over its topmost wallet or under its lowest one, whichever covers less. */
export type GroupLabel = Readonly<{ anchor: string; cluster: number; share: string; x: number; y: number; below: boolean }>;
/** About how much of the map the tag takes on a phone, where it takes the most. */
const TAG = { width: 13, height: 6 };
/** The DEV badge under the developer's bubble, and the room it takes there. */
const BADGE = { width: 11, height: 4.6 };

/** What a tag centred on `x`, from `top` down, would cover: wallets, or worse, the DEV badge or another group's tag. */
function covered(nodes: readonly MapNode[], tags: readonly GroupLabel[], x: number, top: number, dev: MapNode | undefined) {
  if (top < 0 || top + TAG.height > HEIGHT) return Infinity;
  const wallets = nodes.filter(node => Math.hypot(Math.max(0, Math.abs(node.x - x) - TAG.width / 2), Math.max(0, top - node.y, node.y - top - TAG.height)) < node.r).length;
  const others = tags.filter(tag => Math.abs(tag.x - x) < TAG.width && Math.abs((tag.below ? tag.y + 1 : tag.y - 1 - TAG.height) - top) < TAG.height).length;
  const under = dev ? dev.y + dev.r : 0;
  const badge = dev && Math.abs(dev.x - x) < (TAG.width + BADGE.width) / 2 && top < under + BADGE.height && under < top + TAG.height ? 1 : 0;
  return wallets + 10 * (others + badge);
}

/** One wallet of a group already says its own share. A group's is worth a label when it is more than that. */
export function groupLabels(links: CoinLinks, units: LinkedUnits, nodes: readonly MapNode[], series: ReadonlyMap<number, string>, dev: string | null): GroupLabel[] {
  const byAddress = new Map(nodes.map((node) => [node.address, node]));
  const developer = dev === null ? undefined : byAddress.get(dev);
  const tags: GroupLabel[] = [];
  for (const cluster of links.clusters) {
    const hue = series.get(cluster.id);
    if (hue === undefined || hue === "rest") continue;
    const members = cluster.members.flatMap((address) => byAddress.get(address) ?? []);
    if (!members.length) continue;
    const top = members.reduce((high, node) => (node.y - node.r < high.y - high.r ? node : high));
    const low = members.reduce((deep, node) => (node.y + node.r > deep.y + deep.r ? node : deep));
    // The badge hangs right under the developer, so a tag there goes under the badge.
    const foot = low.y + low.r + (low === developer ? BADGE.height : 0);
    const below = covered(nodes, tags, low.x, foot + 1, developer) < covered(nodes, tags, top.x, top.y - top.r - 1 - TAG.height, developer);
    const at = below ? low : top;
    tags.push({ anchor: cluster.members[0]!, cluster: cluster.id, share: heldText(cluster.balance, links, units), x: at.x, y: below ? foot : at.y - at.r, below });
  }
  return tags;
}

const middle = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** The free spot nearest to `at`, so a small mark never lands on a bubble. */
function freeSpot(at: { x: number; y: number }, r: number, taken: readonly Place[]) {
  for (let step = 0; step < 160; step++) {
    const reach = 1.25 * Math.sqrt(step);
    const spot = { x: at.x + reach * Math.cos(step * 2.4), y: at.y + reach * Math.sin(step * 2.4) };
    if (taken.every(node => Math.hypot(spot.x - node.x, spot.y - node.y) > node.r + r + .5)) return spot;
  }
  return at;
}

type Hub = Place & Readonly<{ address: string }>;

/** The wallet a tie runs through, between the ones it ties, when it is not on the map itself. */
function between(group: MediumGroup, drawn: readonly MapNode[], taken: readonly Place[]): Hub | null {
  const wallet = sharedWallet(group);
  if (!wallet || drawn.length < 2) return null;
  const centre = { x: middle(drawn.map(node => node.x)), y: middle(drawn.map(node => node.y)) };
  return { address: wallet.address, r: 1.1, ...freeSpot(centre, 1.1, taken) };
}

export type TieShapes = ReturnType<typeof tieShapes>;
/** The other ties as thin broken lines. A tie that runs through a wallet outside the top holders draws
 * that wallet between them: it may hold nothing now, and it is what ties them. Only the payments the filters keep are drawn. */
export function tieShapes(ties: readonly MediumGroup[], legs: ShownLinks["legs"], nodes: readonly MapNode[]) {
  const byAddress = new Map(nodes.map(node => [node.address, node]));
  const lines = new Map<string, Readonly<{ tie: string; line: NonNullable<ReturnType<typeof segment>> }>>();
  const shared: Readonly<{ tie: string; node: Hub }>[] = [];
  for (const group of ties) {
    const tie = mediumKey(group);
    const drawn = group.members.flatMap(address => byAddress.get(address) ?? []);
    const hub = between(group, drawn, [...nodes, ...shared.map(other => other.node)]);
    if (hub) shared.push({ tie, node: hub });
    const at = (address: string) => byAddress.get(address) ?? (address === hub?.address ? hub : undefined);
    for (const { from, to } of group.proofs.filter(leg => legs.has(leg))) {
      const source = at(from);
      const target = at(to);
      const key = [tie, from, to].join("|");
      const line = source && target && !lines.has(key) ? segment(source, target) : null;
      if (line) lines.set(key, { tie, line });
    }
  }
  return { lines, shared };
}
