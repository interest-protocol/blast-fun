import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder, LinkInflow, LinkLeg, LinkProof, MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";
import { isBurnAddress } from "@blast/core/lib/sui/burn-address.ts";
import { reciprocalPairs } from "./wallet-connections.ts";

export type Depth = "0" | "1";
export type Layers = Readonly<{ funding: Depth; sent: Depth }>;
export const DEFAULT_LAYERS: Layers = { funding: "1", sent: "0" };
export const WALLET_LAYERS: Layers = { funding: "1", sent: "1" };
export type Flow = HolderLink & { observed?: boolean; firstFunding?: bigint };
export type Tier = -1 | 0 | 1;
type Shared = Readonly<{ address: string; tier: Tier }>;
export type Trail = ReturnType<typeof walletTrail>;

export function transfer(leg: LinkLeg): Flow {
  return { kind: "transfer", from: leg.from, to: leg.to, coinType: leg.coinType, amount: leg.amount, count: 1, first: leg, last: leg };
}

/** A holder's first SUI, as a payment. */
export function firstFunds({ address, funder }: LinkedHolder): Flow[] {
  if (!funder) return [];
  const proof: LinkProof = { digest: funder.digest, checkpoint: funder.checkpoint, txSlot: null, timestampMs: funder.timestampMs };
  return [{ kind: "funded", from: funder.address, to: address, amount: funder.amount, coinType: funder.coinType, count: 1, first: proof, last: proof }];
}

/** This coin arriving from outside the map, as a payment. */
export function arrival(row: LinkInflow, coin: string): Flow {
  return { ...row, kind: "transfer", coinType: coin };
}

function excludedWallets(links: CoinLinks) {
  const excluded = new Set<string>();
  for (const holder of links.holders) {
    if (holder.service) excluded.add(holder.address);
    if (holder.funder?.service) excluded.add(holder.funder.address);
  }
  for (const row of links.inflows) if (row.fromService) excluded.add(row.from);
  return excluded;
}

type Book = Readonly<{ rows: readonly Flow[]; places: ReadonlyMap<string, readonly number[]> }>;
/** Payments by wallet, so a row reads the payments of its own wallets and never every one. */
function book(rows: readonly Flow[]): Book {
  const places = new Map<string, number[]>();
  for (const [place, { from, to }] of rows.entries()) for (const address of [from, to]) {
    const seen = places.get(address);
    if (seen) seen.push(place);
    else places.set(address, [place]);
  }
  return { rows, places };
}

/** What these wallets paid or were paid, in the answer's order. */
function paymentsOf({ rows, places }: Book, wallets: Iterable<string>) {
  const found = new Set<number>();
  for (const address of wallets) for (const place of places.get(address) ?? []) found.add(place);
  return [...found].sort((a, b) => a - b).map(place => rows[place]!);
}

/** Every payment one answer lists. The lists ask once per row, so each answer is read once. */
const listed = new WeakMap<CoinLinks, Readonly<{ excluded: Set<string>; known: Book; funding: ReadonlyMap<string, bigint> }>>();
function listedPayments(links: CoinLinks) {
  let answer = listed.get(links);
  if (!answer) {
    const excluded = excludedWallets(links);
    answer = {
      excluded, known: book(payments(mapTransfers(links), excluded)),
      funding: new Map(links.holders.flatMap(firstFunds).map(row => [flowKey(row), row.amount])),
    };
    listed.set(links, answer);
  }
  return answer;
}

/** Whether this answer alone names a wallet: a mapped one, or one that paid or was paid by them. */
export function namesWallet(links: CoinLinks, address: string) {
  return links.holders.some(holder => holder.address === address) || listedPayments(links).known.places.has(address);
}

/** A group's or tie's payment, marked when it was also the receiver's first funding, as the wallet's own trail reads it. */
export function withFunding(links: CoinLinks, row: Flow): Flow {
  const firstFunding = sends(row) ? listedPayments(links).funding.get(flowKey(row)) : undefined;
  return firstFunding === undefined ? row : { ...row, firstFunding };
}

export function mapTransfers(links: CoinLinks): Flow[] {
  return [
    ...links.links, ...links.holders.flatMap(firstFunds),
    ...links.mediumGroups.flatMap(group => group.proofs.map(transfer)), ...links.inflows.map(row => arrival(row, links.coin)),
  ];
}

export function flowKey(row: Flow) {
  const at = row.first;
  return [row.from, row.to, row.coinType, at.digest ?? [at.checkpoint, at.txSlot].join("/")].join("|");
}

function payments(rows: readonly Flow[], excluded: Set<string>) {
  const seen = new Map<string, Flow>();
  for (const row of rows) {
    if (row.from === row.to || excluded.has(row.from) || excluded.has(row.to) || isBurnAddress(row.from) || isBurnAddress(row.to)) continue;
    const key = flowKey(row);
    const previous = seen.get(key);
    const aggregate = previous && previous.count > row.count ? previous : row;
    const funding = [previous, row].find(item => item?.kind === "funded");
    if (funding && aggregate.count > 1) seen.set(key, { ...aggregate, firstFunding: funding.amount });
    else if (funding) seen.set(key, funding);
    else seen.set(key, previous?.firstFunding !== undefined ? previous : aggregate);
  }
  return [...seen.values()];
}

function funded(row: Flow) {
  return row.kind === "funded" || row.firstFunding !== undefined;
}

export function sends(row: Flow) {
  return row.kind === "transfer" || row.kind === "asset_transfer" || row.kind === "funded";
}

/** Expand only the selected roots. Opening another wallet starts a new direct view. */
function directLinks(tiers: Map<string, Tier>, roots: Set<string>, rows: readonly Flow[], upstream: boolean, depth: Depth) {
  const direct = new Set<string>();
  if (depth === "0") return direct;
  for (const row of rows) {
    if (upstream ? !funded(row) || !roots.has(row.to) : !sends(row) || !roots.has(row.from)) continue;
    const address = upstream ? row.from : row.to;
    if (roots.has(address)) continue;
    direct.add(address);
    if (!tiers.has(address)) tiers.set(address, upstream ? -1 : 1);
  }
  return direct;
}

/** The wallet outside the top holders that a tie runs through, above them when it paid and below when they paid it.
 * It can hold nothing now, so the holder list alone never shows it. */
export function sharedWallet(group: HolderCluster | MediumGroup | null): Shared | undefined {
  if (!group || !("relation" in group) || !group.via || group.members.includes(group.via)) return;
  return { address: group.via, tier: group.relation === "sent_to" || group.relation === "pass_through" ? 1 : -1 };
}

/** Tiers expand a view, never the reader's ownership or Bundle classifications. */
export function walletTrail(links: CoinLinks, base: readonly string[], layers: Layers, extra: readonly Flow[] = [], shared?: Shared) {
  const { excluded, known } = listedPayments(links);
  const roots = [...new Set(base)].filter(address => !excluded.has(address) && !isBurnAddress(address));
  const all = extra.length ? book(payments([...known.rows, ...extra], excluded)) : known;
  const tiers = new Map<string, Tier>(roots.map(address => [address, 0]));
  if (shared && !excluded.has(shared.address) && !isBurnAddress(shared.address)) tiers.set(shared.address, shared.tier);
  const selected = new Set(roots);
  const rows = paymentsOf(all, roots);
  const funders = directLinks(tiers, selected, rows, true, layers.funding);
  const recipients = directLinks(tiers, selected, rows, false, layers.sent);
  const visible = paymentsOf(all, tiers.keys()).filter(row => tiers.has(row.from) && tiers.has(row.to));
  return { tiers, funders, recipients, members: [...tiers.keys()], rows: visible, shared: shared?.address };
}

export function trailBalances(links: CoinLinks, members: readonly string[], reads: ReadonlyMap<string, bigint>) {
  const mapped = new Map(links.holders.map(holder => [holder.address, holder.balance]));
  const balances = new Map<string, bigint>();
  let balance = 0n;
  for (const address of new Set(members)) {
    const value = mapped.get(address) ?? reads.get(address);
    if (value === undefined) continue;
    balances.set(address, value);
    balance += value;
  }
  return { balances, balance, missing: members.length - balances.size };
}

/** A group's or tie's own wallets and the payments among them: what its row, its chip on the map and the headline
 * all count, so the rows add up to the headline. Its funders and recipients join when it opens. */
export function ownTrail(links: CoinLinks, group: HolderCluster | MediumGroup) {
  return walletTrail(links, group.members, { funding: "0", sent: "0" }, [], sharedWallet(group));
}

/** What the open wallet or the group's own wallets hold: the sum its row, its chip on the map and the headline show. */
export function ownHoldings(view: Trail & { balances: ReadonlyMap<string, bigint> }) {
  const own = view.members.filter(address => view.tiers.get(address) === 0);
  let balance = 0n;
  for (const address of own) {
    const value = view.balances.get(address);
    if (value === undefined) return undefined;
    balance += value;
  }
  return own.length ? balance : undefined;
}

/** This filter changes presentation only. The full direct set still owns the balance total. */
export function keyWallets(view: Trail & { balances: ReadonlyMap<string, bigint> }, dev: string | null) {
  const both = reciprocalPairs(view.rows);
  const mutual = new Set<string>();
  for (const row of view.rows) {
    if (!both(row)) continue;
    if (view.tiers.get(row.from) === 0) mutual.add(row.to);
    if (view.tiers.get(row.to) === 0) mutual.add(row.from);
  }
  const members = view.members.filter(address => view.tiers.get(address) !== 1 || address === dev ||
    mutual.has(address) || (view.balances.get(address) ?? 0n) > 0n);
  const visible = new Set(members);
  const rows = view.rows.filter(row => visible.has(row.from) && visible.has(row.to));
  return { members, rows };
}

/** Outer wallets stand in the order of the wallet they paid or were paid by, so their lines do not cross. */
function outerPlaces(rows: readonly Flow[], middle: readonly string[], tiers: Trail["tiers"]) {
  const beside = new Map<string, number>();
  for (const [outer, inner] of rows.flatMap(({ from, to }) => [[from, to], [to, from]] as const)) {
    const at = middle.indexOf(inner);
    if (at >= 0 && tiers.get(outer)) beside.set(outer, Math.min(at, beside.get(outer) ?? at));
  }
  return beside;
}

/** Order only the rendered rows. Keep query order and the full balance set stable.
 * Within a group, show senders before their recipients. Cycles retain input order. */
export function flowOrder({ members, tiers, rows }: Pick<Trail, "members" | "tiers" | "rows">) {
  const roots = members.filter(address => tiers.get(address) === 0);
  const incoming = new Map(roots.map(address => [address, 0]));
  const outgoing = new Map<string, string[]>();
  for (const row of rows) {
    if (!sends(row) || !incoming.has(row.from) || !incoming.has(row.to)) continue;
    const targets = outgoing.get(row.from) ?? [];
    targets.push(row.to);
    outgoing.set(row.from, targets);
    incoming.set(row.to, incoming.get(row.to)! + 1);
  }
  const queue = roots.filter(address => !incoming.get(address));
  for (const address of queue) {
    incoming.delete(address);
    for (const to of outgoing.get(address) ?? []) {
      const remaining = incoming.get(to)! - 1;
      incoming.set(to, remaining);
      if (!remaining) queue.push(to);
    }
  }
  const middle = [...queue, ...incoming.keys()];
  const beside = outerPlaces(rows, middle, tiers);
  const side = (tier: Tier) => members.filter(address => tiers.get(address) === tier)
    .sort((a, b) => (beside.get(a) ?? middle.length) - (beside.get(b) ?? middle.length));
  const ordered = [...side(-1), ...middle, ...side(1)];
  const rank = new Map(ordered.map((address, i) => [address, i]));
  return { members: ordered, rows: [...rows].sort((a, b) => rank.get(a.from)! - rank.get(b.from)!) };
}

/** A pair can have several receipts in different assets. Never present one as the whole amount. */
export function pairAmount(rows: readonly Flow[], row: Flow, format: (payment: Flow) => string) {
  if (rows.some(other => other !== row && other.from === row.from && other.to === row.to && sends(other))) return "Multiple";
  if (row.firstFunding !== undefined) return format({ ...row, amount: row.firstFunding });
  return row.count > 1 ? "Multiple" : format(row);
}
