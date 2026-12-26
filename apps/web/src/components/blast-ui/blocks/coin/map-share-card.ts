import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { countWords } from "@blast/core/web/format.ts";
import { headlineFigures, heldText, linkedHeadline, mediumKey, soldText, type LinkedUnits } from "./linked-holders.ts";
import type { MapTarget } from "./map-view.ts";

/** What a picture of a holder map says beside the map. */
export type MapShareModel = Readonly<{
  links: CoinLinks; units: LinkedUnits; dev: string | null; target: MapTarget; url: string;
}>;

type Headline = Readonly<{ label: string; figure: string; notes: readonly string[] }>;

/** The figure of whatever is open: a wallet, a group, a tie, or the largest group of the whole map. */
function headline({ links, units, target }: MapShareModel): Headline {
  if (target.kind === "wallet") {
    const held = links.holders.find(({ address }) => address === target.address);
    if (held) return { label: "This wallet holds", figure: heldText(held.balance, links, units), notes: [] };
  }
  const group = target.kind === "group" ? links.clusters.find(({ members }) => members.includes(target.address)) : undefined;
  if (group) return { label: "This group holds", figure: heldText(group.balance, links, units),
    notes: [countWords(group.members.length, "linked wallet", "linked wallets"), ...group.soldBps === null ? [] : [`Sold ${soldText(group.soldBps)} of its buys`]] };
  const [largest, sold] = headlineFigures(links, units);
  if (!largest) return { label: "Linked groups", figure: "None", notes: [`Top ${links.holders.length} holders checked`] };
  return { label: largest.label, figure: largest.held, notes: [
    countWords(links.clusters.length, "linked group", "linked groups") + ` in the top ${links.holders.length}`, ...sold ? [`Sold ${sold.held} of its buys`] : []] };
}

/** The wallets the picture leaves lit. Null when all of them are. */
export function litWallets({ links, target }: Pick<MapShareModel, "links" | "target">): ReadonlySet<string> | null {
  if (target.kind === "all") return null;
  if (target.kind === "tie") {
    const tie = links.mediumGroups.find(group => mediumKey(group) === target.key);
    return tie ? new Set(tie.members) : null;
  }
  const { kind, address } = target;
  if (kind === "wallet") return links.holders.some(holder => holder.address === address) ? new Set([address]) : null;
  const members = links.clusters.find(group => group.members.includes(address))?.members;
  return members ? new Set(members) : null;
}

/** The words of the card, sized for its left column. */
export function mapCardText(model: MapShareModel) {
  const { symbol } = model.units;
  const ticker = "$" + (symbol.length <= 14 ? symbol : symbol.slice(0, 12) + "…");
  const { label, figure, notes } = headline(model);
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
