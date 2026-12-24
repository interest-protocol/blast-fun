import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE, CREATE_WAL_QUOTE_TYPE, CREATE_USDSUI_QUOTE_TYPE, CREATE_QUOTES } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { LAUNCH_PUBLISH_STEPS } from "@blast/core/web/contracts/launch.ts";
import { PRICE_MAX_POINTS, type SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";

import { stepDone } from "../create/create-steps";
import { priceQuery } from "../prices/price-client";
import { useLaunchQuote } from "../prices/use-quote-usd";
import { LaunchLoadingFields } from "./LaunchLoading";
import { LaunchSheet } from "./LaunchReview";
import { LaunchFixture } from "#web/app/dev/ui/screens/launch-form.dev.tsx";
import { launchBlockedReason } from "./launch-review-model";
import { admittedLaunchDraft, compatibleLaunchPool, initialLaunchState, issuesOf, LAUNCH_STEPS, minimumQuoteTarget, stepOfIssue, type LaunchState, type LaunchStep } from "./launch-store";

const USDC = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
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
  quotes: [CREATE_SUI_QUOTE_TYPE, USDC],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

function ready(change: Partial<LaunchState> = {}): LaunchState {
  const base = initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } });
  return { ...base, selfAddress: "0x" + "1".repeat(64), phase: "ready", draftId: "00000000-0000-4000-8000-000000000101", version: 2, logoUrl: "https://blob.example/pip.webp", draft: { ...base.draft, virtual_quote: 1_694, graduation_target: 4_800, name: "Pip", symbol: "PIP" }, amountsFor: null, ...change };
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** What the Launch button says, whatever draws it. */
const launchName = (html: string) => text(/<button[^>]*data-launch=""[^>]*>(.*?)<\/button>/.exec(html)![1]!).trim();
/** The wallet is looked up, so the button says what is missing instead of waiting for the balance. */
const NO_WALLET = { selfAddress: null, checkingWallet: false };

/** Launch as the page draws it: the card owns the action and the money sentence. */
const launchCard = (state: LaunchState) =>
  renderToStaticMarkup(<LaunchFixture state={state} onLogo={() => undefined} />);

test("bonding-curve creation flags slurs before signing and keeps saved launches resumable", () => {
  const start = ready();
  const state = ready({
    reviewed: true,
    draft: { ...start.draft, name: "ＮＩＧＧ４", symbol: "PIP_KIKE", description: "A níg\u200Bgers coin", tagline: "For gooks" },
  });
  const issues = issuesOf(state);
  assert.deepEqual(issues.map(({ path }) => path), ["name", "symbol", "description", "tagline"]);
  const coin = launchCard({ ...state, descriptionOpen: true });
  assert.match(coin, /<textarea(?=[^>]*aria-describedby="cr-error-description")(?=[^>]*aria-invalid="true")/);
  assert.match(coin, /id="cr-error-description" role="status">Remove the slur from the description\./);
  assert.match(text(launchCard(state)), /Fix the name, the ticker, the description and the tagline to launch/, "the card says what to fix, and Launch answers rather than going dead");
  const glued = { ...start, draft: { ...start.draft, name: "Mysten Faggots" } };
  assert.equal(launchBlockedReason(glued, issuesOf(glued)), "Fix the name to launch", "the button names the field and never repeats the word");
  assert.deepEqual(issuesOf({ ...state, publishing: true }), []);
});

test("new SUI curve forms require a 500 SUI target and a 70% pool share", () => {
  const rules = { ...RULES, protocol_quote_bps: 3_000 };
  const state = ready({ rules, reviewed: true });
  const minimum = { ...state, draft: { ...state.draft, graduation_target: 500 } };
  assert.deepEqual(issuesOf(minimum), []);
  assert.deepEqual(issuesOf({ ...minimum, draft: { ...minimum.draft, graduation_target: 0 } }), [
    { section: "curve", path: "graduation_target", message: "Set the raise target" },
  ]);

  const lowRules = { ...rules, protocol_quote_bps: 3_001 };
  const below = { ...minimum, rules: lowRules, draft: { ...minimum.draft, graduation_target: 499.9999 } };
  const curve = text(launchCard({ ...below, advancedOpen: true }));
  assert.match(curve, /Set a raise target of at least 500 SUI/);
  assert.match(curve, /At least 70% of the SUI raise must go to the pool/);
  assert.equal(launchBlockedReason(below, issuesOf(below)), "Fix graduation to launch");
  assert.deepEqual(issuesOf({ ...below, publishing: true }), []);
});

test("a WAL launch requires the current SUI-equivalent target and the same pool share", () => {
  const rules = { ...RULES, quotes: [...RULES.quotes, CREATE_WAL_QUOTE_TYPE], protocol_quote_bps: 3_000 };
  const state = ready({ rules, reviewed: true, step: "curve" });
  const quote_type = CREATE_WAL_QUOTE_TYPE;
  const draft = { ...state.draft, ...compatibleLaunchPool(state.draft, rules, quote_type), quote_type, graduation_target: 785.72 };
  const amount = minimumQuoteTarget("1.1", "0.7", 2);
  assert.strictEqual(amount, 785.72);
  const minimum = { ...state, draft, raiseMinimum: { quoteType: quote_type, amount } };
  assert.equal(minimumQuoteTarget("1.00001", "1", 2), 500.01);
  assert.equal(minimumQuoteTarget("3.42", "1", 2), 1_710);
  assert.equal(minimumQuoteTarget("1.1", "0", 2), null);
  assert.deepEqual(issuesOf(minimum), []);

  const below = { ...minimum, rules: { ...rules, protocol_quote_bps: 3_001 }, draft: { ...draft, graduation_target: 785.71 } };
  const curve = text(launchCard({ ...below, advancedOpen: true }));
  assert.match(curve, /Set a raise target of at least 785\.72 WAL/);
  assert.match(curve, /At least 70% of the WAL raise must go to the pool/);
  assert.deepEqual(issuesOf({ ...below, publishing: true }), []);

  // No price is not a problem the creator has to solve (Jose, 2026-12-13). The floor is checked only where a
  // price makes it checkable, so an unpriced coin raises no issue at all and the curve says nothing about it.
  const unavailable = { ...minimum, raiseMinimum: null };
  assert.deepEqual(issuesOf(unavailable), [], "no price raises no issue");
  const unpriced = text(launchCard({ ...unavailable, advancedOpen: true }));
  assert.doesNotMatch(unpriced, /Wait(ing)? for (a )?price|choose another coin|price is needed|another pair/i);
  assert.doesNotMatch(unpriced, /Set a raise target of at least/, "no floor to hold them to");
  // A price for another coin is no price for this one, and that is just as launchable.
  const oldPrice = { ...minimum, raiseMinimum: { quoteType: USDC, amount: 1 } };
  assert.deepEqual(issuesOf(oldPrice), []);
  assert.doesNotMatch(text(launchCard(oldPrice)), /price is needed|Wait(ing)? for (a )?price|another pair/i);
});

test("Launch uses par for both dollars, fresh Pyth for WAL and no spot fallback for a thin pool", () => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const one = CREATE_QUOTES.find(q => q.symbol === "ONE")!.quote_type;
  const seed = (id: string, age: number) => {
    const pool = id === one;
    client.setQueryData<SocialPriceHistory>(priceQuery({ kind: "coin", id, window: pool ? "7d" : "1h", points: pool ? PRICE_MAX_POINTS : undefined }).queryKey, {
      presale_id: null, coin_type: id, tier: pool ? "1h" : "5m", from_ms: 0, points: [],
      price_usd: "5", price_as_of_ms: Date.now() - age, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
    });
  };
  function Rate({ type }: { type: string }) {
    const { rate } = useLaunchQuote(type);
    return <>{rate ?? "none"}</>;
  }
  const read = (type: string) => text(renderToStaticMarkup(withQueryClient(client, <Rate type={type} />)));
  for (const type of [USDC, CREATE_USDSUI_QUOTE_TYPE, CREATE_WAL_QUOTE_TYPE, one]) seed(type, 500);
  assert.equal(read(USDC), "1");
  assert.equal(read(CREATE_USDSUI_QUOTE_TYPE), "1");
  assert.equal(read(CREATE_WAL_QUOTE_TYPE), "5");
  assert.equal(read(one), "none");
  seed(CREATE_WAL_QUOTE_TYPE, 180_000);
  assert.equal(read(CREATE_WAL_QUOTE_TYPE), "none");
});

/** The sheet Launch opens: its words, tags dropped. */
const review = (state: LaunchState) => {
  const html = renderToStaticMarkup(<LaunchFixture onLaunch={() => undefined} state={{ ...state, reviewing: true }} />);
  return html.slice(html.indexOf("lc-review-body"));
};
/** Each group's own line: its name, then what is in it. */
const groups = (html: string) => [...html.matchAll(/<button[^>]*aria-expanded="(true|false)"[^>]*>(.*?)<\/button>/g)].map(([, open, line]) => `${open === "true" ? "open " : ""}${text(line!).trim()}`);

test("the review sheet has everything the launch sends, a line for each group and one button that signs", () => {
  const done = ready();
  assert.deepEqual(issuesOf(done), []);
  const html = review(done);
  assert.deepEqual(groups(html), [
    "Same · 21% burned", "Description &amp; links None", "Fees This wallet · 50%", "Curve Raise 4.8K SUI", "Supply Curve 81.94% · pool 15.56%", "Pool Bluefin · 1%", "Details",
  ]);
  const words = text(html);
  assert.match(words, /Pool opens at \$00\.0K Pool price Same · \d+% burned/, "a lower market cap at the same price is explained where it is read");
  assert.match(words, /Review launch: Pip \$PIP \/ SUI/);
  assert.match(words, /Creator fees to This wallet Curve fee/, "the wallet the fees go to is named in full inside Fees");
  assert.match(words, /First buy None Creation fee 0 SUI Gas reserve 2 SUI Required balance 2 SUI After launch Curve and pool locked/, "what cannot be undone stands right above the button");
  assert.equal(html.match(/data-confirm-launch=""/g)?.length, 1);
  assert.doesNotMatch(html, /<input|<p[ >]/, "nothing to fill in, and no free text");
  assert.doesNotMatch(words, /0xdead|≈/);

  const wallet = `0x${"1".repeat(64)}`;
  const fees = `0x${"2".repeat(64)}`;
  const creator = `0x${"3".repeat(64)}`;
  const full = text(review({ ...done, cover: { url: "https://blob.example/banner.webp" } as LaunchState["cover"], draft: {
    ...done.draft, description: "The smallest seed on Sui.", tagline: "Plant it.", site: "https://pip.example", x_handle: "pip", first_buy: 100, burnable: false,
    curve_bps: 7_000, creator_fee_recipient: creator, recipients: [{ label: "Treasury", address: wallet, bps: 500 }], fee_recipients: [{ label: "", address: fees, bps: 500 }], holders_fee_bps: 4_500,
  } }));
  for (const said of ["links 4 added", "The smallest seed on Sui.", "Plant it.", "Website https://pip.example", "X @pip", "First buy 100 SUI", "Team wallets 1 · 5%",
    `1. 5% · Treasury ${wallet}`, `1. 5% · Fee wallet ${fees}`, `Creator fees to ${creator}`, "Also gets Coin editing rights", "Locked forever 6.94%", "locked forever Sell burn", "Pool price", "Tick spacing", "Decimals 9", "Sell burn Off", "Publishing wallet"]) assert.ok(full.includes(said), `${said} in ${full}`);
});

test("the page shows what the wallet needs, and never a second Launch", () => {
  const done = ready();
  const aside = launchCard(done);
  assert.match(text(launchCard({ ...done, networkFees: "wallet" })), /Required balance 2 SUI Available/);
  assert.match(launchCard({ ...done, networkFees: "blast" }), /data-launch=""[^>]*aria-disabled="true"/, "an unsupported gas payer cannot launch");
  assert.doesNotMatch(aside, /≈|cr-warn|data-confirm-launch/);
  const buyAside = launchCard({ ...done, draft: { ...done.draft, first_buy: 100 } });
  assert.equal(buyAside.match(/% of target/g)?.length, 1);
  assert.ok(buyAside.indexOf("% of target") < buyAside.indexOf('data-f="first_buy"'), "on the name's line, so typing an amount moves nothing");
  assert.equal(launchName(aside), "Launch $PIP");
  assert.match(aside, /data-launch=""[^>]*aria-disabled="true"/, "it cannot be pressed while the payment is still read");
  assert.equal(launchName(launchCard({ ...done, logoUrl: null, ...NO_WALLET })), "Add logo", "a missing logo blocks launch");
});

test("Launch is one action with one reason line, and the right column never draws a second", () => {
  const blocked = { ...ready(), step: "review" as const, logoUrl: null, ...NO_WALLET };
  const card = launchCard(blocked);
  assert.equal(card.match(/data-launch=""/g)?.length, 1);
  assert.doesNotMatch(card, /class="k-btn pri\b/, "no pink button while something is missing");
  assert.equal(card.match(/>Add logo</g)?.length, 2, "on the button, and read out");
  assert.doesNotMatch(card, /Review launch|How it appears/);
});

test("the form keeps invalid links editable, and the launch sheet marks only the step after the current one Next", () => {
  const state = ready();
  const invalid = { ...state, step: "details" as const, reviewed: true, draft: { ...state.draft, site: "not a website", telegram: "ab", x_handle: "@" } };
  const inline = launchCard({ ...invalid, descriptionOpen: true });
  assert.match(inline, /data-f="site"/);
  assert.match(inline, /aria-describedby="cr-error-site"/);
  const sheet = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} state={{ ...state, sheetOpen: true, publishStep: LAUNCH_PUBLISH_STEPS[0]! }} />);
  assert.deepEqual([...sheet.matchAll(/<small>([^<]*)<\/small>/g)].map((match) => match[1]), ["In progress", "Next", ...LAUNCH_PUBLISH_STEPS.slice(2).map(() => "")]);
  assert.doesNotMatch(sheet, /Up next/);
  // The presale's coin scene plays through every step: its pose follows the step, and a pause stills it.
  assert.match(sheet, /class="[^"]*cr-launch[^"]*" data-paused="false" data-published="false" data-stage="0"/);
  assert.match(sheet, /cr-launch-scene/);
  // The title names the coin by its ticker, in the shared class.
  assert.match(sheet, /id="lc-sheet-title"[^>]*>Launching <span class="ticker">\$PIP<\/span><\/h2>/);
  // Open before the first step reports: the wallet is opening and step 1 is already in progress, never an idle sheet (MA-8).
  const opening = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} state={{ ...state, sheetOpen: true, publishStep: null }} />);
  assert.match(opening, /Opening your wallet…/);
  assert.deepEqual([...opening.matchAll(/<small>([^<]*)<\/small>/g)].map((match) => match[1]), ["In progress", "Next", ""]);
  // A paused launch: the error with its code on its own line, and no second line saying what was saved.
  const paused = renderToStaticMarkup(<LaunchSheet onLaunch={() => undefined} state={{ ...state, sheetOpen: true, publishStep: LAUNCH_PUBLISH_STEPS[1]!, publishError: "Launching could not finish. Code: launch_failed." }} />);
  assert.match(paused, /data-paused="true" data-published="false" data-stage="1"/);
  assert.match(paused, /role="alert">Launching could not finish\.<span class="err-code"> Code: launch_failed\.<\/span><\/p>/);
  // Said once: one muted line under the steps, not in the error.
  assert.equal(paused.match(/saved\b/g)?.length, 1);
  assert.match(paused, /<p class="[^"]*snote[^"]*">Your progress is saved\.<\/p>/);
  // The sheet's steps read as the review list's three signatures.
  const steps = [...sheet.matchAll(/<li [^>]*><span aria-hidden="true"[^>]*>[^<]*<\/span><span>(.*?)<\/span><small>/g)].map((match) => match[1]!.replace(/<[^>]+>/g, ""));
  assert.deepEqual(steps, state.draft.symbol ? [`Create $${state.draft.symbol}`, `Register $${state.draft.symbol}`, "Start trading"] : ["Create the coin", "Register the coin", "Start trading"]);
});

test("a step is checked only once it is finished, and Launch says only what is missing", () => {
  const done = ready();
  const state = { ...done, logoUrl: null, step: "review" as const, draft: { ...done.draft, name: "" } };
  const issues = issuesOf(state);
  const open = (step: LaunchStep) => issues.some((issue) => stepOfIssue(issue) === step);
  assert.deepEqual(LAUNCH_STEPS.filter((step) => stepDone(LAUNCH_STEPS, step, state.step, open)), ["curve", "details"]);
  assert.equal(launchBlockedReason(state, issues), "Add name and logo");
  const badSite = { ...done, step: "review" as const, draft: { ...done.draft, site: "not a website" } };
  assert.equal(launchBlockedReason(badSite, issuesOf(badSite)), "Fix the links to launch");
  assert.match(text(launchCard(state)), /Add name and logo/);
});


test("new drafts select a supported venue/fee for a Bluefin-only quote", () => {
  const rules = { ...RULES, quotes: [CREATE_TEST_SUI_QUOTE_TYPE] };
  const state = initialLaunchState({ rules, publish: { available: true, reasons: [] } });
  assert.equal(state.draft.venue, "bluefin");
  assert.ok(!issuesOf(state).some((issue) => ["venue", "pool_fee", "quote_type"].includes(issue.path)));
  const preserved = compatibleLaunchPool(state.draft, rules, CREATE_TEST_SUI_QUOTE_TYPE);
  assert.equal(preserved.venue, "bluefin");
  assert.equal(preserved.pool_fee, state.draft.pool_fee);
  const unsupported = compatibleLaunchPool({ ...state.draft, venue: "cetus", pool_fee: 12345 }, rules, CREATE_TEST_SUI_QUOTE_TYPE);
  assert.equal(unsupported.venue, "bluefin");
  assert.notEqual(unsupported.pool_fee, 12345);
});

test("a saved TSUI draft opens on SUI once TSUI is no longer admitted; other coins are left alone", () => {
  const { draft } = initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } });
  const stale = { ...draft, quote_type: CREATE_TEST_SUI_QUOTE_TYPE, venue: "bluefin" as const };
  const opened = admittedLaunchDraft(stale, RULES);
  assert.equal(opened.quote_type, CREATE_SUI_QUOTE_TYPE);
  assert.ok(!issuesOf({ ...ready(), draft: opened }).some((issue) => ["venue", "pool_fee", "quote_type"].includes(issue.path)));
  assert.equal(admittedLaunchDraft(draft, RULES), draft);
  assert.equal(admittedLaunchDraft(stale, { ...RULES, quotes: [] }), stale);
  const usdc = { ...draft, quote_type: USDC };
  assert.equal(admittedLaunchDraft(usdc, { ...RULES, quotes: [CREATE_SUI_QUOTE_TYPE] }), usdc);
});

test("an incomplete launch never claims readiness or renders an empty identity", () => {
  const state = { ...initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] } }), phase: "ready" as const, step: "curve" as const };
  assert.equal(launchName(launchCard({ ...state, ...NO_WALLET })), "Add name, ticker and logo");
});

test("loading reserves the single-column form and its final action", () => {
  const html = renderToStaticMarkup(<LaunchLoadingFields />);
  assert.match(html, /lc-wait/);
  assert.match(html, /summary.*data-transaction-form.*identity.*names.*pair.*settings.*Required balance.*Available.*Launch</);
  assert.doesNotMatch(html, /How it appears/);
});
