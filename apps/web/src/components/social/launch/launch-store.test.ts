import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_HASHI_BTC_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import type { LaunchDraftResponse } from "@blast/core/web/contracts/launch.ts";

import { amountsOpen, amountsUnpriced, canResetToFreshLaunchDraft, dismissLaunchRefund, fillLaunchAmounts, initialLaunchState, issuesOf, launchDraftStarted, launchRecoveredLaunch, launchRecoveryNotices, launchRefundNotice, launchStore, minimumQuoteTarget, shownIssue, switchLaunchQuote, typeLaunchField, waitingOnPausedCetus, type LaunchState } from "./launch-store";
import { adoptLaunchDraft, answeredByReadBack } from "./use-launch-draft";

const RULES: LaunchRules = {
  meme_decimals: [6, 9],
  quote_fee_bps: 100,
  meme_fee_bps: 50,
  protocol_meme_bps: 250,
  protocol_quote_bps: 150,
  creation_fee: "0",
  protocol_fee_share_bps: 6_500,
  pool_fee_meme_bps: 5_000,
  pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_HASHI_BTC_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]], [CREATE_HASHI_BTC_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

/** A new draft as the page holds it once the account has no stored draft. */
function fresh(change: Partial<LaunchState> = {}): LaunchState {
  return { ...initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } }), phase: "ready", draftId: "00000000-0000-4000-8000-000000000101", ...change };
}

const amounts = () => {
  const { draft } = launchStore.get();
  return [draft.virtual_quote, draft.graduation_target];
};

test("a new draft fills from one price snapshot without saving, and waits while there is no price", () => {
  launchStore.reset(fresh());
  assert.deepEqual(amounts(), [0, 0], "no amounts before a price");
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, null);
  assert.equal(launchStore.get().amountsFor, CREATE_SUI_QUOTE_TYPE, "still waiting");

  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  assert.deepEqual(amounts(), [1_691, 4_790]);
  assert.equal(launchStore.get().dirty, false, "viewing the page saves nothing");
  assert.equal(launchStore.get().amountsFor, null);

  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.70");
  assert.deepEqual(amounts(), [1_691, 4_790], "a later price does not move them");

  launchStore.reset(fresh());
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.000000001");
  assert.deepEqual(amounts(), [0, 0]);
  assert.equal(launchStore.get().amountsFor, null, "a price with no usable amounts ends the wait");
});

test("a coin with no usable price says so, and the line goes once a price fills the fields", () => {
  // Both fields remain editable without a price.
  launchStore.reset(fresh());
  assert.equal(amountsUnpriced(launchStore.get()), false, "nothing to say while the read is still out");
  launchStore.set({ amountsFor: null, unpricedQuote: CREATE_SUI_QUOTE_TYPE });
  assert.equal(amountsUnpriced(launchStore.get()), true);
  assert.deepEqual(amounts(), [0, 0], "and never filled from the price now");

  // A price that arrives later fills them and retires the line.
  launchStore.set({ amountsFor: CREATE_SUI_QUOTE_TYPE });
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  assert.deepEqual(amounts(), [1_691, 4_790]);
  assert.equal(amountsUnpriced(launchStore.get()), false);
  assert.equal(launchStore.get().unpricedQuote, null);
});

test("the unpriced line belongs to its own coin, and a coin switch forgets the last one's verdict", () => {
  launchStore.reset(fresh());
  launchStore.set({ amountsFor: null, unpricedQuote: CREATE_HASHI_BTC_QUOTE_TYPE });
  assert.equal(amountsUnpriced(launchStore.get()), false, "another coin's verdict is not this draft's");

  switchLaunchQuote(CREATE_HASHI_BTC_QUOTE_TYPE, RULES);
  assert.equal(launchStore.get().unpricedQuote, null, "the switch starts the new coin's read clean");
  assert.equal(launchStore.get().amountsFor, CREATE_HASHI_BTC_QUOTE_TYPE);
});

test("a price with no usable amounts for the coin reads as unpriced too, not as a silent empty form", () => {
  // Out of range for the coin ends the wait; the creator still gets told why the fields are empty.
  launchStore.reset(fresh());
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.000000001");
  assert.deepEqual(amounts(), [0, 0]);
  assert.equal(launchStore.get().amountsFor, null);
  assert.equal(amountsUnpriced(launchStore.get()), true);
});

test("defaults never fill while loading, nor over what the creator typed", () => {
  launchStore.reset(fresh({ phase: "loading" }));
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  assert.deepEqual(amounts(), [0, 0]);

  launchStore.reset(fresh({ touched: new Set(["virtual_quote"]) }));
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  assert.deepEqual(amounts(), [1_691, 4_790], "leaving an empty field does not cancel them");

  launchStore.reset(fresh());
  launchStore.edit((draft) => ({ ...draft, graduation_target: 6_000 }));
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  assert.deepEqual(amounts(), [0, 6_000]);
  assert.equal(launchStore.get().amountsFor, null);

  launchStore.reset(fresh());
  typeLaunchField("virtual_quote", (draft) => ({ ...draft, virtual_quote: 0 }));
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  assert.deepEqual(amounts(), [0, 0], "typing 0 or clearing a field keeps the default away");
});

test("clearing an unpriced amount opts out of a later retry", () => {
  for (const path of ["graduation_target", "virtual_quote"]) {
    launchStore.reset(fresh({ amountsFor: null, unpricedQuote: CREATE_SUI_QUOTE_TYPE }));
    typeLaunchField(path, draft => ({ ...draft, [path]: 0 }));
    assert.equal(amountsOpen(launchStore.get()), false);
    fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
    assert.deepEqual(amounts(), [0, 0]);
  }
});

test("switching coin empties the old coin's amounts and first buy, then fills the new coin's and saves them", () => {
  launchStore.reset(fresh({ version: 2, amountsFor: null, touched: new Set(["graduation_target", "name"]) }));
  launchStore.edit((draft) => ({ ...draft, virtual_quote: 1_691, graduation_target: 4_790, first_buy: 50 }));
  launchStore.set({ dirty: false });

  switchLaunchQuote(CREATE_HASHI_BTC_QUOTE_TYPE, RULES);
  const switched = launchStore.get();
  assert.equal(switched.draft.quote_type, CREATE_HASHI_BTC_QUOTE_TYPE);
  assert.deepEqual([...amounts(), switched.draft.first_buy], [0, 0, 0]);
  assert.deepEqual([...switched.touched], ["name"]);
  // The switch itself saves; its acknowledgement clears the mark, so the check below is the price fill's own.
  launchStore.set({ dirty: false });

  fillLaunchAmounts(CREATE_HASHI_BTC_QUOTE_TYPE, "56600");
  assert.deepEqual(amounts(), [0.0188, 0.0533]);
  assert.equal(launchStore.get().dirty, true, "a stored draft saves the new amounts");
});

/** The server's answer for this page's draft, holding `draft`. */
function stored(version: number, draft = launchStore.get().draft): LaunchDraftResponse {
  return { draft_id: launchStore.get().draftId!, version, created_at_ms: 1, updated_at_ms: 1, logo_url: null, draft, publishing: false, cover: null, published_launch_id: null, issues: [], rules: RULES };
}

test("amount errors show once the creator types one, and first buy is never hidden", () => {
  launchStore.reset(fresh({ reviewed: true }));
  launchStore.edit((draft) => ({ ...draft, graduation_target: 6_000, first_buy: -1 }));
  const issues = issuesOf(launchStore.get());
  assert.notEqual(shownIssue(launchStore.get(), issues, "virtual_quote"), "");
  assert.notEqual(shownIssue(launchStore.get(), issues, "first_buy"), "");
});

test("a stored draft keeps its amounts, gets them when stored empty, and keeps a cleared field cleared", () => {
  launchStore.reset({ ...fresh(), phase: "loading" });
  adoptLaunchDraft(stored(3, { ...launchStore.get().draft, virtual_quote: 900, graduation_target: 2_500 }), "read");
  assert.equal(launchStore.get().amountsFor, null);

  launchStore.reset({ ...fresh(), phase: "loading" });
  adoptLaunchDraft(stored(3), "read");
  assert.equal(launchStore.get().amountsFor, CREATE_SUI_QUOTE_TYPE);

  launchStore.reset(fresh({ amountsFor: null, version: 3, touched: new Set(["graduation_target"]) }));
  adoptLaunchDraft(stored(4), "save");
  assert.equal(launchStore.get().amountsFor, null);
});

test("the card claims only its own fill, never the amounts a reloaded draft brings back", () => {
  // A draft read resets `amountsTyped`, so without its own mark the card would present the creator's
  // typed figures back to them as its suggestion after any save and reload.
  launchStore.reset(fresh());
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  assert.equal(launchStore.get().suggestedQuote?.type, CREATE_SUI_QUOTE_TYPE, "this page filled them");

  launchStore.reset({ ...fresh(), phase: "loading" });
  adoptLaunchDraft(stored(3, { ...launchStore.get().draft, virtual_quote: 1_200, graduation_target: 3_300 }), "read");
  assert.equal(launchStore.get().amountsTyped, false, "the read clears the typed mark, as it always has");
  assert.notEqual(launchStore.get().draft.graduation_target, 0, "and the draft carries the creator's own amounts");
  assert.equal(launchStore.get().suggestedQuote, null, "so nothing here is the page's to claim");

  // Typing over a suggestion hands the numbers back to the creator too.
  launchStore.reset(fresh());
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  typeLaunchField("graduation_target", (draft) => ({ ...draft, graduation_target: 9_000 }));
  assert.equal(launchStore.get().suggestedQuote, null);
});

test("the suggestion is never below the raise floor the same page checks it against", () => {
  // The default raise is under the 500-SUI floor once SUI passes about $6, so the page would have suggested a
  // target its own validation rejects, and the creator would see an error on a number they never typed.
  launchStore.reset(fresh());
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "30");
  const { draft } = launchStore.get();
  assert.equal(draft.graduation_target, 500, "raised to the floor, not left at the default's worth");
  assert.deepEqual(issuesOf(launchStore.get()).filter((issue) => issue.path === "graduation_target"), []);
  // Still a curve, not a bare number: the starting liquidity follows the same shape.
  assert.equal(draft.virtual_quote, 176.5);
  // And the page still owns the pair, so it is not mistaken for the creator's own work.
  assert.equal(launchStore.get().suggestedQuote?.type, CREATE_SUI_QUOTE_TYPE);
  assert.equal(launchDraftStarted(launchStore.get()), false, "a pair the floor raised is still the page's");

  // Under about $6 nothing is clamped.
  launchStore.reset(fresh());
  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  assert.equal(launchStore.get().draft.graduation_target, 4_790);
});

test("a price that failed to load is tried again, not left claiming we have no price", () => {
  // `retry: false` on the shared read means one 429 or offline mount answers with nothing. The coin stays
  // open to a later answer, so the line is not the last word for the rest of the session.
  launchStore.reset(fresh());
  launchStore.set({ amountsFor: null, unpricedQuote: CREATE_SUI_QUOTE_TYPE });
  assert.equal(amountsUnpriced(launchStore.get()), true);
  assert.equal(amountsOpen(launchStore.get()), true, "the read stays mounted over the line");

  fillLaunchAmounts(CREATE_SUI_QUOTE_TYPE, "0.63");
  assert.deepEqual(amounts(), [1_691, 4_790], "a later answer fills them");
  assert.equal(amountsUnpriced(launchStore.get()), false, "and retires the line");
  assert.equal(amountsOpen(launchStore.get()), false, "and closes the read");
});

test("amount errors stay hidden while their defaults are on the way", () => {
  launchStore.reset(fresh({ reviewed: true }));
  const issues = issuesOf(launchStore.get());
  assert.equal(shownIssue(launchStore.get(), issues, "graduation_target"), "");
  const delisted = { ...launchStore.get(), rules: { ...RULES, quotes: [CREATE_HASHI_BTC_QUOTE_TYPE] } };
  assert.notEqual(shownIssue(delisted, issues, "graduation_target"), "", "a delisted coin gets no defaults, so its errors show");
  launchStore.set({ amountsFor: null });
  assert.notEqual(shownIssue(launchStore.get(), issues, "graduation_target"), "");
});

test("the raise floor converts at the coin's places", () => {
  assert.equal(minimumQuoteTarget("0.63", "56600", 4), 0.0056);
});

test("a publishing draft keeps only its first buy editable, so a stranded creator can lower it", () => {
  launchStore.reset(fresh({ version: 3, publishing: true, draft: { ...launchStore.get().draft, name: "Pip", symbol: "PIP", first_buy: 100 } }));

  // The coin is on chain: its name, ticker and everything else are fixed.
  launchStore.edit((draft) => ({ ...draft, name: "Pop" }));
  launchStore.edit((draft) => ({ ...draft, symbol: "POP", first_buy: 1 }));
  assert.deepEqual([launchStore.get().draft.name, launchStore.get().draft.symbol, launchStore.get().draft.first_buy], ["Pip", "PIP", 100]);
  assert.equal(launchStore.get().dirty, false);

  // The creator's own first buy still moves, down to none, which is how a
  // creator who cannot fund the buy they picked finishes launching.
  launchStore.edit((draft) => ({ ...draft, first_buy: 0 }));
  assert.equal(launchStore.get().draft.first_buy, 0);
  assert.equal(launchStore.get().dirty, true);

  // Retyping the stored amount is not an edit, so nothing is queued to save:
  // that write would change nothing and a publishing draft refuses it.
  launchStore.set({ dirty: false });
  launchStore.edit((draft) => ({ ...draft, first_buy: 0 }));
  assert.equal(launchStore.get().dirty, false);

  // Once the launch exists, nothing changes at all.
  launchStore.reset(fresh({ version: 4, publishing: true, publishedLaunchId: "0x1", draft: { ...launchStore.get().draft, first_buy: 100 } }));
  launchStore.edit((draft) => ({ ...draft, first_buy: 0 }));
  assert.equal(launchStore.get().draft.first_buy, 100);
  assert.equal(launchStore.get().dirty, false);
});


test("a saved default draft is not a started coin in any key order, and no recipient reads as the default", () => {
  launchStore.reset(fresh({ accountId: "account-a" }));
  const { creator_fee_recipient, ...rest } = launchStore.get().draft;
  assert.equal(creator_fee_recipient, "", "a fresh draft starts on the wallet default");
  assert.equal(launchDraftStarted(launchStore.get()), false);
  // A save answer comes back in the server's key order.
  launchStore.set({ draft: { creator_fee_recipient, ...rest } });
  assert.equal(launchDraftStarted(launchStore.get()), false, "the reordered default is still untouched");
  // A draft saved by a client without the recipient field.
  launchStore.set({ draft: rest });
  assert.equal(launchDraftStarted(launchStore.get()), false, "no recipient is the default, not a choice");
  launchStore.set({ draft: { ...rest, creator_fee_recipient: "@pip" } });
  assert.equal(launchDraftStarted(launchStore.get()), true, "an X recipient is the creator's own choice");
});

test("a new launch message is an alert unless its writer says it is the wallet's no", () => {
  launchStore.reset(fresh());
  launchStore.set({ publishError: "Launch cancelled. Nothing was sent.", publishCancelled: true });
  assert.equal(launchStore.get().publishCancelled, true);
  launchStore.set({ publishError: "Blast is still tracking this transaction." });
  assert.equal(launchStore.get().publishCancelled, false, "a later refusal is not shown as a calm pause");
});

test("leaving an empty amount and then reading the same draft keeps the price fill coming", () => {
  // Tabbing past the empty raise fields marks them touched, but types nothing.
  launchStore.reset(fresh({ version: 3, amountsFor: CREATE_SUI_QUOTE_TYPE, touched: new Set(["virtual_quote"]) }));
  adoptLaunchDraft(stored(3), "read");
  assert.equal(launchStore.get().amountsFor, CREATE_SUI_QUOTE_TYPE, "the price can still fill both fields");

  // A typed and then cleared amount in the same draft stays cleared.
  launchStore.reset(fresh({ version: 3, amountsFor: null, amountsTyped: true, touched: new Set(["virtual_quote"]) }));
  adoptLaunchDraft(stored(3), "read");
  assert.equal(launchStore.get().amountsFor, null);
});

test("while Cetus is paused, a stored Cetus draft opens on Bluefin and saves back, whatever tiers the server sends", () => {
  launchStore.reset({ ...fresh(), phase: "loading" });
  const cetusDraft = { ...launchStore.get().draft, venue: "cetus" as const, pool_fee: 10_000, virtual_quote: 900, graduation_target: 2_500 };
  adoptLaunchDraft(stored(3, cetusDraft), "read");
  const after = launchStore.get();
  assert.deepEqual(after.rules?.cetus_tiers, {}, "the server's Cetus tiers never reach the page");
  assert.equal(after.draft.venue, "bluefin");
  assert.equal(after.draft.pool_fee, 10_000, "the fee is kept when Bluefin offers it");
  assert.equal(after.dirty, true, "the move is saved back");
  assert.equal(issuesOf(after).some((issue) => issue.section === "pool"), false, "no pool issue left to fix");

  launchStore.reset({ ...fresh(), phase: "loading" });
  adoptLaunchDraft({ ...stored(3, cetusDraft), publishing: true }, "read");
  assert.equal(launchStore.get().draft.venue, "cetus", "a draft already publishing keeps what it signed");
});

test("while Cetus is paused, a moved draft says so, and a publishing Cetus draft waits instead of asking for a change", () => {
  launchStore.reset({ ...fresh(), phase: "loading" });
  const cetusDraft = { ...launchStore.get().draft, venue: "cetus" as const, pool_fee: 10_000, virtual_quote: 900, graduation_target: 2_500 };
  adoptLaunchDraft(stored(3, cetusDraft), "read");
  assert.equal(launchStore.get().venueMoved, true, "the creator is told their pool moved");
  adoptLaunchDraft(stored(4, launchStore.get().draft), "save");
  assert.equal(launchStore.get().venueMoved, true, "the note outlasts the save that stores the move");

  launchStore.reset({ ...fresh(), phase: "loading" });
  adoptLaunchDraft({ ...stored(3, cetusDraft), publishing: true }, "read");
  const publishing = launchStore.get();
  assert.equal(publishing.venueMoved, false);
  const venue = issuesOf(publishing).find((issue) => issue.path === "venue" || issue.path === "pool_fee");
  assert.equal(venue?.message, "Cetus is taking a break. This launch finishes here once it’s back.", "no advice to change a fixed venue");
  assert.ok(venue && waitingOnPausedCetus(publishing, venue), "Review leaves it out: the page note says it, and nothing is left to fix");
});

test("Reset draft is offered on a stuck launch, but never once its coin is on chain", () => {
  const launching = fresh({ phase: "ready", accountId: "account-a", draftId: "00000000-0000-4000-8000-000000000501", publishing: true });
  assert.equal(canResetToFreshLaunchDraft({ ...launching, stored: { ...stored(3), publishing: true } }), true, "a launch whose coin never landed can start over");
  assert.equal(canResetToFreshLaunchDraft({ ...launching, stored: { ...stored(3), publishing: true, coin_published: true } }), false, "the server would refuse it, so the page does not offer it");
  assert.equal(canResetToFreshLaunchDraft({ ...launching, stored: { ...stored(3), publishing: true }, sheetOpen: true, publishStep: "register_currency", publishError: "Sui rejected it" }), false, "a later step failing means the coin landed, before any read records it");
});

const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const OTHER_DIGEST = "8vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKj";
const LAUNCH_ID = `0x${"d1".repeat(32)}`;

function storedWith(change: Partial<LaunchDraftResponse>): LaunchDraftResponse {
  const state = fresh();
  return {
    draft_id: state.draftId!, version: 4, created_at_ms: 1, updated_at_ms: 2, draft: state.draft, logo_url: null, cover: null,
    publishing: false, published_launch_id: null, issues: [], rules: RULES, ...change,
  };
}

test("a refund the server unwound is a notice until dismissed; older refunded answers keep their own words", () => {
  const refund = { fee_mist: "5000000000", payment_digest: DIGEST, refund_digest: OTHER_DIGEST, refunded_at_ms: 3 };
  const editable = fresh({ stored: storedWith({ recovery: { unresolved: 0, refund } }) });
  assert.deepEqual(launchRefundNotice(editable), refund);
  assert.equal(launchRefundNotice({ ...editable, publishing: true }), null, "launching again makes the refund old news");
  assert.equal(launchRefundNotice({ ...editable, publishedLaunchId: LAUNCH_ID }), null);
  for (const payment_state of ["refunding", "refunded"] as const) {
    assert.equal(launchRefundNotice({ ...editable, stored: { ...editable.stored!, payment_state } }), null, "the card's older branch speaks for a pinned publication");
  }
  assert.equal(launchRefundNotice(fresh({ stored: storedWith({}) })), null, "a backend that ignores the flag shows nothing new");

  launchStore.reset(editable);
  dismissLaunchRefund(OTHER_DIGEST);
  assert.deepEqual(launchStore.get().dismissedRefunds, [OTHER_DIGEST]);
  assert.equal(launchRefundNotice(launchStore.get()), null);
  const later = { ...refund, refund_digest: DIGEST };
  assert.deepEqual(launchRefundNotice({ ...launchStore.get(), stored: storedWith({ recovery: { unresolved: 0, refund: later } }) }), later, "a later refund is news again");
});

test("a launch from an earlier approval is the published one only when the ids match", () => {
  const recovered = { kind: "launch" as const, digest: DIGEST, coin_type: `${LAUNCH_ID}::pip::PIP`, launch_id: LAUNCH_ID,
    first_buy: { executed: 2, requested: 1 }, reason: "first_buy_changed" as const, recovered_at_ms: 3 };
  const stored = storedWith({ published_launch_id: LAUNCH_ID, recovery: { unresolved: 0, recovered } });
  assert.deepEqual(launchRecoveredLaunch({ stored, publishedLaunchId: LAUNCH_ID }), recovered);
  assert.equal(launchRecoveredLaunch({ stored, publishedLaunchId: null }), null);
  assert.equal(launchRecoveredLaunch({ stored, publishedLaunchId: `0x${"e1".repeat(32)}` }), null);
  assert.equal(launchRecoveredLaunch({ stored: { ...stored, recovery: { unresolved: 0, recovered: { ...recovered, kind: "coin", launch_id: null } } }, publishedLaunchId: LAUNCH_ID }), null);
});

test("recovered coins are named once each, the open draft's own first", () => {
  const coin = { kind: "coin" as const, digest: DIGEST, coin_type: `${LAUNCH_ID}::pip::PIP`, launch_id: null, reason: "abandoned" as const, recovered_at_ms: 3 };
  const base = fresh({ draft: { ...fresh().draft, symbol: "PIP" } });
  const own = { ...base, stored: storedWith({ publishing: true, coin_published: true, recovery: { unresolved: 0, recovered: coin } }) };
  const listed = { draft_id: base.draftId!, symbol: "PIP", kind: "coin" as const, coin_type: coin.coin_type, launch_id: null, digest: DIGEST, adopted: true, at_ms: 3 };
  const orphan = { ...listed, draft_id: "00000000-0000-4000-8000-000000000999", digest: OTHER_DIGEST, adopted: false, symbol: "OLD" };
  const notices = launchRecoveryNotices({ ...own, recoveredDrafts: [listed, orphan] });
  assert.deepEqual(notices.map((notice) => [notice.draftId, notice.adopted, notice.digest]), [
    [base.draftId, true, DIGEST], [orphan.draft_id, false, OTHER_DIGEST],
  ], "the open draft's coin once, then the unattached one");
  assert.deepEqual(launchRecoveryNotices({ ...own, stored: storedWith({ recovery: { unresolved: 0, recovered: { ...coin, reason: "first_buy_changed" } } }) }), [],
    "only a coin put back after a reset says so");
  assert.deepEqual(launchRecoveryNotices(base), [], "nothing without a recovery");
});

test("a refund dismissed before a reload stays dismissed after it", (t) => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
  const global = globalThis as { window?: unknown };
  const previous = global.window;
  global.window = { localStorage: storage };
  t.after(() => { global.window = previous; });
  const refund = { fee_mist: "5000000000", payment_digest: DIGEST, refund_digest: OTHER_DIGEST, refunded_at_ms: 3 };
  const page = () => fresh({ stored: storedWith({ recovery: { unresolved: 0, refund } }) });
  launchStore.reset(page());
  dismissLaunchRefund(OTHER_DIGEST);
  // A reload starts the store over: only storage remembers.
  launchStore.reset(page());
  assert.deepEqual(launchStore.get().dismissedRefunds, []);
  assert.equal(launchRefundNotice(launchStore.get()), null);
  saved.clear();
  assert.deepEqual(launchRefundNotice(launchStore.get()), refund, "storage, not a guess, is what keeps it");
});

test("a failed launch whose read-back shows a new refund closes the sheet; an old refund keeps the error", () => {
  const refund = { fee_mist: "5000000000", payment_digest: DIGEST, refund_digest: OTHER_DIGEST, refunded_at_ms: 3 };
  const failing = fresh({ sheetOpen: true, publishStep: "publish_coin", publishing: true, stored: storedWith({ publishing: true, payment_state: "paid" }) });
  const error = new Error("Publishing failed. Your publishing fee was refunded.");

  // The server unwound the publication: the read-back draft is editable and names the refund.
  launchStore.reset({ ...failing, publishing: false, stored: storedWith({ recovery: { unresolved: 0, refund } }) });
  assert.equal(answeredByReadBack(failing, error), true);
  assert.deepEqual([launchStore.get().sheetOpen, launchStore.get().publishStep, launchStore.get().publishError], [false, null, null]);

  // A refund the page already showed says nothing about this failure.
  const before = fresh({ ...failing, stored: storedWith({ recovery: { unresolved: 0, refund } }) });
  launchStore.reset({ ...before, publishing: false, sheetOpen: true, publishStep: "publish_coin" });
  assert.equal(answeredByReadBack(before, new Error("Sui rejected it")), false);
  assert.equal(launchStore.get().sheetOpen, true, "the sheet stays with its error");
});
