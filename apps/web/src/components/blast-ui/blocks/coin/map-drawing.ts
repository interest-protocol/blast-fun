import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { HEIGHT, type Bubble } from "./bubble-layout.ts";
import { heldText, type LinkedUnits } from "./linked-holders.ts";
import type { Edge, MapNode } from "./map-placing.ts";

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

/** From 5% of the supply one wallet alone moves the price, so it reads as loud as a group. */
export const LARGE_BPS = 500n;

/** Where each coloured group's share sits: over its topmost wallet or under its lowest one, whichever covers less. */
export type GroupLabel = Readonly<{ anchor: string; cluster: number; share: string; x: number; y: number; below: boolean }>;
/** About how much of the map the tag takes on a phone, where it takes the most. */
const TAG = { width: 13, height: 6 };

/** What a tag centred on `x`, from `top` down, would cover: wallets, or worse, another group's tag. */
function covered(nodes: readonly MapNode[], tags: readonly GroupLabel[], x: number, top: number) {
  if (top < 0 || top + TAG.height > HEIGHT) return Infinity;
  const wallets = nodes.filter(node => Math.hypot(Math.max(0, Math.abs(node.x - x) - TAG.width / 2), Math.max(0, top - node.y, node.y - top - TAG.height)) < node.r).length;
  const others = tags.filter(tag => Math.abs(tag.x - x) < TAG.width && Math.abs((tag.below ? tag.y + 1 : tag.y - 1 - TAG.height) - top) < TAG.height).length;
  return wallets + 10 * others;
}

/** One wallet of a group already says its own share. A group's is worth a label when it is more than that. */
export function groupLabels(links: CoinLinks, units: LinkedUnits, nodes: readonly MapNode[], series: ReadonlyMap<number, string>): GroupLabel[] {
  const byAddress = new Map(nodes.map((node) => [node.address, node]));
  const tags: GroupLabel[] = [];
  for (const cluster of links.clusters) {
    const hue = series.get(cluster.id);
    if (hue === undefined || hue === "rest") continue;
    const members = cluster.members.flatMap((address) => byAddress.get(address) ?? []);
    if (!members.length) continue;
    const top = members.reduce((high, node) => (node.y - node.r < high.y - high.r ? node : high));
    const low = members.reduce((deep, node) => (node.y + node.r > deep.y + deep.r ? node : deep));
    const below = covered(nodes, tags, low.x, low.y + low.r + 1) < covered(nodes, tags, top.x, top.y - top.r - 1 - TAG.height);
    const at = below ? low : top;
    tags.push({ anchor: cluster.members[0]!, cluster: cluster.id, share: heldText(cluster.balance, links, units), x: at.x, y: at.y + (below ? at.r : -at.r), below });
  }
  return tags;
}
