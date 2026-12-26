import { MEDIUM_RELATIONS, type CoinLinks, type HolderCluster, type HolderLink, type LinkedHolder, type LinkProof, type MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";
import { isBurnAddress } from "@blast/core/lib/sui/burn-address.ts";
import { isWholeSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
import { compareExact, exactDecimal, unitsAt } from "@blast/core/web/exact-amount.ts";
import { csvLine } from "#web/lib/csv.ts";
import { groupEvidence, sortedMedium, type LinkedUnits } from "./linked-holders.ts";
import { SERVICE_LABELS } from "./service-wallets.ts";
import { reciprocalPairs } from "./wallet-connections.ts";
import { SUI } from "./wallet-activity.ts";
import { sends, transfer, withFunding, type Flow } from "./wallet-layers.ts";

/**
 * What a trader has open on the wallet map: the filters, the search and the link that carries both.
 * Filters choose which payments are listed and drawn. They never change a balance, a group or a share.
 */

const FLOWS = ["any", "in", "out", "both"] as const;
const PROOFS = ["any", "payment", "funding", "gas"] as const;
export type MapFilter = Readonly<{
  /** The coin that moved, or "" for every coin. */
  coin: string;
  /** The least of that coin, as typed. It needs a coin: 5 SUI and 5 USDC are not one amount. */
  min: string;
  /** `in` and `out` are read from the open wallet; the whole map has only one-way (`out`) and both ways. */
  flow: (typeof FLOWS)[number];
  proof: (typeof PROOFS)[number];
  services: boolean;
  /** Draw the other ties, which never join a group, over a map that has groups. Without groups they always show. */
  ties: boolean;
}>;
export const NO_FILTER: MapFilter = { coin: "", min: "", flow: "any", proof: "any", services: true, ties: false };

/** Filters on payments. The two switches change the drawing, so they are not counted as narrowing the lists. */
export function narrowed({ coin, flow, proof }: MapFilter) {
  return coin !== "" || flow !== "any" || proof !== "any";
}

export function filterCount(filter: MapFilter) {
  return Number(filter.coin !== "") + Number(filter.coin !== "" && least(filter.min, 0) !== null) + Number(filter.flow !== "any")
    + Number(filter.proof !== "any") + Number(!filter.services) + Number(filter.ties);
}

/** The typed minimum in atoms, or null when there is none to apply. One finer than the coin's last decimal rounds up, so
 * no payment under what was typed passes. */
export function least(min: string, decimals: number | null) {
  const amount = exactDecimal(min.trim().replaceAll(",", ""));
  if (decimals === null || !amount || amount.n <= 0n) return null;
  const atoms = unitsAt(amount, decimals, "floor");
  return compareExact({ n: atoms, scale: decimals }, amount) < 0 ? atoms + 1n : atoms;
}

/** No amount means several sends the engine gives no total for. A minimum cannot rule those out, so the lists count them apart. */
export const unsized = (row: Pick<Flow, "amount" | "kind">) => row.amount === 0n && row.kind !== "gas";

const PROOF_OF: Record<HolderLink["kind"], MapFilter["proof"]> = {
  transfer: "payment", asset_transfer: "payment", sent_for: "payment", funded: "funding", gas: "gas", sponsored: "gas",
};

function proves(row: Flow, proof: MapFilter["proof"]) {
  if (proof === "any") return true;
  const first = row.firstFunding !== undefined;
  // One payment that was a wallet's first funding is listed as that. A total that includes it is both.
  return (first && proof === "funding") || (PROOF_OF[row.kind] === proof && !(first && row.count === 1));
}

/** A coin's ticker and decimals: this coin's from the page, SUI's by definition, the rest as the engine read them. */
export function coinInfo(coinType: string, units: LinkedUnits, links: CoinLinks): Readonly<{ symbol: string | null; decimals: number | null }> {
  if (coinType === links.coin) return units;
  if (coinType === SUI) return { symbol: "SUI", decimals: 9 };
  const known = links.coins.get(coinType);
  if (known?.symbol) return known;
  return { symbol: coinType.split("<")[0]?.split("::").at(2)?.slice(0, 12) ?? "Token", decimals: known?.decimals ?? null };
}

/** The payments a filter keeps, out of rows that are read together: both ways is a fact about the pair. */
export function keepFlows(rows: readonly Flow[], filter: MapFilter, decimals: number | null, center?: string): Flow[] {
  if (!narrowed(filter)) return [...rows];
  const both = reciprocalPairs(rows);
  const min = filter.coin ? least(filter.min, decimals) : null;
  const oneWay = (row: Flow) => sends(row) && !both(row);
  const flows = (row: Flow) => {
    switch (filter.flow) {
      case "any": return true;
      case "both": return both(row);
      // Without an open wallet nothing is in or out, so a filter kept from one reads as one way.
      case "in": return center ? row.to === center : oneWay(row);
      case "out": return center ? row.from === center : oneWay(row);
    }
  };
  return rows.filter(row => (!filter.coin || (row.kind !== "gas" && row.coinType === filter.coin))
    && (min === null || unsized(row) || row.amount >= min) && proves(row, filter.proof) && flows(row));
}

export const linkKey = (link: HolderLink) => [link.kind, link.coinType, link.from, link.to].join(":");

export type ShownLinks = Readonly<{
  clusters: readonly HolderCluster[]; ties: readonly MediumGroup[]; total: number;
  /** The payments to draw: a group's by `linkKey`, a tie's as the legs themselves. */
  links: ReadonlySet<string>; legs: ReadonlySet<LinkProof>;
  /** Groups and ties a minimum kept only because nobody knows the amount. */
  unsized: number;
}>;

/** Groups and ties with at least one payment the filter keeps. `center`: the open wallet, which in and out are read from. */
export function shownLinks(links: CoinLinks, filter: MapFilter, decimals: number | null, center?: string): ShownLinks {
  const kept = new Set<string>();
  const legs = new Set<LinkProof>();
  const minimum = filter.coin !== "" && least(filter.min, decimals) !== null;
  let unknown = 0;
  const keep = (flows: readonly Flow[]) => {
    const rows = keepFlows(flows, filter, decimals, center);
    if (minimum && rows.length > 0 && rows.every(unsized)) unknown += 1;
    return rows;
  };
  const ties = sortedMedium(links);
  const total = links.clusters.length + ties.length;
  const clusters = links.clusters.filter(cluster => {
    const rows = keep(groupEvidence(links, cluster).map(row => withFunding(links, row)));
    for (const row of rows) kept.add(linkKey(row));
    // Every link of a group can be left out of a capped answer. Its row stays until a filter asks for proof.
    return rows.length > 0 || !narrowed(filter);
  });
  const shown = ties.filter(group => {
    const rows = keep(group.proofs.map(leg => withFunding(links, transfer(leg))));
    for (const row of rows) legs.add(row.first);
    return rows.length > 0 || !narrowed(filter);
  });
  return { clusters, ties: shown, total, links: kept, legs, unsized: unknown };
}

/** The wallets of the groups and ties a filter keeps. Null while nothing narrows the lists, when every wallet stays lit. */
export function keptWallets(filter: MapFilter, listed: ShownLinks): ReadonlySet<string> | null {
  return narrowed(filter) ? new Set([...listed.clusters, ...listed.ties].flatMap(group => group.members)) : null;
}

/** Lines that never join a group stay off a map that has groups, until asked for. */
export function drawsTies(filter: MapFilter, links: CoinLinks): boolean {
  return filter.ties || narrowed(filter) || !links.clusters.length;
}

/** Every coin a listed payment moved, this coin first, then SUI, then by how often each appears. */
export function movedCoins(rows: readonly Flow[], coin: string): string[] {
  const seen = new Map<string, number>();
  for (const row of rows) if (row.kind !== "gas") seen.set(row.coinType, (seen.get(row.coinType) ?? 0) + 1);
  const order = (type: string) => type === coin ? 0 : type === SUI ? 1 : 2;
  return [...seen].sort(([a, x], [b, y]) => order(a) - order(b) || y - x || a.localeCompare(b)).map(([type]) => type);
}

/** Wallets outside the top holders that a listed payment touches, and the holders each one touches.
 * A former holder or a go-between with nothing left still ties a group together. */
export function connectedWallets(links: CoinLinks): ReadonlyMap<string, ReadonlySet<string>> {
  const mapped = new Set(links.holders.map(holder => holder.address));
  const found = new Map<string, Set<string>>();
  const add = (address: string, holder: string) => {
    if (mapped.has(address) || isBurnAddress(address)) return;
    const holders = found.get(address) ?? new Set();
    holders.add(holder);
    found.set(address, holders);
  };
  for (const { funder, address, service } of links.holders) if (funder && !funder.service && !service) add(funder.address, address);
  for (const { via, members } of links.mediumGroups) if (via) for (const member of members) add(via, member);
  for (const { from, fromService, to } of links.inflows) if (!fromService) add(from, to);
  return found;
}

export type Found = Readonly<{ address: string; holder: LinkedHolder | null; rank: number | null; ties: number }>;

/** Holders by rank, name, service or address, then the outside wallets tied to them. */
export function findWallets(links: CoinLinks, names: ReadonlyMap<string, string>, dev: string | null, query: string): Found[] {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  const rank = /^#?(\d{1,3})$/.exec(text);
  const hex = /^0x[0-9a-f]+$/.test(text) ? text.slice(2) : null;
  const matches = (address: string, label: string) => {
    if (hex) return address.startsWith(text) || address.slice(2).replace(/^0+/, "").startsWith(hex);
    // Short labels show the first and last characters, so either end can be typed.
    return label.includes(text) || (/^[0-9a-f]{4,}$/.test(text) && address.endsWith(text));
  };
  const holders = links.holders.flatMap((holder, index): Found[] => {
    const { address, service } = holder;
    const label = [names.get(address), service?.name, service && SERVICE_LABELS[service.kind], address === dev && "dev"].filter(Boolean).join(" ").toLowerCase();
    const hit = rank ? index + 1 === Number(rank[1]) : matches(address, label);
    return hit ? [{ address, holder, rank: index + 1, ties: 0 }] : [];
  });
  const outside = rank ? [] : [...connectedWallets(links)].flatMap(([address, tied]): Found[] =>
    matches(address, address === dev ? "dev" : "") ? [{ address, holder: null, rank: null, ties: tied.size }] : []);
  return [...holders, ...outside.sort((a, b) => b.ties - a.ties)];
}

/** What a shared link opens. A tie is named by its `mediumKey`, since ids are per answer. */
export type MapTarget =
  | Readonly<{ kind: "all" }>
  | Readonly<{ kind: "wallet" | "group"; address: string }>
  | Readonly<{ kind: "tie"; key: string }>;
export type MapView = Readonly<{ target: MapTarget; filter: MapFilter }>;
export const WHOLE_MAP: MapView = { target: { kind: "all" }, filter: NO_FILTER };

const PREFIX = "map";

/** The address with this map in it, or with none. Everything else it says stays. */
export function mapSearch(search: string, view: MapView | null): string {
  const params = new URLSearchParams(search);
  for (const key of ["", "Coin", "Min", "Flow", "Proof", "Services", "Ties"]) params.delete(PREFIX + key);
  if (view) writeView(params, view);
  // `size` is missing in the oldest browsers we support, where it would drop the whole query.
  const query = params.toString();
  return query ? "?" + query : "";
}

function writeView(params: URLSearchParams, { target, filter }: MapView) {
  if (target.kind === "all") params.set(PREFIX, "all");
  else if (target.kind === "tie") params.set(PREFIX, target.kind + "." + target.key);
  else params.set(PREFIX, target.kind + "." + target.address);
  if (filter.coin) params.set(PREFIX + "Coin", filter.coin);
  if (filter.coin && least(filter.min, 0) !== null) params.set(PREFIX + "Min", filter.min.trim());
  if (filter.flow !== "any") params.set(PREFIX + "Flow", filter.flow);
  if (filter.proof !== "any") params.set(PREFIX + "Proof", filter.proof);
  if (!filter.services) params.set(PREFIX + "Services", "0");
  if (filter.ties) params.set(PREFIX + "Ties", "1");
}

/** The coin's `link`, opened on this map. It carries what is open, never who shared it. */
export function mapLink(link: string, view: MapView): string {
  const url = new URL(link);
  url.search = mapSearch(url.search, view);
  return url.href;
}

function pick<Value extends string>(values: readonly Value[], raw: string | null, fallback: Value): Value {
  return values.find(value => value === raw) ?? fallback;
}

/** The names a `mediumKey` can start with. */
const TIES: ReadonlySet<string> = new Set(["pair", ...MEDIUM_RELATIONS]);

function readTarget(raw: string): MapTarget {
  const [kind, name = "", ...wallets] = raw.split(".");
  if ((kind === "wallet" || kind === "group") && isWholeSuiAddressInput(name)) return { kind, address: name };
  if (kind === "tie" && TIES.has(name) && wallets.length > 0 && wallets.every(isWholeSuiAddressInput)) return { kind, key: [name, ...wallets].join(".") };
  return { kind: "all" };
}

/** Anything a link says that this map does not know falls back to the whole map, unfiltered. */
export function readMapView(search: string): MapView | null {
  const params = new URLSearchParams(search);
  const raw = params.get(PREFIX);
  if (raw === null) return null;
  const coin = params.get(PREFIX + "Coin") ?? "";
  const min = params.get(PREFIX + "Min") ?? "";
  return { target: readTarget(raw), filter: {
    coin: coin.length <= 512 ? coin : "", min: coin && min.length <= 40 ? min : "",
    flow: pick(FLOWS, params.get(PREFIX + "Flow"), "any"), proof: pick(PROOFS, params.get(PREFIX + "Proof"), "any"),
    services: params.get(PREFIX + "Services") !== "0", ties: params.get(PREFIX + "Ties") === "1",
  } };
}

const time = (ms: number | null) => ms === null ? null : new Date(ms).toISOString();
const share = (balance: bigint, supply: bigint) => supply > 0n ? (Number(balance * 1_000_000n / supply) / 10_000).toString() : null;

/** Every mapped wallet with its exact balance, group and first funder, as the engine answered. */
export function walletsCsv(links: CoinLinks, names: ReadonlyMap<string, string>, dev: string | null, units: LinkedUnits): string {
  const lines = links.holders.map((holder, index) => csvLine([
    String(index + 1), holder.address, names.get(holder.address) ?? null, holder.address === dev ? "yes" : null, holder.service?.name ?? null,
    holder.balance.toString(), units.decimals?.toString() ?? null, share(holder.balance, links.liveSupply),
    holder.cluster === null ? null : String(holder.cluster + 1), holder.funder?.address ?? null, holder.funder?.digest ?? null,
    time(links.timestampMs),
  ]));
  return csvLine(["Rank", "Wallet", "Name", "Developer", "Service", "Balance atoms", "Decimals", "Supply %", "Group", "First funder", "First funding transaction", "Read at UTC"]) + lines.join("");
}

/** Every listed payment behind a group or a weaker tie, and whether it joins wallets. */
export function linksCsv(links: CoinLinks): string {
  const line = (row: Flow, basis: string, joins: boolean) => csvLine([
    basis, joins ? "yes" : "no", row.kind, row.from, row.to, row.coinType, row.kind === "gas" || unsized(row) ? null : row.amount.toString(),
    links.coins.get(row.coinType)?.decimals?.toString() ?? null, String(row.count),
    time(row.first.timestampMs), row.first.digest, time(row.last.timestampMs), row.last.digest,
  ]);
  const groupOf = new Map(links.holders.map(holder => [holder.address, holder.cluster]));
  return csvLine(["Found in", "Joins a group", "Kind", "From", "To", "Coin type", "Amount atoms", "Decimals", "Transactions", "First UTC", "First transaction", "Latest UTC", "Latest transaction"])
    + links.links.map(row => line(row, "Group " + (Number(groupOf.get(row.from) ?? 0) + 1), true)).join("")
    + links.mediumGroups.flatMap(group => group.proofs.map(leg => line(transfer(leg), group.relation, false))).join("");
}
