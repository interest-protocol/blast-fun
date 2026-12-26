import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { countWords } from "@blast/core/web/format.ts";
import { groupsCaveat, headlineFigures, heldText, linkedHeadline, mediumKey, noGroups, soldText, sortedMedium, tieLabel, type LinkedUnits } from "./linked-holders.ts";
import { coinInfo, connectedWallets, narrowed, shownLinks, type MapFilter, type MapTarget } from "./map-view.ts";

/** What a picture of a holder map says beside the map. */
export type MapShareModel = Readonly<{
  links: CoinLinks; units: LinkedUnits; dev: string | null; target: MapTarget; filter: MapFilter; url: string;
}>;

type Headline = Readonly<{ label: string; figure: string; notes: readonly string[] }>;

type Open = Pick<MapShareModel, "links" | "target">;

/** The tie that is open, as the page reads it: a busy wallet with all its neighbours is one. */
function openTie({ links, target }: Open) {
  return target.kind === "tie" ? sortedMedium(links).find(group => mediumKey(group) === target.key) : undefined;
}

/** What is open that has a figure of its own, and the wallets it lights. Null for the whole map. */
function opened(model: MapShareModel): (Headline & Readonly<{ wallets: readonly string[] }>) | null {
  const { links, units, target } = model;
  const tie = openTie(model);
  if (tie) return { label: "Tied wallets hold", figure: heldText(tie.balance, links, units),
    notes: [`${countWords(tie.members.length, "wallet", "wallets")}, not a linked group`, tieLabel(tie)], wallets: tie.members };
  if (target.kind === "all" || target.kind === "tie") return null;
  const { kind, address } = target;
  if (kind === "group") {
    const group = links.clusters.find(({ members }) => members.includes(address));
    return group ? { label: "This group holds", figure: heldText(group.balance, links, units), wallets: group.members,
      notes: [countWords(group.members.length, "linked wallet", "linked wallets"), ...group.soldBps === null ? [] : [`Sold ${soldText(group.soldBps)} of its buys`]] } : null;
  }
  const held = links.holders.find(holder => holder.address === address);
  if (held) return { label: "This wallet holds", figure: heldText(held.balance, links, units), notes: [], wallets: [address] };
  const ties = connectedWallets(links).get(address);
  return ties ? { label: "This wallet", figure: "Off the map", notes: [`Not in the top ${links.holders.length} holders`, `Tied to ${ties.size} of them`], wallets: [...ties] } : null;
}

/** The whole map: its largest group, then what matters most about it. A filter or an unfinished read comes before what was sold. */
function wholeMap({ links, units, filter }: MapShareModel): Headline {
  const [largest, sold] = headlineFigures(links, units);
  if (!largest) {
    const { found, note } = noGroups(links);
    return { label: "Linked groups", figure: found, notes: [note] };
  }
  const groups = links.clusters.length;
  const kept = narrowed(filter) ? shownLinks(links, filter, coinInfo(filter.coin, units, links).decimals).clusters.length : null;
  const caveat = groupsCaveat(links) ?? (sold ? `Sold ${sold.held} of its buys` : null);
  return { label: largest.label, figure: largest.held, notes: [
    kept === null ? `${countWords(groups, "linked group", "linked groups")} in the top ${links.holders.length}` : `${kept} of ${countWords(groups, "group", "groups")} match the filter`,
    ...caveat === null ? [] : [caveat]] };
}

/** The wallets the picture leaves lit for what is open. Null when all of them are. */
export function litWallets(model: MapShareModel): ReadonlySet<string> | null {
  const open = opened(model);
  return open && new Set(open.wallets);
}

/** The words of the card, sized for its left column. */
export function mapCardText(model: MapShareModel) {
  const { symbol } = model.units;
  const ticker = "$" + (symbol.length <= 14 ? symbol : symbol.slice(0, 12) + "…");
  const { label, figure, notes } = opened(model) ?? wholeMap(model);
  return {
    ticker, label, figure, notes,
    tickerSize: Math.min(48, 330 / (ticker.length * .64)),
    figureSize: Math.min(120, 420 / (Math.max(3, figure.length) * .62)),
    said: [`Blast holder map, ${ticker}`, linkedHeadline(model.links), `${label} ${figure}`, ...notes].join(", "),
  };
}

/** The saved file's name: `blast-<ticker>-map.png`. */
export function mapFileName(symbol: string) {
  const slug = symbol.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `blast-${slug || "coin"}-map.png`;
}
