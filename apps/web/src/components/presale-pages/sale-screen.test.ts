import assert from "node:assert/strict";
import test from "node:test";

import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { FIXTURE_NOW as NOW, fixtureDetail, fixtureViewerEntry } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { saleAccess, type SaleAccessReads } from "./sale-access.ts";
import { saleScreen, type SaleScreen } from "./sale-screen.ts";

/*
 * The five cases of the approved design (Jose, 2026-12-25), and every state between them. Meridian raises 250,000 USDC,
 * is 73% full, began 42 hours ago and ends in 6h 12m 41s; its pool opens 12.5% over what backers pay.
 */
const HOUR = 3_600_000, DAY = 24 * HOUR;
const base = fixtureDetail("mrdn");
const START = base.presale.start_ms, END = base.presale.end_ms;
type Terms = NonNullable<SocialPresaleDetail["terms"]>;
const sale = (presale: Partial<SocialPresaleDetail["presale"]> = {}, terms: Partial<Terms> = {}): SocialPresaleDetail => ({
  ...base, presale: { ...base.presale, ...presale }, terms: { ...base.terms!, buyer_vesting: null, ...terms },
});
const list = (terms: Partial<Terms> = {}, presale: Partial<SocialPresaleDetail["presale"]> = {}) =>
  sale({ allowlisted: true, ...presale }, { eligibility: { kind: "allowlisted", wallets: 10_001 }, ...terms });
/** The allowlist buys first, and everyone from two hours from now. */
const OPENS = NOW + 2 * HOUR;
const listFirst = (presale?: Partial<SocialPresaleDetail["presale"]>) => list({ public_buy: { from_ms: OPENS, min_atoms: "10000000", hard_cap_from_ms: null } }, presale);

const WALLET = `0x${"ab12".repeat(16)}`;
const OUT: SaleAccessReads = { viewer: "signed_out", wallet: undefined, leaf: undefined };
const NOT_LISTED: SaleAccessReads = { viewer: "signed_in", wallet: WALLET, leaf: { status: "refused", code: "not_eligible", retryAfterSeconds: null } };
const LISTED: SaleAccessReads = { viewer: "signed_in", wallet: WALLET, leaf: { status: "ok", httpStatus: 200, body: { index: "3", wallet_cap: "500000000", proof: [] } } };

function screen(detail: SocialPresaleDetail, reads: SaleAccessReads = NOT_LISTED, { now = NOW, committed = "0" } = {}): SaleScreen {
  const mine = { ...fixtureViewerEntry("mrdn").mine!, claim_wallet_commitment_atoms: committed };
  return saleScreen({ detail, access: saleAccess(detail, reads, now), signedIn: reads.viewer !== "signed_out", mine }, now);
}
/** What a visitor reads and may press: the big words, the line under them, the button. */
const says = ({ state, tone, title, sub, action }: SaleScreen) => [state, tone, title, sub, action && ("words" in action ? action.words : action.kind)];
const left = { before: "", to: END, after: " left" };
const toAll = { before: "Opens to everyone in ", to: OPENS, after: "", said: "Not open to everyone yet" };
const HARD_CAP: Partial<Terms> = { hard_cap: true, hard_cap_from_ms: START };
const full = { raised_atoms: base.presale.target_atoms };

test("a sale open to everyone from the start: one stretch, and the time left", () => {
  const shown = screen(sale());
  assert.deepEqual(says(shown), ["can_buy", "go", "You can buy", left, "buy"]);
  const { at, ...line } = shown.line!;
  assert.deepEqual(line, { entryLabel: "Market cap you buy at", entry: "$556K", launch: "$625K", gain: line.gain, stretches: [{ name: null, tone: "go" }], names: false, lock: null });
  assert.equal(at.toFixed(2), "0.87", "42 of 48.2 hours");
  assert.deepEqual(shown.fill, { text: "73% full", percent: 73.68, target: "250,000 USDC", note: ["Not full by the end:", "all your money back"] });
  assert.deepEqual(says(screen(sale(), OUT)), ["anyone", "go", "Anyone can buy", left, "Sign in to buy"]);
});

test("the allowlist first: who is not on it waits for everyone's turn, and the page turns by its clock", () => {
  const waits = screen(listFirst());
  assert.deepEqual(says(waits), ["not_yet", "wait", "Not your turn yet", "You’re not on the allowlist", toAll]);
  assert.equal(waits.warns, true);
  assert.deepEqual(waits.line?.stretches, [{ name: "Allowlist", tone: "off" }, { name: "Everyone", tone: "next" }]);
  assert.ok(waits.line!.at > 0.45 && waits.line!.at < 0.5, "in the first half until the second stretch begins");
  assert.deepEqual(says(screen(listFirst(), OUT)), ["list_first", "wait", "Allowlist first", toAll, "Sign in to buy"]);
  // On the list the sale is one stretch: the viewer may buy in all of it.
  const listed = screen(listFirst(), LISTED);
  assert.deepEqual([says(listed), listed.line?.stretches], [["can_buy", "go", "You can buy", left, "buy"], [{ name: null, tone: "go" }]]);
  assert.deepEqual([waits.line?.names, listed.line?.names], [true, true], "the names keep their line for every viewer, so nothing moves once the list is read");
  const turned = screen(listFirst(), NOT_LISTED, { now: OPENS });
  assert.deepEqual([says(turned), turned.line?.stretches], [["can_buy", "go", "You can buy", left, "buy"], [{ name: null, tone: "go" }]]);
});

test("the allowlist only: never the viewer's turn, so the page says when they can buy instead", () => {
  const never = screen(list());
  assert.deepEqual(says(never), ["never", "wait", "Allowlist only", "You can buy if it launches", "You’re not on the allowlist"]);
  assert.deepEqual(never.line?.stretches, [{ name: "Allowlist", tone: "off" }]);
  assert.deepEqual(says(screen(list(), OUT)), ["list_only", "wait", "Allowlist only", left, "Sign in to buy"]);
});

test("a list that is still read or could not be read is never told as not listed", () => {
  const { state, sub, action } = screen(list(), { viewer: "signed_in", wallet: WALLET, leaf: undefined });
  assert.deepEqual([state, sub, action], ["checking", null, { kind: "waiting", words: "Checking the allowlist" }]);
  assert.deepEqual(says(screen(list(), { viewer: "signed_in", wallet: WALLET, leaf: { status: "error" } })), ["unchecked", "wait", "Can’t check the allowlist", "Nothing is wrong with your wallet", "Try again"]);
});

test("a wallet with all it may put in is in, by the limit of its phase", () => {
  const most = base.presale.wallet_cap_atoms!;
  assert.deepEqual(says(screen(sale(), NOT_LISTED, { committed: most })), ["in", "go", "You’re in", left, "Wallet limit reached"]);
  assert.equal(screen(sale(), NOT_LISTED, { committed: String(BigInt(most) - 1n) }).state, "can_buy");
  assert.equal(screen(list(), LISTED, { committed: "500000000" }).state, "in", "a listed wallet by its own limit");
  assert.equal(screen(list({ eligible_uncapped_from_ms: NOW }), LISTED, { committed: "500000000" }).state, "can_buy", "the limits have lifted");
});

test("before it opens the button is the time it opens to this viewer", () => {
  const opens = NOW + 3 * HOUR;
  const soon = { phase: "pending" as const, start_ms: opens, end_ms: opens + 2 * DAY, raised_atoms: "0" };
  const opensIn = { before: "Opens in ", to: opens, after: "" };
  const open = screen(sale(soon));
  assert.deepEqual([says(open), open.line?.at, open.line?.stretches, open.fill?.text], [["soon", "wait", "Opens soon", "For everyone", opensIn], 0, [{ name: null, tone: "next" }], "0% full"]);
  assert.deepEqual(says(screen(list({}, soon), LISTED)), ["soon", "wait", "Opens soon", "You’re on the allowlist", opensIn]);
  assert.deepEqual(says(screen(list({}, soon))), ["soon", "wait", "Opens soon", "You’re not on the allowlist", "You’re not on the allowlist"]);
  const later = opens + DAY;
  const first = list({ public_buy: { from_ms: later, min_atoms: "1", hard_cap_from_ms: null } }, soon);
  assert.deepEqual(says(screen(first)), ["soon", "wait", "Opens soon", "You’re not on the allowlist", { ...toAll, to: later }]);
  assert.deepEqual(says(screen(first, OUT)), ["soon", "wait", "Opens soon", "Allowlist first, then everyone", opensIn]);
  // Everyone from its first moment: the list keeps nobody out.
  assert.equal(screen(list({ public_buy: { from_ms: opens, min_atoms: "1", hard_cap_from_ms: null } }, soon)).sub, "For everyone");
  assert.deepEqual(says(screen(sale({ ...soon, start_ms: 0 }))), ["soon", "wait", "Not open yet", "For everyone", "Not open yet"]);
});

test("buyers' coins are locked: the lock says how long after their own claim, and a lock nobody read is unknown", () => {
  const month = 30 * DAY;
  const lock = (cliff: number, whole: number) => screen(sale({}, { buyer_vesting: { cliff_ms: String(cliff), duration_ms: String(whole) } })).line?.lock;
  assert.equal(lock(month, month), "Your coins: 1 mo after you claim");
  assert.equal(lock(month, 4 * month), "Your coins: 1 mo to 4 mo after you claim");
  assert.equal(lock(0, 4 * month), "Your coins: over 4 mo after you claim");
  assert.equal(screen(sale({}, { buyer_vesting: undefined })).line?.lock, "Your coins: lock unknown");
});

test("the start against the entry: a loss reads as large as a gain, a rounding is none, a missing price is no figure", () => {
  const gain = (entry: string | null, launch: string | null) => screen(sale({}, { presale_price_quote: entry, launch_price_quote: launch })).line!.gain;
  assert.deepEqual([gain("0.0148", "0.0121")?.pct, gain("62.5", "75")?.pct, gain("1", "0.0601")?.pct, gain("1", "13.349")?.pct], ["−18%", "+20%", "−93%", "+1,234%"]);
  assert.deepEqual(gain("0.333333333", "0.333333334"), { dir: "flat", pct: "0%", bps: 0 });
  assert.deepEqual([gain(null, "1"), gain("1", null)], [null, null]);
});

test("no price: both market caps in the sale's coin, the same percent; no terms: no figure at all", () => {
  const sui = fixtureDetail("drft");
  const priced = screen(sui).line!;
  const unpriced = screen({ ...sui, terms: { ...sui.terms!, presale_price_usd: null, launch_price_usd: null } }).line!;
  assert.deepEqual([priced.entry, priced.launch, priced.gain?.pct], ["$760K", "$855K", "+12%"]);
  assert.deepEqual([unpriced.entry, unpriced.launch, unpriced.gain?.pct], ["222K SUI", "250K SUI", "+12%"]);
  const { entry, launch, gain, lock } = screen({ ...base, terms: null }).line!;
  assert.deepEqual([entry, launch, gain, lock], [null, null, null, null]);
});

test("too much money: the line stays, the bar says how much of a payment gets in now", () => {
  const over = (raised: string, terms: Partial<Terms> = {}) => screen(sale({ raised_atoms: raised, target_atoms: "25000000000", target_usd: "25000.00" }, terms));
  const nogas = over("108042000000");
  assert.deepEqual(nogas.fill, { text: "4.3× full", percent: 100, target: "25,000 USDC", note: ["23 of every 100 gets in now,", "77 comes back"] });
  assert.deepEqual([nogas.state, nogas.line], ["can_buy", screen(sale()).line]);
  assert.deepEqual([over("26000000000").fill?.text, over("25000000001").fill?.text, over("24999999999").fill?.text, over("1").fill?.text], ["104% full", ">100% full", "99% full", "<1% full"]);
  assert.deepEqual(over("25000000000").fill?.note, ["Full now:", "part of new money comes back"]);
  assert.deepEqual(over("9000000000000").fill?.note, ["Under 1 of every 100 gets in now,", "over 99 comes back"]);
  assert.equal(over("108042000000", { hard_cap: null }).fill?.note, null, "nothing is promised while the sale's own rule is unknown");
});

test("a sale that stops at its target is full once it has it, and not a moment before its cap begins", () => {
  const shown = screen(sale(full, { ...HARD_CAP, launch_window_ms: 7 * DAY }));
  assert.deepEqual(says(shown), ["full", "rest", "Full", "Launches by 11 Oct ’26, or all money back", "Sale is full"]);
  assert.deepEqual([shown.line?.at, shown.line?.stretches, shown.fill?.note], [1, [{ name: null, tone: "off" }], null]);
  assert.equal(screen(sale(full, { hard_cap: true, hard_cap_from_ms: NOW + 1 })).state, "can_buy");
  assert.equal(screen(sale({}, HARD_CAP)).state, "can_buy", "room is left");
  assert.equal(screen(list(HARD_CAP, full)).state, "full", "full is full, whoever asks");
  // A server that says it stops there, but not from when.
  const unread = screen(sale(full, { hard_cap: true }));
  assert.deepEqual([unread.state, unread.fill?.note], ["full", null]);
  assert.equal(screen(sale({ raised_atoms: "260000000000" }, { hard_cap: true })).fill?.note, null, "no promise about the rest");
});

test("ended with its target: no button, and the last day to launch when the read says it", () => {
  const closed = screen(sale({ ...full, phase: "closed" }, { launch_window_ms: 7 * DAY }), NOT_LISTED, { now: END });
  assert.deepEqual(says(closed), ["ended", "rest", "Launching soon", "By 11 Oct ’26, or all money back", null]);
  assert.equal(closed.line?.at, 1);
  // It filled and closed a day early: its last day comes a day earlier too.
  assert.equal(screen(sale({ ...full, phase: "funded", ended_ms: END - DAY }, { launch_window_ms: 7 * DAY })).sub, "By 10 Oct ’26, or all money back");
  assert.equal(screen(sale({ ...full, phase: "funded" })).sub, "If not, all money back");
  assert.equal(screen(sale(full, HARD_CAP)).sub, "Launches next. If not, all money back");
  assert.deepEqual(screen(sale({ phase: "funded", raised_atoms: "1000000000000" })).fill?.note, ["25 of every 100 got in,", "75 comes back"]);
  // The clock alone ends a sale whose read is still open.
  assert.equal(screen(sale(full), NOT_LISTED, { now: END }).state, "ended");
});

test("target missed or sale cancelled: all money goes back, and no launch is drawn", () => {
  const kares = { raised_atoms: "11425000000" };
  for (const detail of [sale({ ...kares, phase: "cancelled" }), sale({ ...kares, phase: "closed" })]) {
    const shown = screen(detail, NOT_LISTED, { now: END });
    assert.deepEqual([says(shown), shown.line, shown.fill?.text, shown.fill?.note], [["missed", "rest", "Target missed", "All money goes back", null], null, "4% full", null]);
  }
  const ended = (timestamp_ms: number) => screen({ ...sale(kares), as_of: { ...base.as_of!, timestamp_ms } }, NOT_LISTED, { now: END });
  assert.equal(ended(END).state, "missed", "by the clock, before the read says so");
  assert.deepEqual(says(ended(END - 1)), ["counting", "rest", "Sale ended", "Checking the final total", null], "a last buy may be missing from a read before the end");
  assert.deepEqual(says(screen(sale({ ...full, phase: "cancelled" }))), ["cancelled", "rest", "Sale cancelled", "All money goes back", null]);
});

test("a raise without a readable target draws no bar", () => {
  assert.equal(screen(sale({ target_atoms: "0" })).fill, null);
});

test("what the viewer put in stands beside the time while the sale is open, and nowhere once their box says it", () => {
  assert.equal(screen(sale(), LISTED).own, "100 USDC");
  assert.equal(screen(sale(full, HARD_CAP), LISTED).own, "100 USDC", "a full sale has no other place for it");
  assert.equal(screen(sale(), LISTED, { now: END + 1 }).own, null);
  assert.equal(screen(listFirst(), OUT).own, null);
});
