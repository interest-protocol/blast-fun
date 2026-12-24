import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { groupActivityRequestSchema, type GroupActivity, type GroupActivityRequest, type GroupEvent } from "@blast/core/web/contracts/group-activity.ts";

export type Visit = Readonly<{ checkpoint: string; groups: string[][] }>;
export type NextRead = Pick<GroupActivityRequest, "after_checkpoint" | "before">;

export function visitOf(links: Pick<CoinLinks, "clusters" | "checkpoint">): Visit {
  const groups = links.clusters.map(({ members }) => [...members].sort()).sort((a, b) => a[0]!.localeCompare(b[0]!));
  return { checkpoint: String(links.checkpoint), groups };
}

const DAY_MS = 86_400_000;
/** Four windows of the activity read. A day held 358,600 checkpoints when measured on 2026-12-22, and nothing fixes that rate. */
const DAY_CHECKPOINTS = 400_000;
/** The furthest back a known payment may set the start: two windows more. */
const REACH = 600_000;

type DayLinks = Pick<CoinLinks, "clusters" | "checkpoint" | "timestampMs" | "holders" | "links" | "inflows" | "mediumGroups">;

/** Every place in this answer where a checkpoint and its time are known together. */
function datedCheckpoints({ holders, links, inflows, mediumGroups }: DayLinks) {
  return [...holders.flatMap(({ funder }) => funder ?? []), ...[...links, ...inflows].flatMap(({ first, last }) => [first, last]),
    ...mediumGroups.flatMap(({ proofs }) => proofs)];
}

/** Today's groups over the last 24 hours. The read starts at a payment known to be older, so it reaches a full day. Without
 * one near enough it starts a usual day back: `exact` is false, and only an older event in the read can show it got there. */
export function dayOf(links: DayLinks): { previous: Visit; since: number; exact: boolean } {
  const since = links.timestampMs - DAY_MS;
  const older = datedCheckpoints(links).filter(({ timestampMs }) => timestampMs !== null && timestampMs <= since)
    .reduce((latest, { checkpoint }) => Math.max(latest, checkpoint - 1), 0);
  const exact = older > 0 && links.checkpoint - older <= REACH;
  const start = exact ? older : Math.max(0, links.checkpoint - DAY_CHECKPOINTS);
  return { previous: { ...visitOf(links), checkpoint: String(start) }, since, exact };
}

/** A group number is only a display label. Preserve the prior member sets, even after exits. */
export function parseVisit(raw: string | null): Visit | null {
  if (!raw || raw.length > 18_000) return null;
  try {
    const value = JSON.parse(raw) as Visit;
    if (!Array.isArray(value.groups) || value.groups.length > 100 || value.groups.some(g => !Array.isArray(g) || g.length < 2)) return null;
    const valid = groupActivityRequestSchema.safeParse({
      after_checkpoint: value.checkpoint, map_checkpoint: value.checkpoint, wallets: value.groups.flat(),
    });
    return valid.success ? value : null;
  } catch {
    return null;
  }
}

export function sameVisit(a: Visit, b: Visit) {
  return a.checkpoint === b.checkpoint && JSON.stringify(a.groups) === JSON.stringify(b.groups);
}

type VisitSnapshot = Readonly<{ baseline: Visit | false | null; saved: boolean | null }>;

/** One mounted map owns one frozen baseline. Only subscribe touches storage on
 * startup, so SSR and React's repeated renders never read or seed a visit. */
export function createVisitStore(target: Visit, device: { read(): string | null; write(value: string): boolean }) {
  const listeners = new Set<() => void>();
  let snapshot: VisitSnapshot | undefined;
  const serialized = JSON.stringify(target);
  return {
    target,
    snapshot: () => snapshot,
    subscribe(change: () => void) {
      if (!snapshot) {
        let baseline: Visit | null | false = parseVisit(device.read());
        if (!baseline && target.groups.length) baseline = device.write(serialized) ? target : false;
        snapshot = { baseline, saved: null };
        change();
      }
      listeners.add(change);
      return () => { listeners.delete(change); };
    },
    save() {
      if (!snapshot?.baseline || snapshot.saved !== null) return;
      const stored = parseVisit(device.read());
      if (stored && sameVisit(stored, snapshot.baseline) && !sameVisit(stored, target)) device.write(serialized);
      snapshot = { baseline: snapshot.baseline, saved: device.read() === serialized };
      listeners.forEach(change => change());
    },
  };
}

function belongs(event: GroupEvent, members: Set<string>) {
  if ("wallet" in event) return members.has(event.wallet);
  return members.has(event.from) === (event.kind !== "transfer_in")
    && members.has(event.to) === (event.kind !== "transfer_out");
}

export function matchesRead(page: GroupActivity, coin: string, request: GroupActivityRequest) {
  if (page.coin_type !== coin || page.after_checkpoint !== request.after_checkpoint ||
    page.map_checkpoint !== request.map_checkpoint || page.next === request.before) return false;
  if (page.status !== "covered") return !page.events.length && !page.next;
  if (!page.first_checkpoint || !page.through_checkpoint) return false;
  const first = BigInt(page.first_checkpoint);
  const end = BigInt(page.through_checkpoint);
  if (first <= BigInt(request.after_checkpoint) || end < first || end > BigInt(request.map_checkpoint)) return false;
  if (first > BigInt(request.after_checkpoint) + 1n && !page.gaps.includes("early_history")) return false;
  const members = new Set(request.wallets);
  return page.events.every(event => BigInt(event.checkpoint) >= first && BigInt(event.checkpoint) <= end &&
    BigInt(event.timestamp_ms) <= 8_640_000_000_000_000n && belongs(event, members));
}

export function nextRead(page: GroupActivity): NextRead | undefined {
  if (page.status !== "covered" || !page.through_checkpoint) return undefined;
  if (page.next) return { after_checkpoint: page.after_checkpoint, before: page.next };
  if (page.gaps.includes("window_limit") && BigInt(page.through_checkpoint) < BigInt(page.map_checkpoint))
    return { after_checkpoint: page.through_checkpoint };
  return undefined;
}

function follows(page: GroupActivity, prior: GroupActivity | undefined, target: Visit, after: string) {
  if (page.status !== "covered" || page.map_checkpoint !== target.checkpoint || page.after_checkpoint !== after) return false;
  return !prior?.next || (page.through_checkpoint === prior.through_checkpoint && page.first_checkpoint === prior.first_checkpoint);
}

function checkWindows(pages: readonly GroupActivity[], previous: Visit, target: Visit) {
  const seen = new Set<string>();
  let after = previous.checkpoint;
  let prior: GroupActivity | undefined;
  for (const page of pages) {
    if (!follows(page, prior, target, after)) return false;
    if (page.next && seen.has(page.next)) return false;
    if (page.next) seen.add(page.next);
    else if (page.through_checkpoint) after = page.through_checkpoint;
    prior = page;
  }
  return true;
}

// All event fields are scalars. Property order can change during parsing.
function sameEvent(a: Record<string, unknown>, b: Record<string, unknown>) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}

function remainingGaps(pages: readonly GroupActivity[]) {
  // A later window can catch up with the map but cannot repair missing history.
  const gaps = pages.flatMap((page, i) => page.gaps.filter(gap =>
    gap !== "window_limit" && (!gap.endsWith("_lag") || i === pages.length - 1)));
  return [...new Set(gaps)];
}

/** Each event once. Two answers that disagree about one make the report inconsistent. `reached`: the read went past `since`. */
function eventsSince(pages: readonly GroupActivity[], since: number) {
  const events = new Map<string, GroupEvent>();
  let consistent = true;
  let reached = false;
  for (const e of pages.flatMap(page => page.events)) {
    if (Number(e.timestamp_ms) < since) {
      reached = true;
      continue;
    }
    const earlier = events.get(e.id);
    if (earlier && !sameEvent(earlier, e)) consistent = false;
    events.set(e.id, e);
  }
  return { events: [...events.values()], consistent, reached };
}

export type VisitReport = ReturnType<typeof reportVisit>;

export function reportVisit(pages: readonly GroupActivity[], previous: Visit, target: Visit, since = 0) {
  const read = eventsSince(pages, since);
  const consistent = checkWindows(pages, previous, target) && read.consistent;
  const last = pages.at(-1);
  const gaps = remainingGaps(pages);
  const complete = consistent && gaps.length === 0 && last?.status === "covered" &&
    last.next === null && last.through_checkpoint === target.checkpoint && !last.gaps.includes("window_limit");
  const totals = { trade_buy: 0n, trade_sell: 0n, transfer_in: 0n, transfer_out: 0n, transfer_internal: 0n };
  const participants = new Map<GroupEvent["kind"], Set<string>>();
  for (const event of read.events) {
    totals[event.kind] += BigInt(event.coin_atoms);
    const actors = participants.get(event.kind) ?? new Set<string>();
    if ("wallet" in event) actors.add(event.wallet);
    else actors.add(event.kind === "transfer_in" ? event.to : event.from);
    participants.set(event.kind, actors);
  }
  const gross = read.events.some(e => "settlement" in e && e.settlement === "gross");
  return { gross, participants, reached: read.reached, events: [...read.events].sort((a, b) => Number(b.timestamp_ms) - Number(a.timestamp_ms)), count: new Set(read.events.map(e => e.digest)).size, gaps, complete, consistent, totals };
}
