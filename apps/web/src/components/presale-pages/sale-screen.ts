import { cappedFrom, fundingState, isCapped, listOnly, saleExact, tinySaleFunding, walletLimits } from "@blast/core/modules/presale/presentation.ts";
import type { SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";
import { NO_VALUE, NOT_OPEN_YET, opensAt } from "@blast/core/web/format.ts";
import { shortUtcDate } from "#web/components/blast-ui/date-label.ts";
import { launchChange, type LaunchChange } from "#web/components/social/bonding/sale-checks.ts";
import { NOT_FOR_ALL_YET, STOPPED } from "#web/components/social/commit/commit-button.ts";
import { saleMcaps } from "#web/components/social/commit/commit-view.ts";
import { unlockSpan } from "#web/components/social/commit/presale-rows.tsx";

import type { SaleAccess } from "./sale-access";

/*
 * The first screen of a presale that has not launched (Jose, 2026-12-25: "The line", "super minimalist and clean"). It
 * answers four things: can I buy and until when, at what market cap, where trading starts, and how full it is.
 */

export type SaleState =
  /** Not open yet. */
  | "soon"
  | "can_buy"
  /** Signed out of a sale any wallet may buy in. */
  | "anyone"
  /** The viewer has put in all their wallet may. */
  | "in"
  /** Only the allowlist may buy: the viewer is not on it, and it opens to everyone later or never does. */
  | "not_yet"
  | "never"
  /** The same two, signed out. */
  | "list_first"
  | "list_only"
  | "checking"
  | "unchecked"
  /** It stops at its target and has it, or it has ended with it: the creator launches next. */
  | "full"
  | "ended"
  /** Ended below its target by a read from before the end: a last buy may still be missing from it. */
  | "counting"
  /** Everyone gets their money back. */
  | "missed"
  | "cancelled";

/** Words, with a time that runs in them: "2h 51m left", "Opens in 3h". */
export type Words = string | Readonly<{ before: string; to: number; after: string; /** What is read out for them on a button, where a time would be read again at every tick. */ said?: string }>;

/** What the main button does: takes the amount, opens the sign-in, asks the list again or waits for its answer, or says why nobody can press it. */
export type SaleAction = Readonly<{ kind: "buy" }> | Readonly<{ kind: "sign_in" | "retry" | "waiting" | "blocked"; words: Words }>;

/** One buying stretch on the line. `go`: the viewer may buy in it, `off`: not in this one, `next`: it has not begun. */
type Stretch = Readonly<{ name: string | null; tone: "go" | "off" | "next" }>;

export type SaleLine = Readonly<{
  entryLabel: string;
  entry: string | null;
  launch: string | null;
  /** Where trading starts against what buyers pay. */
  gain: LaunchChange | null;
  stretches: readonly Stretch[];
  /** Only its allowlist may buy, so the stretches may have names: they keep a line of their own for every viewer. */
  names: boolean;
  /** Where the sale is: 0 when it opens, 1 when it has ended. */
  at: number;
  /** When a buyer's own coins come, for a sale that locks them. */
  lock: string | null;
}>;

export type SaleFill = Readonly<{
  text: string;
  percent: number;
  target: string;
  /** What happens to the money, its outcome last. */
  note: readonly [string, string] | null;
}>;

export type SaleScreen = Readonly<{
  state: SaleState;
  /** The state's one colour: green can buy, amber cannot, none when there is nothing to press. */
  tone: "go" | "wait" | "rest";
  title: string;
  sub: Words | null;
  /** The second line is why this viewer cannot buy. */
  warns: boolean;
  /** Null once nothing launches. */
  line: SaleLine | null;
  fill: SaleFill | null;
  /** What the viewer has in it while it is open: once it closes, their box says it. */
  own: string | null;
  /** Null when there is no button. */
  action: SaleAction | null;
}>;

export type SaleScreenInput = Readonly<{
  detail: SocialPresaleDetail;
  access: SaleAccess;
  /** False only once the visitor is known to be signed out. */
  signedIn: boolean;
  mine: SocialPresaleViewerEntry["mine"] | null;
}>;

/** The viewer's wallet has all it may put in: more would be refused. */
function atLimit({ detail, access, mine }: SaleScreenInput, nowMs: number): boolean {
  const { most, own } = walletLimits(detail, nowMs);
  const limit = own && access.kind === "listed" ? access.capAtoms : most?.atoms;
  // Not read yet, the wallet's own part counts as nothing, as in the buy form.
  return limit != null && mine != null && BigInt(mine.claim_wallet_commitment_atoms ?? "0") >= BigInt(limit);
}

/** What the viewer may do in a sale that takes money now. */
function buyerState(input: SaleScreenInput, nowMs: number): SaleState {
  const { access, signedIn } = input;
  switch (access.kind) {
    case "not_listed":
      return access.publicFrom === null ? "never" : "not_yet";
    case "signed_out":
      return access.publicFrom === null ? "list_only" : "list_first";
    case "checking":
      return "checking";
    case "unknown":
      return "unchecked";
    default:
      if (!signedIn) return "anyone";
      return atLimit(input, nowMs) ? "in" : "can_buy";
  }
}

/** It stops at its target, but its read does not say from when. */
const capUnread = (detail: SocialPresaleDetail) => detail.terms?.hard_cap === true && cappedFrom(detail) === null;

/** Whether the raise was read once nobody could buy any more. A read without a time counts as one. */
export const readAfterEnd = ({ presale, as_of }: SocialPresaleDetail) => presale.phase !== "open" || (as_of?.timestamp_ms ?? presale.end_ms) >= presale.end_ms;

export function saleState(input: SaleScreenInput, nowMs: number): SaleState {
  const { detail } = input;
  const { phase, relationship, open } = fundingState(detail, nowMs);
  const short = relationship === "below";
  if (phase === "cancelled") return short ? "missed" : "cancelled";
  if (phase === "pending") return "soon";
  // Nobody can take money out or put any in after the end, so a target missed then stays missed.
  if (!open) return short && phase === "closed" ? (readAfterEnd(detail) ? "missed" : "counting") : "ended";
  if (isCapped(detail, nowMs) && (relationship === "reached" || relationship === "oversubscribed")) return "full";
  // Only the cap ends a raise on its target to the last atom.
  if (capUnread(detail) && relationship === "reached") return "full";
  return buyerState(input, nowMs);
}

const MONEY_BACK = "All money goes back";
const blocked = (words: Words): SaleAction => ({ kind: "blocked", words });
const SIGN_IN: SaleAction = { kind: "sign_in", words: STOPPED.signIn };

/** What each state says, whatever the sale. `sub` and `action` are left out where the sale's own times are in them. */
const SAYS: Readonly<Record<SaleState, Readonly<{ tone: SaleScreen["tone"]; title: string; sub?: string; action?: SaleAction }>>> = {
  soon: { tone: "wait", title: "Opens soon" },
  can_buy: { tone: "go", title: "You can buy", action: { kind: "buy" } },
  anyone: { tone: "go", title: "Anyone can buy", action: SIGN_IN },
  in: { tone: "go", title: "You’re in", action: blocked(STOPPED.limit) },
  not_yet: { tone: "wait", title: "Not your turn yet", sub: STOPPED.notListed },
  never: { tone: "wait", title: "Allowlist only", sub: "You can buy if it launches", action: blocked(STOPPED.notListed) },
  list_first: { tone: "wait", title: "Allowlist first", action: SIGN_IN },
  list_only: { tone: "wait", title: "Allowlist only", action: SIGN_IN },
  // Never read: the size of an answer, drawn as a skeleton.
  checking: { tone: "rest", title: "You can buy", action: { kind: "waiting", words: STOPPED.checking } },
  unchecked: { tone: "wait", title: "Can’t check the allowlist", sub: "Nothing is wrong with your wallet", action: { kind: "retry", words: "Try again" } },
  full: { tone: "rest", title: "Full", action: blocked(STOPPED.full) },
  ended: { tone: "rest", title: "Launching soon" },
  counting: { tone: "rest", title: "Sale ended", sub: "Checking the final total" },
  missed: { tone: "rest", title: "Target missed", sub: MONEY_BACK },
  cancelled: { tone: "rest", title: "Sale cancelled", sub: MONEY_BACK },
};

/** Who may buy, before the sale opens. */
function whoCanBuy(access: SaleAccess): string | null {
  switch (access.kind) {
    case "open":
      return "For everyone";
    case "listed":
      return "You’re on the allowlist";
    case "not_listed":
      return STOPPED.notListed;
    case "signed_out":
      return access.publicFrom === null ? "Allowlist only" : "Allowlist first, then everyone";
    case "unknown":
      return "Can’t check the allowlist";
    case "checking":
      return null;
  }
}

/** The last day a sale may launch: its own time after the end, and it can only close early. Null when the read does not say. */
export function lastLaunchDay({ presale: { end_ms: end, ended_ms: ended }, terms }: SocialPresaleDetail): number | null {
  return terms?.launch_window_ms === undefined ? null : Math.min(end, ended ?? end) + terms.launch_window_ms;
}

/** A sale that has its target launches by its last day, or everyone may take their money back. */
function launchBy(full: boolean, detail: SocialPresaleDetail): string {
  const last = lastLaunchDay(detail);
  if (last === null) return `${full ? "Launches next. " : ""}If not, all money back`;
  return `${full ? "Launches by" : "By"} ${shortUtcDate(new Date(last))}, or all money back`;
}

const opensToAll = (at: number): Words => ({ before: "Opens to everyone in ", to: at, after: "", said: NOT_FOR_ALL_YET });
/** When a sale opens to everyone, for a viewer its allowlist keeps out until then. */
const publicFrom = (access: SaleAccess): number | null => (access.kind === "not_listed" || access.kind === "signed_out" ? access.publicFrom : null);

function subOf(state: SaleState, { detail, access }: SaleScreenInput): Words | null {
  const said = SAYS[state].sub;
  if (said !== undefined) return said;
  if (state === "soon") return whoCanBuy(access);
  if (state === "full" || state === "ended") return launchBy(state === "full", detail);
  const opens = publicFrom(access);
  if (state === "list_first" && opens !== null) return opensToAll(opens);
  return state === "checking" ? null : { before: "", to: detail.presale.end_ms, after: " left" };
}

/** The main button. Before a sale opens to this viewer, the time it does. */
function actionOf(state: SaleState, { detail: { presale }, access }: SaleScreenInput): SaleAction | null {
  if (state !== "soon" && state !== "not_yet") return SAYS[state].action ?? null;
  if (access.kind === "not_listed") return blocked(access.publicFrom === null ? STOPPED.notListed : opensToAll(access.publicFrom));
  const opens = opensAt(presale.start_ms);
  return blocked(opens === null ? NOT_OPEN_YET : { before: "Opens in ", to: opens, after: "" });
}

/** When a buyer's own coins come: a lock starts at each buyer's own claim, so it has a length and no date. */
function lockText(vesting: NonNullable<SocialPresaleDetail["terms"]>["buyer_vesting"]): string | null {
  if (vesting === null) return null;
  if (vesting === undefined) return "Your coins: lock unknown";
  return `Your coins: ${unlockSpan(vesting)} after you claim`;
}

/** Nobody buys any more, and it has not failed. */
const isOver = (state: SaleState) => state === "full" || state === "ended" || state === "counting";

/** The stretch only the allowlist may buy in, drawn for a viewer it keeps out, and the one for everyone after it. */
function stretchesOf(tone: SaleScreen["tone"], state: SaleState, access: SaleAccess): readonly Stretch[] {
  if (isOver(state)) return [{ name: null, tone: "off" }];
  if (access.kind !== "not_listed" && access.kind !== "signed_out") return [{ name: null, tone: tone === "go" ? "go" : "next" }];
  const list: Stretch = { name: "Allowlist", tone: "off" };
  return access.publicFrom === null ? [list] : [list, { name: "Everyone", tone: "next" }];
}

const share = (from: number, to: number, now: number) => (to > from ? Math.max(0, Math.min(1, (now - from) / (to - from))) : 1);

/** How far the sale is. Each of two stretches takes half the line, so a short one can be read too. */
function placeOf(state: SaleState, { detail: { presale }, access }: SaleScreenInput, nowMs: number): number {
  if (state === "soon") return 0;
  if (isOver(state)) return 1;
  const middle = publicFrom(access);
  return middle === null ? share(presale.start_ms, presale.end_ms, nowMs) : share(presale.start_ms, middle, nowMs) / 2;
}

/** `23 of every 100`: the part of a payment made now that stays in, when the raise is past its target. */
function stays({ raised_atoms: raised, target_atoms: target }: SocialPresaleDetail["presale"]): Readonly<{ stays: string; back: string }> {
  const whole = Number((BigInt(target) * 100n) / BigInt(raised));
  return whole === 0 ? { stays: "Under 1", back: "over 99" } : { stays: String(whole), back: String(100 - whole) };
}

function fillNote(state: SaleState, detail: SocialPresaleDetail, relationship: ReturnType<typeof fundingState>["relationship"]): SaleFill["note"] {
  if (state === "missed" || state === "cancelled" || state === "full") return null;
  if (relationship === "below") return ["Not full by the end:", "all your money back"];
  // A sale whose read does not say whether, or from when, it stops at its target promises nothing about the rest.
  if (detail.terms?.hard_cap == null || capUnread(detail)) return null;
  if (relationship === "reached") return state === "ended" ? null : ["Full now:", "part of new money comes back"];
  const part = stays(detail.presale);
  return state === "ended"
    ? [`${part.stays} of every 100 got in,`, `${part.back} comes back`]
    : [`${part.stays} of every 100 gets in now,`, `${part.back} comes back`];
}

/** `4.3× full` from a tenth over, a whole percent before it: cut, so it never says 100% of a target it missed. */
function fillText({ raised_atoms, target_atoms }: SocialPresaleDetail["presale"]): string {
  const raised = BigInt(raised_atoms), target = BigInt(target_atoms);
  const tenths = (raised * 10n) / target, percent = (raised * 100n) / target;
  if (tenths > 10n) return `${tenths / 10n}.${tenths % 10n}× full`;
  if (percent === 0n && raised > 0n) return "<1% full";
  return `${percent === 100n && raised > target ? ">" : ""}${percent}% full`;
}

function fillOf(state: SaleState, detail: SocialPresaleDetail, nowMs: number): SaleFill | null {
  const { presale } = detail;
  const { relationship, progress } = fundingState(detail, nowMs);
  const target = tinySaleFunding(presale)?.target ?? saleExact(presale, presale.target_usd, presale.target_atoms);
  if (relationship === "unknown" || target === NO_VALUE) return null;
  return { text: fillText(presale), percent: progress, target, note: fillNote(state, detail, relationship) };
}

function ownText(state: SaleState, { detail: { presale }, mine }: SaleScreenInput): string | null {
  if (!mine || (state !== "can_buy" && state !== "in" && state !== "full")) return null;
  return BigInt(mine.commitment_atoms) > 0n ? saleExact(presale, mine.commitment_usd, mine.commitment_atoms) : null;
}

const ANYONE: SaleAccess = { kind: "open", range: null, tokens: null, afterList: true };

export function saleScreen(given: SaleScreenInput, nowMs: number): SaleScreen {
  const { detail } = given;
  // A sale that lets everyone in from its first moment keeps nobody out, list or not.
  const opens = publicFrom(given.access);
  const access = opens !== null && opens <= detail.presale.start_ms ? ANYONE : given.access;
  const input = { ...given, access };
  const state = saleState(input, nowMs);
  const { tone, title } = SAYS[state];
  const sub = subOf(state, input);
  const launches = state !== "missed" && state !== "cancelled";
  const buying = !isOver(state);
  return {
    state, tone, sub,
    title: state === "soon" && opensAt(detail.presale.start_ms) === null ? NOT_OPEN_YET : title,
    warns: sub === STOPPED.notListed,
    line: launches ? {
      entryLabel: buying ? "Market cap you buy at" : "Presale market cap",
      ...saleMcaps(detail),
      gain: launchChange(detail.terms),
      stretches: stretchesOf(tone, state, access),
      names: access !== ANYONE && buying && listOnly(detail, nowMs),
      at: placeOf(state, input, nowMs),
      lock: detail.terms ? lockText(detail.terms.buyer_vesting) : null,
    } : null,
    fill: fillOf(state, detail, nowMs),
    own: ownText(state, input),
    action: actionOf(state, input),
  };
}
