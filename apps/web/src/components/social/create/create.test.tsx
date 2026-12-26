import assert from "node:assert/strict";
import { readFileSync } from "#web/test/css-design-px.ts";
import test from "node:test";
import { liftCetusPauseForTest } from "#web/lib/cetus-paused.ts";

import { JSDOM } from "jsdom";
import postcss from "postcss";
import { renderToStaticMarkup } from "react-dom/server";

import { TickerText } from "#web/components/blast-ui/Ticker.tsx";
import { CREATE_QUOTE_TYPE, CREATE_START_MAX_AHEAD_MS, CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { utc } from "@blast/core/lib/format.ts";
import { minimumRaiseIssue } from "@blast/core/modules/social/create/minimum-raise.ts";
import { blankDraft, CREATE_DEFAULT_FEE_POLICY } from "@blast/core/modules/social/create/model.ts";

import { SocialViewerProvider } from "../SignInGate";
import { parseAllowlist } from "./allowlist-csv";
import { createStore, issuesOf, type CreateState } from "./create-store";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { checklistOf } from "./readiness-model";
import type { CreateQuote } from "@blast/core/modules/social/contracts/create.ts";
import { draftQuote } from "@blast/core/modules/social/create/model.ts";
import { valuation } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { pickerQuotes, QUOTE_PICKER_COPY, quotePickCloseMs, quoteRowHelp, quoteRowStep, quoteSwitchMessage } from "./quote-coins";
import { QuotePicker } from "./QuoteSheet";

import { fixLabel, presaleFeeText, publishOffLine, reviewLinks } from "./create-review-model";
import { presaleReviewGroups } from "./create-review-rows.tsx";

import { CREATE_STEPS, readStepHash, stepOf } from "./create-steps";
import { CreateView } from "./CreateView";
import { CreateLoading } from "./CreateLoading";

import { COVER_GUIDE, coverHint, walletLabel, fieldText, parseField, parseStartField, saleDayOptions, startFieldText } from "./create-field-model";
import { filledSample } from "../../../../../../packages/core/test/fixtures/social/create/create-fixtures.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

const BUCK = listedType("BUCK");
const BROOK = listedType("BROOK");
const VAULT = listedType("vaultBTC");

const WALLET = "0x3f9a8c21d04b7e91a2c5f6e8b3d0794c1e2a5b6f8d9c0e1f2a3b4c5d6e7b1c21";
const NOW = Date.UTC(2026, 9, 3, 18, 0, 0);
const addr = (tag: string) => `0x${tag.padStart(64, "0")}`;
/** Continue sent the creator to each step for what is missing on it. */
const EVERY_STEP = new Set(CREATE_STEPS);


test("fresh forms and repeat launches use an allowed quote without restoring completed inputs", () => {
  try {
    createStore.reset({ quotes: [CREATE_TEST_SUI_QUOTE_TYPE], ownerId: "creator" });
    assert.equal(createStore.get().draft.quote_type, CREATE_TEST_SUI_QUOTE_TYPE);
    assert.equal(createStore.get().draft.venue, "bluefin");
    createStore.set({ draft: { ...filledSample(), quote_type: CREATE_TEST_SUI_QUOTE_TYPE }, version: 1 });
    createStore.startNewDraft();
    assert.equal(createStore.get().draft.quote_type, CREATE_TEST_SUI_QUOTE_TYPE);
    assert.equal(createStore.get().draft.venue, "bluefin");
    assert.equal(createStore.get().draft.name, "");
    assert.equal(createStore.get().version, 0);
    createStore.reset({ quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE] });
    assert.equal(createStore.get().draft.quote_type, CREATE_SUI_QUOTE_TYPE);
    assert.equal(createStore.get().draft.venue, "bluefin");
    createStore.reset({ quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE] });
    assert.equal(createStore.get().draft.quote_type, CREATE_QUOTE_TYPE);
    assert.equal(createStore.get().draft.venue, "bluefin");
    createStore.set({ draft: filledSample() });
    createStore.startNewDraft();
    assert.equal(createStore.get().draft.venue, "bluefin");
    const saved = { ...filledSample(), quote_type: CREATE_TEST_SUI_QUOTE_TYPE };
    createStore.reset({ quotes: [CREATE_SUI_QUOTE_TYPE], draft: saved });
    assert.deepEqual(createStore.get().draft, saved, "unfinished amounts must not change when the policy changes");
  } finally {
    createStore.reset();
  }
});

test("a saved USDC draft asks for an allowed quote before opening publish", () => {
  const state = ready({ draft: filledSample(), quotes: [CREATE_TEST_SUI_QUOTE_TYPE], publish: { available: true }, tried: EVERY_STEP, step: "raise" });
  assert.deepEqual(issuesOf(state), [{ section: "raise", path: "quote_type", message: "Choose an available raise coin" }]);
  assert.match(view(state), /Choose an available raise coin/);
  const picker = renderToStaticMarkup(<QuotePicker state={{ ...state, quoteOpen: true }} />);
  assert.doesNotMatch(picker, /data-q="USDC"/);
  assert.match(picker, /data-q="TEST_SUI"/);
});

test("the Create route fallback never renders a previous session's draft", () => {
  createStore.reset({ phase: "ready", draft: { ...blankDraft(), name: "Previous private draft" } });
  const html = renderToStaticMarkup(<CreateLoading />);
  assert.doesNotMatch(html, /Previous private draft/);
  assert.match(html, /<fieldset[^>]*disabled=""[^>]*inert=""/);
  assert.match(html, /Loading your draft/);
});

function ready(patch: Partial<CreateState> = {}): CreateState {
  createStore.reset({
    phase: "ready",
    draftId: "00000000-0000-4000-8000-0000000000f1",
    version: 1,
    fees: CREATE_DEFAULT_FEE_POLICY,
    cetusTiers: { [CREATE_QUOTE_TYPE]: [[200, 10_000]], [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
    bluefinOptions: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
    publish: { available: false, reasons: ["presale_not_deployed", "coin_template_missing"] },
    presaleFeeMist: 10_000_000_000n,
    selfAddress: WALLET,
    nowMs: NOW,
    ...patch,
  });
  return createStore.get();
}

const view = (state: CreateState) =>
  renderToStaticMarkup(<SocialViewerProvider signedIn={state.phase !== "visitor"} sessionPending={state.phase === "loading"}><CreateView onList={() => undefined} onLogo={() => undefined} onPublish={() => undefined} onRetry={() => undefined} signIn={<a href="/sign-in">Sign in</a>} state={state} /></SocialViewerProvider>);
/** Review's form: every group of terms, what publishing costs, and Publish. */
const publishing = (state: CreateState) => view({ ...state, step: "review" }).split('<section aria-label="Publish presale"')[1] ?? "";
/** A review group's rows by name, and the wallets under them. */
function reviewGroup(state: CreateState, title: string) {
  const group = presaleReviewGroups({ ...state, allowlistWallets: null }, issuesOf(state)).find((each) => each.title === title)!;
  return { ...group, facts: Object.fromEntries(group.rows.map(({ label, value }) => [label, words(renderToStaticMarkup(<>{value}</>)).trim()])) };
}
const publishButton = (html: string) => html.match(/<button[^>]*>(?:(?!<\/button>).)*Publish for 10 SUI(?:(?!<\/button>).)*<\/button>/s)?.[0] ?? "";
const errors = (html: string) => [...html.matchAll(/data-err="([^"]+)" id="[^"]+" role="status">(?:<svg.*?<\/svg>)?([^<]+)</g)].map((match) => `${match[1]}:${match[2]}`);
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** A switch's choices as `[text, picked]`. */
const choices = (html: string, label: string) =>
  [...(html.match(new RegExp(`<div role="radiogroup" aria-label="${label}".*?</div>`, "s"))?.[0] ?? "")
    .matchAll(/<button[^>]*aria-checked="(true|false)"[^>]*>(.*?)<\/button>/g)].map(([, on, text]) => [text!.replace(/<[^>]+>/g, ""), on]);
const section = (html: string, id: string) => html.match(new RegExp(`<section[^>]*data-sec="${id}" id="cr-${id}"[^>]*>(.*?)</section>`, "s"))?.[1] ?? "";

const checked = (html: string) => [...(html.match(/<nav aria-label="Steps"[^>]*>(.*?)<\/nav>/s)?.[1] ?? "").matchAll(/<a [^>]*><svg[^>]*>.*?<\/svg>([^<]+)<\/a>/g)].map((match) => match[1]);

test("the presale raise field requires at least 1,000 USDC for a new publish", () => {
  const state = ready({ draft: { ...filledSample(), target: 999.99 }, publish: { available: true }, tried: EVERY_STEP, step: "raise" });
  assert.match(view(state), /Set a target of at least 1,000\sUSDC/);
  assert.deepEqual(issuesOf({ ...state, draft: { ...state.draft, target: 1_000 } }), []);
  assert.deepEqual(issuesOf({ ...state, publishLocked: true }), []);
});

test("the presale raise minimum uses the selected coin’s price and the form’s precision", () => {
  const state = ready({
    draft: { ...filledSample(), quote_type: CREATE_SUI_QUOTE_TYPE, target: 292.39 },
    quotes: [CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE, VAULT],
    publish: { available: true },
    raiseQuotePrice: { quoteType: CREATE_SUI_QUOTE_TYPE, usd: "3.42" },
    tried: EVERY_STEP,
    step: "raise",
  });
  assert.match(view(state), /Set a target of at least 292\.4\sSUI/);
  assert.deepEqual(issuesOf({ ...state, draft: { ...state.draft, target: 292.4 } }), []);

  const vault = { ...state, draft: { ...state.draft, quote_type: VAULT, target: 0.01 } };
  assert.match(view(vault), /No price yet. Wait, or pick another coin/);
  const priced = { ...vault, raiseQuotePrice: { quoteType: VAULT, usd: "96000" } };
  assert.match(view(priced), /Set a target of at least 0\.0105\svaultBTC/i);
  const funded = { ...priced, draft: { ...priced.draft, target: 0.0105 } };
  assert.equal(issuesOf(funded).some((issue) => issue.path === "target"), false);
});

test("presale creation flags slurs in public text and allows an ordinary name after correction", () => {
  const state = ready({
    draft: { ...filledSample(), name: "NiGg3R Coin", symbol: "SP1C", tagline: "A w.e.t.b.a.c.k. coin" },
    publish: { available: true },
    tried: EVERY_STEP,
    step: "token",
  });
  assert.deepEqual(errors(view(state)), [
    "name:Remove the slur from the name.",
    "symbol:Remove the slur from the ticker.",
  ]);
  assert.deepEqual(errors(view({ ...state, step: "details" })), ["tagline:Remove the slur from the short description."]);
  assert.match(words(publishing(state)), /Change the name/);
  const corrected = { ...state, draft: { ...state.draft, name: "Spice and Sniggers", symbol: "SPICE", tagline: "A community coin" } };
  assert.deepEqual(issuesOf(corrected), []);
});

test("the four steps, as the boards name them: the step bar checks each finished step before the current one and holds the thumb on it", () => {
  for (const [step, title, done] of [["token", "Create a presale", []], ["raise", "Create a presale", ["Coin"]], ["details", "Create a presale", ["Coin", "Raise"]], ["review", "Review", ["Coin", "Raise", "Details"]]] as const) {
    const html = view(ready({ draft: filledSample(), step }));
    assert.match(html, new RegExp(`<h1>${title}</h1>`));
    const bar = html.match(/<nav aria-label="Steps"[^>]*>(.*?)<\/nav>/s)?.[1] ?? "";
    assert.deepEqual([...bar.matchAll(/<a (aria-current="page" )?href="#(\w+)"[^>]*>(.*?)<\/a>/g)].map((match) => match[2]), ["token", "raise", "details", "review"]);
    assert.equal(bar.match(/aria-current="page" href="#(\w+)"/)?.[1], step);
    assert.deepEqual(checked(html), done);
  }
  // Passing a step is not finishing it: a coin with no name stays unchecked.
  assert.deepEqual(checked(view(ready({ draft: { ...filledSample(), name: "" }, step: "details" }))), ["Raise"]);
  // One column: the page asks the shell for no right column.
  assert.doesNotMatch(view(ready()), /data-shell-aside/);
});

test("each step holds its board's cards, in order, with no error shown before a field is left", () => {
  const titles = (html: string) => [...html.matchAll(/<section[^>]*data-sec="([a-z]+)"[^>]*>/g)].map((match) => match[1]);
  assert.deepEqual(titles(view(ready({ step: "token" }))), ["token"]);
  const raise = view(ready({ step: "raise" }));
  assert.deepEqual(titles(raise), ["raise", "launch", "join", "split", "rsplit", "fees"]);
  assert.deepEqual([...raise.matchAll(/id="cr-[a-z]+-title">([^<]+)</g)].map((match) => match[1]), ["Who can join", "Token split", "Raise split", "Trading fees"]);
  // What a creator sets on every presale stays open; each part with several settings of its own is one folded row that shows its value on one short line, its label at most six words.
  const rows = [...raise.matchAll(/<section[^>]*data-sec="([a-z]+)"[^>]*><h2[^>]*><button[^>]*aria-expanded="(true|false)"[^>]*>.*?id="cr-[a-z]+-title">([^<]+)<\/span> <span[^>]*><span[^>]*>· <\/span>([^<]+)<\/span>/g)].map(([, id, open, title, value]) => `${id} ${open === "true" ? "open" : "folded"}: ${title} · ${value}`);
  assert.deepEqual(rows, [
    "join folded: Who can join · Anyone, 30,000 max",
    "split folded: Token split · Buyers 45%, Blast 1%",
    "rsplit folded: Raise split · Pool 75%, Blast 2%",
    "fees folded: Trading fees · Holders 50%, you 50%",
  ]);
  const erring = view(ready({ step: "raise", tried: EVERY_STEP }));
  // Shown errors (the wallets in both splits) open exactly the rows that hold them.
  assert.deepEqual(errors(erring).map((error) => error.split(".")[0]), ["token_recipients", "token_recipients", "raise_recipients"]);
  assert.deepEqual([...erring.matchAll(/<section[^>]*data-sec="([a-z]+)"[^>]*><h2[^>]*><button[^>]*aria-expanded="true"/g)].map((match) => match[1]), ["split", "rsplit"]);
  for (const row of rows) assert.ok(row.split(": ")[1]!.split(" · ")[0]!.split(" ").length <= 6, row);
  assert.deepEqual(titles(view(ready({ step: "details" }))), ["details", "links"]);
  assert.deepEqual(errors(raise), []);
  assert.ok(raise.indexOf("Raised in") < raise.indexOf('aria-label="Pool venue"'));
  assert.ok(raise.indexOf('aria-label="Pool venue"') < raise.indexOf('aria-label="Pool fee"'));
  assert.match(raise, /Closes 3 days after you publish\./);
  assert.match(raise, /data-f="start_ms"[^>]*type="datetime-local"[^>]*value=""/);
  assert.match(raise, /Leave it empty to open when you publish\./);
  assert.match(words(raise), /If all pay the minimum: 300,000 USDC 30,000 wallets · Enough for the target/);
  assert.match(words(raise), /450,000,000 tokens/, "a coin with no ticker yet");
  assert.equal(words(raise).match(/187,500 USDC/g)?.length, 2, "the pool's dollars stand with the pool and in the raise split");
  assert.match(raise, new RegExp(`<b class="[^"]*cr-me[^"]*">You</b><span class="[^"]*cr-wallet[^"]*">${WALLET.slice(0, 10)}…${WALLET.slice(-8)}</span>`));
  assert.match(raise, /<b class="[^"]*cr-me[^"]*">Holders<\/b><span class="[^"]*cr-wallet[^"]*">Daily rewards to eligible holders<\/span>/);
});

test("limits that lift as the sale opens warn that no wallet ever has a maximum", () => {
  const lifted = (days: 1 | 3) => view(ready({ draft: { ...filledSample(), days, lift: true, lift_hours: 24 }, step: "raise" }));
  assert.match(lifted(1), /<\/svg>No wallet ever has a maximum</);
  assert.doesNotMatch(lifted(3), /No wallet ever has a maximum/);
});

test("a raise split that leaves the pool nothing says so at once, with no check mark", () => {
  const split = (bps: number) => section(view(ready({ draft: { ...filledSample(), raise_recipients: [{ ...filledSample().raise_recipients[0]!, bps }] }, step: "raise" })), "rsplit");
  assert.match(split(9_799), /cr-total ok/);
  assert.doesNotMatch(split(9_799), /No share left/);
  for (const [bps, pill] of [[9_800, "Pool 0%"], [9_900, "101% of 100%"]] as const) {
    assert.match(split(bps), /No share left for the pool/);
    assert.match(split(bps), new RegExp(`cr-total bad[^>]*><svg.*?</svg>${pill}<`));
  }
});

test("steps map to the checked sections, and hashes (old section links included) open their step", () => {
  assert.equal(stepOf("token"), "token");
  assert.equal(stepOf("token", "tagline"), "details");
  assert.equal(stepOf("links"), "details");
  for (const section of ["raise", "join", "launch", "split", "rsplit", "fees"] as const) assert.equal(stepOf(section), "raise");
  assert.deepEqual(readStepHash("#raise"), { step: "raise", section: null });
  assert.deepEqual(readStepHash("#cr-join"), { step: "raise", section: "join" });
  assert.deepEqual(readStepHash("#cr-links"), { step: "details", section: "links" });
  assert.deepEqual(readStepHash("#cr-token"), { step: "token", section: "token" });
  assert.equal(readStepHash("#elsewhere"), null);
  assert.equal(readStepHash(""), null);
});

test("Bluefin is selected by default; Cetus stays a choice once it works", (t) => {
  liftCetusPauseForTest(true); // Cetus's own behaviour, back when the pause ends.
  t.after(() => liftCetusPauseForTest(false));
  const selections = (html: string) => choices(html, "Pool venue");
  assert.equal(blankDraft().venue, "bluefin");
  assert.deepEqual(selections(view(ready({ step: "raise" }))), [["Cetus", "false"], ["Bluefin", "true"]]);
  assert.deepEqual(selections(view(ready({ draft: { ...blankDraft(), venue: "cetus" }, step: "raise" }))), [["Cetus", "true"], ["Bluefin", "false"]]);
});

test("Launch exposes both timings without lifting limits and review shows the selected timing", () => {
  for (const launch_when_filled of [true, false]) {
    const html = view(ready({ draft: { ...filledSample(), launch_when_filled }, step: "raise" }));
    const launch = section(html, "launch");
    assert.deepEqual(choices(launch, "Launch timing"), [
      ["At target", String(launch_when_filled)], ["At scheduled end", String(!launch_when_filled)],
    ]);
    assert.match(html, launch_when_filled ? /Closes at the target, or 3 days after you publish/ : /Closes 3 days after you publish/);
    assert.doesNotMatch(html, /aria-label="Stop at the target"/);
    const state = ready({ draft: { ...filledSample(), launch_when_filled } });
    assert.equal(reviewGroup(state, "Pool").facts["Can launch"], launch_when_filled ? "At the target" : "At the scheduled end");
    const raise = reviewGroup(state, "Raise").facts;
    assert.deepEqual([raise["Closes"], raise["Latest close"]], launch_when_filled ? ["At the target", "3 days after it opens"] : ["3 days after it opens", undefined]);
  }
  const lifted = view(ready({ draft: { ...filledSample(), launch_when_filled: true, lift: true }, step: "raise" }));
  const [stops = ""] = lifted.match(/<button[^>]*aria-label="Stop at the target"[^>]*>/) ?? [];
  assert.ok(/ disabled/.test(stops) && stops.includes('aria-checked="true"'), `it stops there by itself, and its row keeps its place: ${stops}`);
  assert.match(lifted, /Stops at the target; the pool can launch once it fills\./);
});

test("the coin card offers only 6 and 9 decimals, with nothing to unfold first, defaults to 9, and keeps the selected precision in review", () => {
  const defaults = view(ready());
  assert.doesNotMatch(defaults, /aria-expanded/);
  assert.deepEqual(choices(defaults, "Coin decimals"), [["6", "false"], ["9", "true"]]);
  const selected = reviewGroup(ready({ draft: { ...filledSample(), decimals: 6 } }), "Coin").facts;
  assert.deepEqual([selected["Decimals"], selected["After launch"]], ["6", "Fixed supply"]);
});

test("reserved coin names and tickers show actionable errors in the form and review checklist", () => {
  const state = ready({ draft: { ...filledSample(), name: " bLaSt ", symbol: "SUI" }, tried: EVERY_STEP });
  const html = view(state);
  assert.deepEqual(errors(html), [
    "name:This name belongs to another coin",
    "symbol:This ticker belongs to another coin",
  ]);
  assert.match(html, /aria-describedby="cr-error-name" aria-invalid="true" aria-label="Name"/);
  assert.match(html, /aria-describedby="cr-error-symbol" aria-invalid="true" aria-label="Ticker"/);
  assert.doesNotMatch(html, />Available</);
  assert.equal(issuesOf(state).length, 2);
  // A valid ticker reads as available, in ink, never green.
  assert.match(view(ready({ draft: filledSample() })), /<span class="[^"]*cr-ok[^"]*"><svg[^>]*>.*?<\/svg>Available<\/span>/);
});

test("a ticker the coin's package cannot carry says so at the field, before Publish", () => {
  const said = (symbol: string) => errors(view(ready({ draft: { ...filledSample(), symbol }, touched: new Set(["symbol"]) })));
  assert.deepEqual(said("100X"), ["symbol:Start with a letter"]);
  assert.deepEqual(said("NEW"), ["symbol:Sui uses this word itself"]);
  assert.deepEqual(said("X100"), []);
});

test("UI-20: a left field shows its error; after Review every error shows (the design's crTouched / crTried)", () => {
  const touched = view(ready({ touched: new Set(["name"]) }));
  assert.deepEqual(errors(touched), ["name:Add a name"]);
  assert.match(touched, /data-ui-field="" data-ui-size="lg" class="[^"]*cr-in[^"]* bad"><input aria-describedby="cr-error-name" aria-invalid="true" aria-label="Name"/);
  assert.deepEqual(errors(view(ready({ tried: EVERY_STEP }))), ["name:Add a name", "symbol:Add a ticker"]);
  assert.deepEqual(errors(view(ready({ tried: EVERY_STEP, step: "raise" }))), [
    "token_recipients.0.address:Add Team&#x27;s Sui address",
    "token_recipients.1.address:Add Treasury&#x27;s Sui address",
    "raise_recipients.0.address:Add Team&#x27;s Sui address",
  ]);
});

test("the figures sit on top of Raise, what is left sits above Details' buttons, and Review ends with the payment", () => {
  const raise = view(ready({ step: "raise" }));
  // Market caps, never per-token prices (owner ruling, 2026-12-17).
  assert.match(words(raise), /Entry MCap \$556K Pool opens at \$625K Pool price 12.5% above entry/);
  assert.doesNotMatch(raise, /FDV/);
  assert.match(raise, />Back<\/button>.*>Continue to details<\/button>/s);
  const details = view(ready({ step: "details" }));
  assert.match(details, /<span role="status">Complete required fields<\/span>/);
  assert.doesNotMatch(details, /cr-meter/, "the step bar shows progress; no meter repeats it (TS-2)");
  // Each to-do once (TS-2): the team's address both splits need is listed under the first.
  const todo = details.match(/<ul aria-label="Before publishing"[^>]*>(.*?)<\/ul>/s)?.[1] ?? "";
  assert.deepEqual([...todo.matchAll(/<button aria-label="([^"]+)"[^>]*>/g)].map((match) => match[1]), [
    "Coin: Add a name", "Coin: Add a ticker",
    "Token split: Add Team&#x27;s Sui address", "Token split: Add Treasury&#x27;s Sui address",
  ]);
  assert.doesNotMatch(view(ready({ phase: "loading", step: "details" })), /Before publishing|Ready to publish/, "an empty draft's to-do list never flashes while the draft loads");
  assert.deepEqual(issuesOf(ready({ draft: filledSample() })), []);
  assert.match(view(ready({ draft: filledSample(), step: "details" })), /<span class="sr-only" role="status">Nothing left to fix<\/span>/);
  const review = publishing(ready({ draft: filledSample(), publish: { available: true } }));
  assert.match(words(review), /Presale fee 10 SUI Fee refund None After publishing You can’t edit it .*Publish for 10 SUI/);
  // An allowlist just read in the browser (no root yet) counts for the form; the chain's checks wait for the server's summary.
  const listed = ready({ draft: { ...filledSample(), eligibility: "allowlist", allowlist_id: "00000000-0000-4000-8000-000000000a11" }, localAllowlist: { n: 1_200, min: 100, max: 5_000, quoteType: CREATE_QUOTE_TYPE }, step: "raise" });
  assert.deepEqual(issuesOf(listed), []);
  assert.match(view(listed), /1,200 wallets/);
});

test("UI-20: Review says publishing is off and keeps Publish disabled (OA-13); nothing is sent", () => {
  const html = view(ready({ draft: filledSample(), step: "review" }));
  assert.match(words(publishing(ready({ draft: filledSample() }))), /Publishing is off\. Check again/);
  assert.equal(publishButton(html), "", "the button says it is off, not what it would do");
  assert.doesNotMatch(words(html), /Available(?! now)/, "nothing to pay yet, so no balance is read");
  const state = ready({ draft: filledSample() });
  const tokens = reviewGroup(state, "Token split");
  assert.deepEqual(tokens.split?.portions.slice(0, 2).map(({ name, bps }) => [name, bps]), [["Buyers", 4_500], ["Pool", 3_000]]);
  assert.deepEqual([tokens.facts["Wallet 1 vests"], tokens.facts["Wallet 1 cliff"]], ["12 mo", "3 mo"]);
  assert.match(tokens.payees[0]!.label, /^1\. [\d.]+% · Team wallet$/);
  const fees = reviewGroup(state, "Trading fees");
  assert.deepEqual([fees.facts["Blast"], fees.facts["Holder rewards"]], ["15% of all fees", "Daily"]);
  assert.deepEqual([fees.split?.note, ...fees.split!.portions.map(({ name, bps }) => `${name} ${bps}`)], ["Of the other 85%", "Holders 5000", "You 5000"]);
  assert.equal(fees.payees[0]!.label, "1. 50% of the rest · You");
  assert.equal(publishOffLine(["quote_unavailable"]), "No allowed raise coin is available right now. Your draft is saved.");
  assert.equal(publishOffLine(["creation_policy"]), "Presale permissions couldn’t be read from Sui. Try again shortly. Your draft is saved.");
  assert.equal(publishOffLine(["quote_unavailable"], false), "No allowed raise coin is available right now.", "the paused sheet's note says it instead");
});

test("UI-20: the form stays visible for every session state but a failed load", () => {
  assert.match(view(ready({ phase: "visitor" })), />Sign in to save your draft<\/p>.*<a href="\/sign-in">Sign in<\/a>/s);
  const visiting = view(ready({ phase: "visitor" }));
  assert.ok(visiting.indexOf("Sign in to save your draft") > visiting.lastIndexOf("data-sec="), "it stands under the form, which it never moves");
  const gone = view(ready({ phase: "gone" }));
  assert.match(gone, /role="alert"><p class="[^"]*">This draft no longer exists<\/p>.*Start a new one<\/button>/s);
  assert.doesNotMatch(gone, /data-sec=|Try again/);
  assert.match(view(ready({ phase: "error" })), /role="alert"><p class="[^"]*">Your draft couldn’t load<\/p>.*Try again<\/button>/s);
  assert.match(view(ready({ phase: "error" })), /<span class="err-code" data-code-only="">Code: request_failed\.<\/span>/, "the draft-load error is its title and the code line only");
  assert.doesNotMatch(view(ready({ phase: "error" })), /Check your connection/);
  for (const step of ["token", "raise", "details", "review"] as const) {
    // A draft that could not load replaces the step (as Launch does): nothing to fill in or continue.
    const failed = view(ready({ phase: "error", step }));
    assert.match(failed, /Your draft couldn’t load/);
    assert.doesNotMatch(failed, /data-sec=|<fieldset|Continue to|aria-label="Publishing"/, `no form on ${step}`);
  }
  assert.match(view(ready({ phase: "error", errorMessage: "Your account could not load. Try again." })), /Your account could not load\. Try again\./, "a sentence that says more than the title stays");
  const loading = view(ready({ phase: "loading" }));
  assert.match(loading, /<fieldset[^>]*aria-busy="true"[^>]*disabled=""[^>]*inert=""/);
  assert.deepEqual([...loading.matchAll(/data-sec="([a-z]+)"/g)].map((match) => match[1]), ["token"]);
  assert.match(loading, /<button aria-disabled="true"[^>]*aria-busy="true"><span aria-label="Loading your draft"[^>]*role="status">/);
  assert.doesNotMatch(view(ready()), /<fieldset[^>]*disabled/);
  const visitor = view(ready({ phase: "visitor", step: "raise" }));
  assert.ok(visitor.includes("data-sec="));
  assert.doesNotMatch(visitor, /<fieldset[^>]*disabled/);
  assert.match(visitor, /Sign in to save/);
});


test("an allowlist with any invalid row is blocked instead of skipping or changing values", () => {
  const parsed = parseAllowlist(["address,usdc", `${addr("a1")}, $1,000`, `${addr("A1")},50`, "0x12,10", `${addr("b2")};250.5`, `${addr("c3")}\t0`, ""].join("\n"));
  assert.deepEqual(parsed.errors.map((error) => error.line), [2, 4, 6]);
  assert.equal(parsed.csv, "");
  assert.equal(parsed.errorCount, 3);
  const clean = parseAllowlist(`${addr("a1")},1000\n${addr("b2")};250.5\n`);
  assert.deepEqual([clean.n, clean.min, clean.max, clean.errorCount], [2, 250.5, 1000, 0]);
  assert.equal(clean.csv, `wallet,cap\n${addr("a1")},1000000000\n${addr("b2")},250500000\n`);
  assert.equal(parseAllowlist("nothing here").n, 0);
});

test("UI-20: fields type and show as the design's crIn does", () => {
  assert.equal(parseField("sym", "mr-dn1"), "MRDN1");
  assert.equal(parseField("money", "$25,000.555"), 25_000.56);
  assert.equal(parseField("int", "1,000,000,000 tokens"), 1_000_000_000);
  assert.equal(parseField("int", "99999999999999", 655_360), 655_360);
  assert.equal(parseField("pct", "19.5%"), 1_950);
  assert.equal(parseField("addr", "  0xabc "), "0xabc");
  assert.equal(fieldText("pct", 1_950), "19.5");
  assert.equal(fieldText("money", 250_000), "250,000");
  assert.equal(fieldText("int", 30_000), "30,000");
});

test("the Opens field reads and writes the start in the browser's time, by the minute; blank or unfinished opens at publish", () => {
  const at = new Date(2026, 9, 30, 18, 5).getTime();
  assert.equal(startFieldText(null), "");
  assert.equal(startFieldText(at), "2026-10-30T18:05");
  assert.equal(parseStartField("2026-10-30T18:05"), at);
  assert.equal(parseStartField(startFieldText(at)), at);
  assert.equal(parseStartField(""), null);
  assert.equal(parseStartField("2026-10-30"), null);
  assert.equal(parseStartField("soon"), null);
});

test("Raise's Opens: a scheduled start shows in the field, its help, the close and Review; one already past or over 90 days ahead is an issue", () => {
  const DAY = 86_400_000;
  const start = Math.ceil((Date.now() + 2 * DAY) / 60_000) * 60_000;
  const draft = { ...filledSample(), start_ms: start };
  const startIssues = (start_ms: number | null) => issuesOf(ready({ draft: { ...filledSample(), start_ms } })).filter((issue) => issue.path === "start_ms");
  assert.deepEqual(startIssues(null), []);
  assert.deepEqual(startIssues(start), []);
  assert.deepEqual(startIssues(Date.now() - 60_000), [{ section: "raise", path: "start_ms", message: "Pick a time from now on" }]);
  assert.deepEqual(startIssues(Date.now() + CREATE_START_MAX_AHEAD_MS + DAY), [{ section: "raise", path: "start_ms", message: "Open within 90 days" }]);

  const raise = view(ready({ draft, step: "raise" }));
  assert.match(raise, new RegExp(`data-f="start_ms"[^>]*min="${startFieldText(NOW)}" type="datetime-local"[^>]*value="${startFieldText(start)}"`));
  assert.match(raise, new RegExp(`Opens ${utc(start)}\\.`));
  assert.match(raise, new RegExp(`Closes ${utc(start + draft.days * DAY)}\\.`), "the window runs from the scheduled start");
  assert.deepEqual(errors(raise), []);

  const late = view(ready({ draft: { ...filledSample(), start_ms: Date.now() - 60_000 }, tried: EVERY_STEP, step: "raise" }));
  assert.ok(errors(late).includes("start_ms:Pick a time from now on"));
  assert.match(late, /aria-describedby="[^"]*-opens-help cr-error-start_ms" aria-invalid="true" data-f="start_ms"/);

  const rows = (start_ms: number | null) => reviewGroup(ready({ draft: { ...filledSample(), start_ms } }), "Raise").facts;
  assert.equal(rows(null)["Opens"], "When you publish");
  assert.equal(rows(start)["Opens"], utc(start));
  assert.equal(rows(start)["Runs for"], `${draft.days} days`);
  assert.equal(rows(start)["Closes"], utc(start + draft.days * DAY));
});

test("Publish names the first gap of an incomplete draft instead of its price; a complete one can publish with no checkbox", () => {
  const open = { publish: { available: true } as const };
  const pending = publishing(ready(open));
  assert.equal(publishButton(pending), "");
  assert.match(pending, /<button[^>]*>(?:(?!<\/button>).)*Add a name/s);
  const complete = view(ready({ ...open, draft: filledSample(), step: "review" }));
  assert.doesNotMatch(complete, /type="checkbox"|I understand|can’t change/);
  assert.equal(words(complete).match(/After publishing You can’t edit it/g)?.length, 1);
});

test("the review shows a long name and ticker in full: the ticker breaks only when it cannot fit, nothing is cut to an ellipsis", () => {
  const symbol = "ABCDEFGHIJKLMNOPQRSTUVWXYZ_12345";
  const html = view(ready({ draft: { ...filledSample(), symbol }, step: "review" }));
  assert.match(words(html), new RegExp(`Meridian \\$${symbol}`));
  assert.doesNotMatch(html, /title="[^"]*ABCDEFGHIJ/);
  const css = readFileSync(new URL("../../blast-ui/blast-ui.css", import.meta.url), "utf8");
  // One shared ticker class: whole when it fits its line, broken anywhere only when it cannot, never clipped.
  assert.match(css, /\[data-blast-ui\] \.ticker \{ min-width: 0; overflow-wrap: anywhere; \}/);
  assert.doesNotMatch(css, /\.ticker[^{]*\{[^}]*(nowrap|overflow: hidden|ellipsis)/);
  // A money sentence sets each whole-word ticker in the shared class, and its box may shrink below that word.
  assert.equal(renderToStaticMarkup(<TickerText symbols={[symbol, "SUI"]} text={`You pay 1 SUI, and get at least 89.9M ${symbol}.`} />),
    `You pay 1 <span class="ticker">SUI</span>, and get at least 89.9M <span class="ticker">${symbol}</span>.`);
  assert.equal(renderToStaticMarkup(<TickerText symbols={["PI"]} text="PIP costs 1 PI." />), 'PIP costs 1 <span class="ticker">PI</span>.');
});

test("the review marks an empty wallet, and a signed-out creator is only asked to sign in", () => {
  const sample = filledSample();
  const draft = { ...sample, token_recipients: sample.token_recipients.map((row) => ({ ...row, address: "" })) };
  const open = { publish: { available: true } as const, step: "review" as const };
  const state = ready({ ...open, draft });
  const signedOut = publishing(ready({ ...open, draft, phase: "visitor" }));
  assert.match(words(signedOut), /Sign in/);
  const split = reviewGroup(state, "Token split");
  assert.deepEqual(split.payees.map((row) => row.address), ["", ""]);
  // Review opens no group by itself: a group that needs a fix says so on its own line.
  assert.deepEqual([split.warning, reviewGroup(state, "Raise split").warning, reviewGroup(state, "Pool").warning], ["Check token split", undefined, undefined]);
  const review = view(state);
  assert.equal(review.match(/aria-expanded="true"/g)?.length ?? 0, 0);
  assert.match(words(review), /Check token split/);
  // The name stands above the groups, so a missing one marks none of them.
  assert.equal(reviewGroup(ready({ ...open, draft: { ...sample, name: "", symbol: "" } }), "Coin").warning, undefined);
});

test("a blocked Publish says the first thing to fix, short enough for its button", () => {
  const sample = filledSample();
  const first = (change: Partial<typeof sample>) => {
    const state = ready({ publish: { available: true }, draft: { ...sample, ...change } });
    return fixLabel(state.draft, issuesOf(state)[0]!);
  };
  assert.equal(first({ name: "" }), "Add a name");
  assert.equal(first({ symbol: "A" }), "Change the ticker");
  assert.equal(first({ site: "not a link" }), "Fix the website link");
  assert.equal(first({ target: 0 }), "Set a target");
  assert.equal(first({ target: 5 }), "Set a target of at least 1,000\u00a0USDC");
  const dear = fixLabel(sample, { section: "raise", path: "target", message: "Set a target of at least 100,000,000,000\u00a0BLUB." });
  assert.equal(dear, "Raise the target", "a minimum too long for the button");
  const cheap = minimumRaiseIssue({ target: 10_000_000_000, quote_type: CREATE_SUI_QUOTE_TYPE }, "0.00000005")!;
  assert.equal(fixLabel(sample, cheap), "Use another raise coin", "no allowed target is worth the minimum");
  assert.equal(first({ eligibility: "open", min_commitment: 1, wallet_cap: 5_000, max_wallets: 100 }), "Make the wallets reach the target");
  assert.equal(first({ holders_bps: sample.holders_bps - 100 }), "Make the fee shares 100%");
  assert.equal(fixLabel(sample, { section: "fees", path: "fee_total", message: "Each fee share needs its own wallet" }), "Give each fee share its own wallet");
  assert.equal(first({ eligibility: "open", min_commitment: 9, wallet_cap: 5 }), "Lower the minimum");
  assert.equal(first({ buyers_bps: sample.buyers_bps - 100 }), "Make the token split 100%");
  assert.equal(first({ token_recipients: sample.token_recipients.map((row) => ({ ...row, address: "" })) }), "Add a team wallet");
  assert.equal(first({ token_recipients: sample.token_recipients.map((row) => ({ ...row, address: "0x12" })) }), "Fix the team wallet");
});

test("a recipient's wallet label gains \" wallet\" only when it doesn't already end in it", () => {
  assert.equal(walletLabel("Treasury"), "Treasury wallet");
  assert.equal(walletLabel("Team Wallet"), "Team Wallet");
  assert.equal(walletLabel(" multisig WALLET "), "multisig WALLET");
  assert.equal(walletLabel("Wallets"), "Wallets wallet");
});

test("disabled words, the current step and the switch's off edge stay readable", () => {
  const controls = readFileSync(new URL("../../blast-ui/Controls.module.css", import.meta.url), "utf8");
  const create = readFileSync(new URL("./create.module.css", import.meta.url), "utf8");
  // Muted on the track: 4.77:1 light, 5.85:1 dark; faint was 2.18:1 and 2.81:1.
  assert.match(controls, /\.button:disabled \{ background:var\(--track\); color:var\(--muted\);/);
  // The current step is ink with the page colour inside and no edge, never pink.
  assert.match(create, /\[data-active="true"\] \.cr-launch-step-icon \{ background: var\(--ink\); color: var\(--bg\); border-color: transparent; \}/);
  // The off switch carries a muted edge against the card (5.62:1 light, 6.52:1 dark); on, the ink fill is enough.
  assert.match(create, /\.switch \{[^}]*box-shadow: inset 0 0 0 1px var\(--muted\);/);
  assert.match(create, /\.switch\[aria-checked="true"\] \{ background: var\(--ink\); box-shadow: none; \}/);
});

test("Review's last group lists the three signatures, with the ticker as Launch writes it", () => {
  const signatures = reviewGroup(ready({ draft: filledSample() }), "Signatures");
  assert.equal(signatures.value, "3 in your wallet");
  assert.deepEqual(Object.values(signatures.facts), ["Publish $MRDN", "Register the currency", "Create the presale"]);
});

test("Review shows the coin under its banner, its market caps and every group; the stepper is the one way back to edit", () => {
  const html = view(ready({ draft: filledSample(), step: "review", cover: { url: "https://blob.example/c.webp", width: 1_536, height: 512 } }));
  assert.match(html, /aria-label="Presale terms to review"[^>]*role="region"/);
  assert.match(html, /<img alt="Coin banner"[^>]*src="https:\/\/blob\.example\/c\.webp"/);
  assert.match(words(html), /Meridian \$MRDN .*Entry MCap \$556K Pool opens at \$625K Pool price 12.5% above entry/);
  const state = ready({ draft: filledSample() });
  const groups = presaleReviewGroups({ ...state, allowlistWallets: null }, []);
  assert.deepEqual(groups.map(({ title }) => title), ["Description & links", "Coin", "Raise", "Token split", "Raise split", "Pool", "Trading fees", "Signatures"]);
  assert.equal(groups[3]!.value, "Buyers 45%, Blast 1%");
  assert.equal(html.match(/aria-expanded="true"/g)?.length ?? 0, 0, "it opens none, so Review and Publish fit one phone screen");
  assert.doesNotMatch(html, /aria-label="Edit |cr-edit/);
  assert.doesNotMatch(view(ready({ draft: filledSample(), step: "review" })), /alt="Coin banner"/);
});

test("every row of the review fits one line of a small phone: a short name and one figure", () => {
  const longest = { vest: true, duration: 31_536_000_000, duration_unit: "milliseconds", cliff: 7_776_000_000, cliff_unit: "milliseconds" } as const;
  const sample = filledSample();
  const long = { ...sample, buyer_vesting: longest, token_recipients: sample.token_recipients.map((row) => ({ ...row, ...longest })), lift_access: "anyone" as const, target: 250_000.49, lift: true, eligibility: "open" as const, launch_when_filled: true, start_ms: NOW + 86_400_000 };
  for (const group of presaleReviewGroups({ ...ready({ draft: long }), allowlistWallets: null }, [])) for (const row of group.rows) {
    if (row.wide) continue;
    const value = words(renderToStaticMarkup(<>{row.value}</>)).trim();
    assert.ok(`${row.label}${value}`.length <= 36, `${row.label}: ${value}`);
  }
});

// ---- R3-25: the Links section and the cover, the preview's cover slot, the review's links ----

test("R3-25: Details carries the cover at 3:1 with its safe area, the description and the links, with the gate's copy, placeholders and prefixes", () => {
  const html = view(ready({ step: "details" }));
  const links = html.slice(html.indexOf('id="cr-links"'));
  assert.deepEqual([...links.matchAll(/<label class="[^"]*cr-label[^"]*" for="[^"]+">([^<]+)<\/label>/g)].map((match) => match[1]), ["Website", "X", "Telegram", "Docs", "Audit report"]);
  for (const placeholder of ["meridian.finance", "handle", "meridianfx", "docs.meridian.finance", "Link to the PDF or page"]) assert.match(links, new RegExp(`placeholder="${placeholder.replace(/\./g, "\\.")}"`));
  assert.match(links, /<span class="[^"]*pre[^"]*">@<\/span><input[^>]*aria-label="X handle"/);
  assert.match(links, /<span class="[^"]*pre[^"]*">t\.me\/<\/span><input[^>]*aria-label="Telegram"/);
  assert.match(words(html), /Links · Optional/);
  assert.match(html, /<span class="[^"]*cr-label[^"]*">Banner<\/span>/);
  assert.match(words(html), /Best size 3072 × 1024 px File JPG, PNG or WebP, 4 MB/, "the rows match the stored 3:1 banner and name the enforced 4 MB limit");
  assert.match(html, /<button aria-label="Upload banner"[^>]*>.*?Upload banner<\/span><\/button>/);
  assert.match(html, /<input accept="image\/png,image\/jpeg,image\/webp" hidden="" type="file" data-ui-file=""\/>/);
  assert.doesNotMatch(html, /Shown on phones/, "no picture yet, so there is no part of it to outline");
  assert.ok(!html.includes(">Remove<"));
  const covered = view(ready({ step: "details", cover: { url: "https://blob.example/draft-covers/c.webp", width: 1_536, height: 512 } }));
  assert.match(covered, /<div[^>]*class="[^"]*cr-cover-frame[^"]*has-cover[^"]*"><img alt="Banner preview" height="512" src="https:\/\/blob\.example\/draft-covers\/c\.webp" width="1536"\/>/);
  assert.match(covered, />Remove<\/button>/);
  assert.match(covered, /<button aria-label="Replace banner"[^>]*>.*?Replace<\/button>/);
});

test("R3-25-AC-2: each wrong link shows the gate's words once tried, and is a Links item on the checklist", () => {
  const draft = { ...filledSample(), site: "not a site", x_handle: "a".repeat(16), telegram: "abcd", docs_url: "ftp://docs", audit_url: "https://user@a.example" };
  const html = view(ready({ draft, tried: EVERY_STEP, step: "details" }));
  assert.deepEqual(errors(html).filter((error) => /^(site|x_handle|telegram|docs_url|audit_url):/.test(error)), [
    "site:Website isn&#x27;t a web address",
    "x_handle:X: up to 15 letters, digits or _",
    "telegram:Telegram: 5 to 32 letters, digits or _",
    "docs_url:Docs isn&#x27;t a web address",
    "audit_url:Audit report isn&#x27;t a web address",
  ]);
  assert.match(html, /aria-expanded="true"[^>]*data-ui-disclosure=""[^>]*>.*?Links/, "a shown link error opens the links");
  const links = checklistOf(issuesOf(createStore.get())).find((row) => row.section === "links")!;
  assert.deepEqual(links.open.map((issue) => issue.message), [
    "Website isn't a web address",
    "Docs isn't a web address",
    "Audit report isn't a web address",
    "X: up to 15 letters, digits or _",
    "Telegram: 5 to 32 letters, digits or _",
  ]);
});

test("R3-25-AC-5: the review lists the stored links, or None yet", () => {
  const draft = { ...filledSample(), site: "meridian.finance", x_handle: "meridianfx", telegram: "meridianfx", docs_url: "", audit_url: "http://audits.example/m.pdf" };
  assert.deepEqual(reviewLinks(draft), [
    ["Website", "https://meridian.finance"],
    ["X", "@meridianfx"],
    ["Telegram", "t.me/meridianfx"],
    ["Audit report", "https://audits.example/m.pdf"],
  ]);
  assert.deepEqual(reviewLinks(filledSample()), []);
  const about = reviewGroup(ready({ draft }), "Description & links");
  assert.equal(about.value, "5 added");
  assert.deepEqual(about.facts, Object.fromEntries(reviewLinks(draft)));
  assert.deepEqual(about.said, ["Onchain FX for stablecoins on Sui"]);
});

test("R3-25-AC-8: the launch card states only what the pool opens with; the Summary states the prices once", () => {
  const html = view(ready({ draft: filledSample(), step: "raise" }));
  const kv = html.match(/<dl class="[^"]*cr-kv[^"]*">(.*?)<\/dl>/s)?.[1] ?? "";
  assert.deepEqual([...kv.matchAll(/<div><dt>([^<]+)<\/dt>/g)].map((match) => match[1]), ["Pool opens with"]);
  assert.match(words(kv), /Pool opens with 300,000,000 MRDN \+ 187,500 USDC/);
});

/*
 * R3-42: the "Raise in" row, its picker and the Create menu's line, per the
 * gate (`crRow('Raised in', …)`, `openQuotePicker`, the Create menu).
 */
const SUI_PRICE = { usd_price: "3.42", as_of_ms: NOW - 60_000 };

test("R3-42-AC-1: the Raise card's first field is Raised in, a button naming the coin, with the gate's help line for each coin", () => {
  const usdc = view(ready({ draft: filledSample(), quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE], step: "raise" }));
  assert.match(usdc, /<button aria-haspopup="dialog" aria-label="Raised in USDC\. Change"[^>]*data-cr-quote="" data-f="quote_type"[^>]*data-ui-variant="field"[^>]*data-ui-disclosure=""[^>]*>/);
  assert.match(usdc, /<span aria-hidden="false">Buyers paying in SUI are swapped to USDC for them\.<\/span>/);
  const sui = view(ready({ draft: { ...filledSample(), quote_type: CREATE_SUI_QUOTE_TYPE, target: 120_000, wallet_cap: 7_300, min_commitment: 3, max_wallets: 40_000 }, quotes: [CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE], step: "raise" }));
  assert.match(sui, /aria-label="Raised in SUI\. Change"/);
  assert.match(sui, /<span aria-hidden="false">Buyers paying in USDC are swapped to SUI for them\.<\/span>/);
  assert.equal(quoteRowHelp("SUI"), "Buyers paying in USDC are swapped to SUI for them.");
  assert.equal(quoteRowHelp("USDC"), "Buyers paying in SUI are swapped to USDC for them.");
  // The card's figures follow the coin: no dollar figure is left in a SUI draft's Raise without a SUI price.
  const raise = sui.slice(sui.indexOf('data-sec="raise"'), sui.indexOf('data-sec="join"'));
  assert.doesNotMatch(words(raise), /\$[0-9]/);
  assert.match(words(sui), /If all pay the minimum: 120,000 SUI 40,000 wallets · Enough for the target/);
  // Every field that takes the raise coin shows its logo and ticker, dollars included.
  for (const [html, symbol] of [[usdc, "USDC"], [sui, "SUI"]] as const) {
    for (const path of ["target", "wallet_cap", "min_commitment"]) {
      const suffix = html.match(new RegExp(`data-f="${path}"[^>]*>(<span class="[^"]*suf[^"]*">.*?)</div>`))?.[1] ?? "";
      assert.match(suffix, /<(?:svg|img)/, `${path} shows the ${symbol} logo`);
      assert.equal(words(suffix).trim(), symbol, path);
    }
  }
  // With today's SUI price the target reads in dollars too.
  const priced = view(ready({ draft: { ...filledSample(), quote_type: CREATE_SUI_QUOTE_TYPE, target: 120_000 }, quotes: [CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE], suiPrice: { ...SUI_PRICE, usd_price: "3" }, raiseQuotePrice: { quoteType: CREATE_SUI_QUOTE_TYPE, usd: "3.42" }, step: "raise" }));
  assert.match(priced, /≈ \$410,400 today/);
  assert.doesNotMatch(usdc, /≈ \$/, "a target in dollars is not said twice");
});


test("R3-42-AC-1/5, R3-86-AC-2: the picker is oa41's sheet: Raise in, its lead, SUI then USDC as one grouped list with their subtitles, the draft's coin checked, and the footer", () => {
  const html = view(ready({ draft: filledSample(), quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE], suiPrice: SUI_PRICE, quoteOpen: true }));
  const text = words(html);
  assert.match(text, new RegExp(QUOTE_PICKER_COPY.title));
  assert.match(html, /<div aria-label="Raise in" class="[^"]*\bqp-list" role="radiogroup">/);
  // Six coins or fewer stay one unlabelled group with no search field, as the gate drew them.
  assert.match(html, /role="radiogroup"><section class="[^"]*\bqp-sect[^"]*"><div class="[^"]*\bqp-group/);
  assert.doesNotMatch(html, /Search coins|qp-glabel/);
  assert.deepEqual([...html.matchAll(/aria-checked="(true|false)"[^>]*data-q="([A-Z]+)"/g)].map((match) => `${match[2]}:${match[1]}`), ["SUI:false", "USDC:true"]);
  assert.match(text, /SUI Target and prices in SUI USDC Target and prices in dollars/);
  // Every row carries the check, shown only on the chosen one (CSS); no ink circle, no `on` fill.
  assert.equal([...html.matchAll(/<span aria-hidden="true" class="[^"]*\bqp-check"><svg[^>]*stroke-width="2.6"/g)].length, 2);
  assert.doesNotMatch(html, /qtick|cr-qpick/);
  assert.doesNotMatch(html, /<p class="[^"]*\bqp-foot">/);
  // Closed, there is no sheet.
  assert.doesNotMatch(view(ready({ draft: filledSample(), quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE], suiPrice: SUI_PRICE })), /aria-label="Raise in"/);
});

test("R3-86-AC-2: a pick closes the sheet a beat later (240 ms, none under reduced motion); ↑ / ↓ move between the rows and wrap", () => {
  assert.equal(quotePickCloseMs(false), 240);
  assert.equal(quotePickCloseMs(true), 0);
  assert.equal(quoteRowStep("ArrowDown", 0, 2), 1);
  assert.equal(quoteRowStep("ArrowDown", 1, 2), 0);
  assert.equal(quoteRowStep("ArrowUp", 0, 2), 1);
  assert.equal(quoteRowStep("ArrowUp", 1, 2), 0);
  assert.equal(quoteRowStep("ArrowUp", 0, 1), 0);
  assert.equal(quoteRowStep("ArrowLeft", 0, 2), null);
  assert.equal(quoteRowStep("Enter", 0, 2), null);
  assert.equal(quoteRowStep("ArrowDown", -1, 2), null, "focus on no row: the keys do nothing");
});

test("R3-86-AC-2: the grouped list's geometry is oa41's (8306–8322)", () => {
  const css = readFileSync(new URL("./create.module.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector: string) => {
    const at = css.indexOf(`:global([data-blast-ui]) ${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at)).trim();
  };
  assert.equal(rule(".qp-group"), "display: flex; flex-direction: column; border-radius: var(--r-sm); background: var(--raised); overflow: hidden;");
  assert.match(rule(".qp-row"), /gap: 13px; min-height: 64px; padding: 12px 16px;/);
  assert.match(rule(".qp-row + .qp-row::before"), /left: 63px; right: 0; height: 1px; background: var\(--hair-2\);/);
  assert.equal(rule(".qp-row .t b"), "font-size: 16px; font-weight: 600; letter-spacing: -.01em;");
  assert.equal(rule(".qp-row .t span"), "font-size: 13px; color: var(--muted);");
  assert.match(rule(".qp-check"), /width: 22px; height: 22px; .*color: var\(--ink\); opacity: 0; transform: scale\(\.6\);/);
  assert.equal(rule(".qp-check svg"), "width: 20px; height: 20px; stroke-width: 2.6;");
  assert.equal(rule('.qp-row[aria-checked="true"] .qp-check'), "opacity: 1; transform: none;");
  assert.match(css, /\.qp-row:hover \{ background: color-mix\(in oklab, var\(--ink\) 3%, var\(--raised\)\); \}/);
  assert.equal(rule(".qp-row:active"), "background: color-mix(in oklab, var(--ink) 8%, var(--raised)); transition-duration: 0s;");
  assert.match(rule(".qp-group .qp-row:focus-visible"), /box-shadow: inset 0 0 0 2px var\(--focus-color,var\(--ink\)\);/);
  assert.equal(rule(".qp-foot"), "margin: -8px 4px 0; font-size: 13px; line-height: 1.45; color: var(--muted); text-wrap: pretty;");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ :global\(\[data-blast-ui\]\) \.qp-check \{ transition: none; transform: none; \} \}/);
});

test("R3-42: with no SUI price the picker offers USDC only, and a SUI draft always lists its own coin", () => {
  assert.deepEqual(pickerQuotes([CREATE_QUOTE_TYPE], { quote_type: CREATE_QUOTE_TYPE }).map((quote) => quote.symbol), ["USDC"]);
  assert.deepEqual(pickerQuotes([CREATE_QUOTE_TYPE], { quote_type: CREATE_SUI_QUOTE_TYPE }).map((quote) => quote.symbol), ["SUI", "USDC"]);
  assert.deepEqual(pickerQuotes([CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE], { quote_type: CREATE_QUOTE_TYPE }).map((quote) => quote.symbol), ["SUI", "USDC"]);
  const html = renderToStaticMarkup(<QuotePicker state={ready({ draft: filledSample(), quotes: [CREATE_QUOTE_TYPE], suiPrice: null, quoteOpen: true })} />);
  assert.equal(html, "");
  const staticCurrency = view(ready({ draft: filledSample(), quotes: [CREATE_QUOTE_TYPE], step: "raise" }));
  assert.match(staticCurrency, /<span aria-label="Raised in USDC"/);
  assert.doesNotMatch(staticCurrency, /Raised in USDC\. Change|data-cr-quote|aria-label="Raise in"/);
});


test("the market caps come from the draft and fee policy, and a figure the draft can't make is a dash", () => {
  const draft = filledSample();
  const caps = (patch: Partial<CreateState>) => words(view(ready({ draft, step: "review", ...patch }))).match(/Entry MCap (.*?) Pool opens at (.*?) Pool price (.*?) (?:Description|Coin)/)!.slice(1);
  // Market caps, never per-token prices (owner ruling, 2026-12-17).
  assert.deepEqual(caps({}), ["$556K", "$625K", "12.5% above entry"]);
  assert.equal(caps({ draft: { ...draft, buyers_bps: 4_400 }, fees: { ...CREATE_DEFAULT_FEE_POLICY, token_bps: 200 } })[2], "10% above entry");
  assert.match(caps({ fees: { ...CREATE_DEFAULT_FEE_POLICY, raise_bps: 3_000 } })[2]!, /^29\.5% below entry$/);
  assert.deepEqual(caps({ draft: { ...draft, pool_bps: 0 } }).slice(1), ["—", "—"]);
  const pool = reviewGroup(ready({ draft }), "Pool").facts;
  assert.deepEqual([pool["Venue"], pool["Pool fee"], pool["Launch window"]], ["Bluefin", "1%", "7 days after close"]);
});

test("trading fee labels distinguish total fees from the remainder, including unequal coin fees", () => {
  const fees = { ...CREATE_DEFAULT_FEE_POLICY, lp_fee_meme_bps: 2_500, lp_fee_quote_bps: 2_500 };
  const html = view(ready({ draft: filledSample(), fees, step: "raise" }));
  const card = section(html, "fees");
  assert.match(card, /Blast fee<\/span><span class="[^"]*cr-tile-sub[^"]*">Trading fees<\/span>/);
  assert.equal([...card.matchAll(/37\.5% of all trading fees/g)].length, 2);
  assert.match(card, /Shares of the other 75%/);
  const unequal = section(view(ready({ draft: filledSample(), fees: { ...fees, lp_fee_meme_bps: 1_000 }, step: "raise" })), "fees");
  assert.equal([...unequal.matchAll(/45% token \/ 37\.5% USDC/g)].length, 2);
  assert.match(unequal, /<span class="[^"]*cr-tile-sub[^"]*">Token \/ USDC fees<\/span>/);
  assert.match(unequal, /Shares of the other 90% of token fees \/ 75% of USDC fees/);
});

test("the readiness checklist includes launch policy issues in its count and navigation", () => {
  const state = ready({ draft: { ...filledSample(), pool_fee: 999_999 }, step: "details" });
  const issues = issuesOf(state);
  assert.equal(issues.length, 1);
  assert.equal(checklistOf(issues).flatMap((group) => group.open).length, issues.length);
  const details = view(state);
  assert.match(details, /<button aria-label="Raise: Pick a fee Bluefin offers"/);
  assert.equal([...details.matchAll(/<li class="[^"]*\btodo\b[^"]*">/g)].length, 1, "only the Raise section is left to do");
  assert.match(view({ ...state, step: "raise" }), /<select aria-label="Pool fee" data-f="pool_fee"/);
});

test("the blank form keeps its placeholders", () => {
  const blank = view(ready());
  assert.match(blank, /placeholder="e.g. Meridian"/);
  assert.match(blank, /placeholder="e.g. MRDN"/);
  assert.match(blank, />Upload logo<\/span>/);
  assert.match(blank, /512 × 512 px · square PNG, JPG, GIF or WebP, up\u00a0to\u00a02\u00a0MB/);
  const raise = view(ready({ step: "raise" }));
  assert.match(raise, /Maximum participating wallets/);
  // A recipient's vesting is the same switch as the buyers'.
  assert.match(raise, /aria-checked="false" aria-label="Token split: Vesting for [^"]+" class="[^"]*switch[^"]*" role="switch"/);
  assert.doesNotMatch(raise, /Vesting off|all slots must reach the target/);
});


test("the fake quote is visibly labeled and uses configured DEX availability", () => {
  const state = ready({ draft: { ...filledSample(), quote_type: CREATE_TEST_SUI_QUOTE_TYPE }, quotes: [CREATE_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE], quoteOpen: true, step: "raise" });
  const html = view(state);
  assert.match(html, /TEST_SUI/);
  assert.match(html, /Fake coins for testing/);
  const raise = html.slice(html.indexOf('data-sec="raise"'), html.indexOf('data-sec="join"'));
  assert.match(words(raise), /TSUI/);
  assert.match(html, /Bluefin/);
  assert.match(html, /Cetus/);
  const picker = renderToStaticMarkup(<QuotePicker state={state} />);
  assert.match(picker, /Buyers need TSUI/);
  assert.match(picker, /has no real value/);
});



test("review shows independently selected cliff and vesting units", () => {
  const draft = filledSample();
  const weekly = { ...draft.token_recipients[0]!, cliff: 2, cliff_unit: "weeks", duration: 6, duration_unit: "months" } as const;
  const minute = { ...draft.raise_recipients[0]!, vest: true, cliff: 1, cliff_unit: "minutes", duration: 5, duration_unit: "minutes" } as const;
  const state = ready({ draft: { ...draft, token_recipients: [weekly, draft.token_recipients[1]!], raise_recipients: [minute] } });
  for (const [title, vests, cliff] of [["Token split", "6 mo", "2 wk"], ["Raise split", "5 min", "1 min"]] as const) {
    const { facts } = reviewGroup(state, title);
    assert.deepEqual([facts["Wallet 1 vests"], facts["Wallet 1 cliff"]], [vests, cliff]);
  }
});

test("the short description is a bounded catalog line with its character count", () => {
  const html = view(ready({ draft: { ...filledSample(), tagline: "🚀".repeat(120) }, step: "details" }));
  assert.match(html, /Short description/);
  assert.match(html, /120 \/ 120/);
});


test("a second dollar coin is the third quote with its own mark and explicit unchanged-amount notice", () => {
  const offered = [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE, BUCK];
  const draft = { ...filledSample(), quote_type: BUCK };
  const quotes = pickerQuotes(offered, draft);
  assert.deepEqual(quotes.map(quote => quote.symbol), ["SUI", "USDC", "BUCK"]);
  const html = renderToStaticMarkup(<QuotePicker state={ready({ draft, quotes: offered, quoteOpen: true })} />);
  assert.deepEqual([...html.matchAll(/data-q="([^"]+)"/g)].map(match => match[1]), ["SUI", "USDC", "BUCK"]);
  assert.match(html, new RegExp(coreCoin(BUCK)!.logoUrl.replaceAll(".", "\\.")));
  assert.match(html, /Target and prices in BUCK/);
  assert.equal(quoteRowHelp("BUCK"), "Buyers paying in SUI are swapped to BUCK for them.");
  assert.equal(quoteSwitchMessage(quotes[1]!, quotes[2]!), QUOTE_PICKER_COPY.unchanged);
  assert.equal(quoteSwitchMessage(quotes[0]!, quotes[2]!), QUOTE_PICKER_COPY.unchanged);
  assert.equal(quoteSwitchMessage(quotes[0]!, quotes[1]!), QUOTE_PICKER_COPY.converted);
});


test("Cetus selection and pool fees follow the selected quote's live reservation tiers", (t) => {
  liftCetusPauseForTest(true); // Cetus's own behaviour, back when the pause ends.
  t.after(() => liftCetusPauseForTest(false));
  let state = ready({ draft: { ...filledSample(), quote_type: BUCK }, quotes: [CREATE_QUOTE_TYPE, BUCK], step: "raise" });
  const group = view(state).match(/<div role="radiogroup" aria-label="Pool venue".*?<\/div>/)?.[0] ?? "";
  assert.match(group, /<button[^>]*disabled=""[^>]*>.*?Cetus/);
  createStore.edit((draft) => ({ ...draft, venue: "cetus" }));
  assert.equal(createStore.get().draft.venue, "bluefin");
  assert.equal(createStore.get().draft.quote_type, BUCK);

  state = ready({ draft: { ...filledSample(), venue: "cetus", pool_fee: 3_000 }, tried: EVERY_STEP, step: "raise" });
  assert.ok(issuesOf(state).some((issue) => issue.path === "pool_fee" && /Cetus/.test(issue.message)));
  const fees = view(state).match(/<select[^>]*aria-label="Pool fee"[^>]*>(.*?)<\/select>/)?.[1] ?? "";
  assert.match(fees, /disabled=""[^>]*value="3000"/);
  assert.deepEqual([...fees.matchAll(/<option(?! disabled)[^>]*value="(\d+)"/g)].map((match) => Number(match[1])), [10_000]);

  ready({ draft: { ...filledSample(), pool_fee: 3_000 } });
  createStore.edit((draft) => ({ ...draft, venue: "cetus" }));
  assert.equal(createStore.get().draft.pool_fee, 10_000);
  assert.equal(issuesOf(createStore.get()).length, 0);
});


test("coin changes keep the creator's DEX when it pairs with the coin; unavailable changes preserve terms", (t) => {
  liftCetusPauseForTest(true); // Cetus's own behaviour, back when the pause ends.
  t.after(() => liftCetusPauseForTest(false));
  const initial = ready({ draft: { ...filledSample(), venue: "cetus", pool_fee: 10_000 }, quotes: [CREATE_QUOTE_TYPE, BUCK], bluefinOptions: { status: "ready", min_tick: -10, max_tick: 10 } });
  createStore.edit((draft) => ({ ...draft, quote_type: BUCK }));
  assert.equal(createStore.get().draft.quote_type, BUCK);
  assert.equal(createStore.get().draft.target, initial.draft.target);
  createStore.edit((draft) => ({ ...draft, venue: "bluefin" }));
  assert.equal(createStore.get().draft.venue, "bluefin");
  assert.equal(createStore.get().draft.pool_fee, 500);
  createStore.edit((draft) => ({ ...draft, quote_type: BUCK }));
  assert.equal(createStore.get().draft.quote_type, BUCK);
  assert.equal(issuesOf(createStore.get()).length, 0);
  createStore.edit((draft) => ({ ...draft, quote_type: CREATE_QUOTE_TYPE }));
  assert.equal(createStore.get().draft.venue, "bluefin", "a coin change never swaps the creator's DEX for Cetus");
  assert.equal(createStore.get().draft.pool_fee, 500);
  ready({ draft: { ...filledSample(), venue: "cetus" }, bluefinOptions: { status: "unavailable" } });
  createStore.edit((draft) => ({ ...draft, venue: "bluefin" }));
  assert.equal(createStore.get().draft.venue, "cetus");
});


test("restored incompatible drafts and failed config reads block review without changing saved terms", () => {
  for (const venue of ["cetus", "bluefin"] as const) {
    const draft = { ...filledSample(), venue };
    const state = ready({ draft, cetusTiers: null, bluefinOptions: { status: "unavailable" }, tried: EVERY_STEP, step: "raise" });
    assert.deepEqual(state.draft, draft);
    assert.ok(issuesOf(state).some((issue) => issue.section === "raise"));
    const html = view(state);
    assert.match(html, /<select[^>]*aria-label="Pool fee"[^>]*disabled=""/);
    assert.match(html, /Can’t check the pools\. Reload to try again/);
  }
  const state = ready({ draft: filledSample(), cetusTiers: null });
  assert.equal(issuesOf(state).length, 0, "a failed Cetus read leaves verified Bluefin available");
});


test("buyer vesting controls and review identify the claim-relative start", () => {
  const draft = filledSample();
  const on = { ...draft, buyer_vesting: { ...draft.buyer_vesting, vest: true } };
  const html = view(ready({ draft: on, step: "raise" }));
  assert.match(html, /aria-checked="true" aria-label="Presale buyers vesting"[^>]*role="switch"/);
  assert.match(html, /data-f="buyer_vesting.vest"[^>]*aria-controls="([^"]+)"/);
  assert.match(html, /Vests 12 mo from each claim/);
  assert.doesNotMatch(html, /cr-vest-chart/, "the schedule is said by the row, the inputs and one sentence; no chart repeats it (TS-2)");
  const review = reviewGroup(ready({ draft: on }), "Token split").facts;
  assert.deepEqual([review["Buyers vest"], review["Vesting starts"]], ["12 mo", "At each buyer’s claim"]);
  const off = view(ready({ draft, step: "raise" }));
  assert.match(off, /aria-checked="false" aria-label="Presale buyers vesting"[^>]*role="switch"/);
  // The team's schedule in one sentence, the cliff spelled as everywhere else.
  assert.match(off, /Vests 12 mo from launch, 3-mo cliff/);
});

test("lift capacity retains cents when one open slot contributes less than a dollar", () => {
  const draft = { ...filledSample(), eligibility: "allowlist" as const, allowlist_id: "00000000-0000-4000-8000-000000000a11", lift: true, lift_access: "anyone" as const, lift_max_wallets: 2, lift_min: 0.01 };
  const html = view(ready({ draft, localAllowlist: { n: 1, min: 10, max: 10, quoteType: CREATE_QUOTE_TYPE }, step: "raise" }));
  assert.match(words(html), /If all pay the minimum: 0\.01 USDC 1 open slots · Below the target/);
});


test("a coin has its own picker mark, coin amounts, and unchanged-amount notice", () => {
  const offered = [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE, BUCK, BROOK];
  const draft = { ...filledSample(), venue: "cetus" as const, quote_type: BROOK };
  const quotes = pickerQuotes(offered, draft);
  const tiers = Object.fromEntries(offered.map((type) => [type, [[200, 10_000]] as const]));
  const state = ready({ draft, quotes: offered, quoteOpen: true, cetusTiers: tiers, step: "raise" });
  const html = renderToStaticMarkup(<QuotePicker state={state} />);
  assert.deepEqual([...html.matchAll(/data-q="([^"]+)"/g)].map(match => match[1]), ["SUI", "USDC", "BUCK", "BROOK"]);
  assert.ok(html.includes('src="/blast-ui/coins/wal.webp"'));
  assert.match(html, /Target and prices in BROOK/);
  const brook = quotes.find((quote) => quote.symbol === "BROOK")!;
  for (const other of quotes.filter((quote) => quote.symbol !== "BROOK")) {
    assert.equal(quoteSwitchMessage(other, brook), QUOTE_PICKER_COPY.unchanged);
    assert.equal(quoteSwitchMessage(brook, other), QUOTE_PICKER_COPY.unchanged);
  }
  const form = view({ ...state, quoteOpen: false });
  assert.match(form, /Raised in BROOK/);
  assert.match(renderToStaticMarkup(<QuotePicker state={{ ...state, cetusTiers: { [CREATE_QUOTE_TYPE]: [[200, 10_000]] } }} />), /data-q="BROOK"/);
});


test("fresh drafts fall back to Bluefin while saved DEX choices survive configuration loads", (t) => {
  liftCetusPauseForTest(true); // Cetus's own behaviour, back when the pause ends.
  t.after(() => liftCetusPauseForTest(false));
  const config = { phase: "ready" as const, quotes: [BUCK], cetusTiers: { [CREATE_QUOTE_TYPE]: [[200, 10_000] as const] }, bluefinOptions: { status: "ready" as const, min_tick: -10, max_tick: 10 } };
  createStore.reset(config);
  assert.equal(createStore.get().draft.quote_type, BUCK);
  assert.equal(createStore.get().draft.venue, "bluefin");
  assert.equal(createStore.get().draft.pool_fee, 500);
  assert.equal(createStore.get().dirty, false);
  const saved = { ...blankDraft(BUCK), venue: "cetus" as const };
  createStore.reset({ ...config, draft: saved });
  assert.deepEqual(createStore.get().draft, saved);
});

test("all listed quotes use their verified Cetus tier without a test-coin override", (t) => {
  liftCetusPauseForTest(true); // Cetus's own behaviour, back when the pause ends.
  t.after(() => liftCetusPauseForTest(false));
  ready({ draft: { ...filledSample(), venue: "cetus", pool_fee: 10_000 }, quotes: [CREATE_QUOTE_TYPE, CREATE_TEST_SUI_QUOTE_TYPE], cetusTiers: { [CREATE_QUOTE_TYPE]: [[200, 10_000]], [CREATE_TEST_SUI_QUOTE_TYPE]: [[200, 10_000]] } });
  createStore.edit((draft) => ({ ...draft, quote_type: CREATE_TEST_SUI_QUOTE_TYPE }));
  assert.equal(createStore.get().draft.venue, "cetus");
  createStore.edit((draft) => ({ ...draft, venue: "cetus" }));
  assert.equal(createStore.get().draft.venue, "cetus");
  createStore.edit((draft) => ({ ...draft, quote_type: CREATE_QUOTE_TYPE }));
  assert.equal(createStore.get().draft.venue, "cetus");
});


test("missing DEX configuration disables the empty coin picker and gives a recovery message", () => {
  const html = view(ready({ cetusTiers: null, bluefinOptions: { status: "unavailable" }, step: "raise" }));
  assert.match(html, /data-cr-quote="" data-f="quote_type"[^>]*disabled=""/);
  assert.match(html, /Reload to try again\. Your draft is kept\./);
});


test("final presale review preserves inspectable raise, token and fee destinations", () => {
  const draft = filledSample();
  const extra = addr("f1");
  const state = ready({ draft: { ...draft, fee_recipients: [...draft.fee_recipients, { self: false, label: "Operations", address: extra, bps: 1000 }] }, selfAddress: WALLET });
  const shown = presaleReviewGroups({ ...state, allowlistWallets: null }, []).flatMap(({ payees }) => payees.map(({ address }) => address));
  assert.deepEqual(shown, [...draft.token_recipients, ...draft.raise_recipients].map((row) => row.address).concat(WALLET, extra));
});


test("a picked cover that is small or far from 3:1 gets a note, never a block", () => {
  assert.equal(coverHint(COVER_GUIDE.width, COVER_GUIDE.height), null);
  assert.equal(coverHint(1536, 512), null);
  assert.equal(coverHint(3000, 1000), null);
  assert.equal(coverHint(1500, 500), "1500 × 500 px, too small");
  assert.equal(coverHint(1920, 1080), "1920 × 1080 px, will be cropped");
  assert.equal(coverHint(800, 800), "800 × 800 px, too small");
  assert.equal(coverHint(0, 0), null);
});

test("after a reload the cover note comes from the stored upload's size, and a cover stored before it was recorded gets none", () => {
  const cover = { url: "https://blob.example/draft-covers/c.webp", width: 1_536, height: 512 };
  const small = view(ready({ step: "details", cover: { ...cover, source: { width: 1_500, height: 500 } } }));
  assert.match(words(small), /Yours 1500 × 500 px, too small/);
  for (const source of [{ width: 3_000, height: 1_000 }, null, undefined]) {
    assert.match(words(view(ready({ step: "details", cover: { ...cover, source } }))), /Yours Added/);
  }
});

test("Runs for offers 1, 3 and 7 days; a draft saved at 14 days keeps it as a fourth, selected option", () => {
  assert.deepEqual(saleDayOptions(3), [1, 3, 7]);
  assert.deepEqual(saleDayOptions(14), [1, 3, 7, 14]);
  const runsFor = (days: 3 | 14) => {
    const html = view(ready({ draft: { ...filledSample(), days }, step: "raise" }));
    return choices(html, "Runs for").map(([text, on]) => `${text}${on === "true" ? " (on)" : ""}`);
  };
  assert.deepEqual(runsFor(3), ["1 day", "3 days (on)", "7 days"]);
  assert.deepEqual(runsFor(14), ["1 day", "3 days", "7 days", "14 days (on)"]);
});

test("a fresh draft starts on a fee its venue offers, and on Cetus only when Cetus alone pairs the coin", (t) => {
  liftCetusPauseForTest(true); // Cetus's own behaviour, back when the pause ends.
  t.after(() => liftCetusPauseForTest(false));
  try {
    createStore.reset({ quotes: [CREATE_QUOTE_TYPE], cetusTiers: { [CREATE_QUOTE_TYPE]: [[200, 10_000]] }, bluefinOptions: { status: "unavailable" } });
    assert.equal(createStore.get().draft.venue, "cetus", "Bluefin cannot pair it, so the fresh draft takes the venue that can");
    assert.equal(createStore.get().draft.pool_fee, 10_000);
    createStore.reset({ quotes: [CREATE_QUOTE_TYPE], bluefinOptions: { status: "ready", min_tick: -10, max_tick: 10 } });
    assert.equal(createStore.get().draft.venue, "bluefin");
    assert.equal(createStore.get().draft.pool_fee, 500, "1% is outside this tick range, so the nearest offered fee");
  } finally {
    createStore.reset();
  }
});

const reviewed = (patch: Partial<CreateState["draft"]>, title = "Raise") => reviewGroup(ready({ draft: { ...filledSample(), ...patch } }), title).facts;

test("the review writes an amount as the presale takes it, cents and all", () => {
  const exact = reviewed({ target: 250_000.49, min_commitment: 10.5, wallet_cap: 25_000.49 });
  assert.deepEqual([exact["Target"], exact["Least per wallet"], exact["Most per wallet"]], ["250,000.49 USDC", "10.50 USDC", "25,000.49 USDC"]);
  // A whole amount stays without cents; one that was only worked out and rounded says so.
  assert.equal(reviewed({})["Target"], "250,000 USDC");
  assert.equal(reviewed({}, "Pool")["Raise in pool"], "187,500 USDC");
  assert.equal(reviewed({ target: 250_000.49 }, "Pool")["Raise in pool"], "About 187,500.37 USDC");
  assert.equal(reviewed({ supply: 1_001 }, "Pool")["Pool tokens"], "300.3 MRDN");
  // From a million up it is whole, so a small phone shows its coin; next to nothing never reads 0.
  assert.match(reviewed({ target: 9_999_999_999.49, quote_type: BROOK }, "Pool")["Raise in pool"]!, /^About 7,500,000,000 BROOK$/);
  assert.equal(reviewed({ quote_type: VAULT, target: 0.0001 }, "Pool")["Raise in pool"], "About 0.0001 vaultBTC");
  // What is still empty is a dash.
  const empty = reviewed({ target: 0, min_commitment: 0, lift: true, lift_access: "anyone", lift_min: 25 });
  assert.deepEqual([empty["Target"], empty["Least per wallet"], empty["Then least"], reviewed({ eligibility: "allowlist" })["Who can join"]], ["—", "—", "—", "—"]);
});

test("the review says what still holds once the wallet cap lifts", () => {
  const lift = { lift: true, lift_hours: 6, launch_when_filled: false, lift_hard_cap: false } as const;
  const anyone = reviewed({ ...lift, lift_access: "anyone", lift_min: 5.25, lift_max_wallets: 50_000 });
  assert.deepEqual([anyone["Wallet cap ends"], anyone["Then open to"], anyone["Then least"], anyone["Then most wallets"], anyone["Then stops"]], ["Last 6 hours", "Anyone", "5.25 USDC", "50,000", undefined]);
  // Whoever could join before still can, at the lower minimum they had.
  assert.equal(reviewed({ ...lift, lift_access: "anyone", lift_min: 25, min_commitment: 10 })["Then least"], "10 USDC");
  assert.equal(reviewed({ ...lift, lift_access: "anyone", lift_min: 25, eligibility: "allowlist" })["Others’ least"], "25 USDC");
  const same = reviewed({ ...lift, lift_access: "eligible", lift_hard_cap: true });
  assert.deepEqual([same["Then open to"], same["Then least"], same["Then stops"]], ["The same wallets", undefined, "At the target"]);
  assert.equal(reviewed({ lift: false })["Wallet cap ends"], "Never");
});

test("a one-day sale that lifts the cap in its last day never has one, and says so", () => {
  const start = { days: 1, lift: true, lift_hours: 24, launch_when_filled: false } as const;
  const rows = reviewed({ ...start, lift_access: "anyone", lift_min: 5, lift_max_wallets: 50_000, eligibility: "allowlist", lift_hard_cap: true });
  assert.deepEqual([rows["Who can join"], rows["Others’ least"], rows["Most per wallet"], rows["Most wallets"], rows["Stops"]], ["Anyone", "5 USDC", "No cap", "50,000", "At the target"]);
  assert.equal(rows["Listed wallets’ least"], "None");
  assert.equal(rows["Wallet cap ends"], undefined);
  assert.match(words(view(ready({ draft: { ...filledSample(), ...start, lift_access: "anyone", lift_max_wallets: 50_000, eligibility: "allowlist" }, step: "raise" }))), /Who can join · Anyone, 50,000 max/);
  assert.deepEqual([reviewed({ ...start, lift_access: "eligible" })["Most per wallet"], reviewed({ ...start, lift_access: "eligible" })["Most wallets"]], ["No cap", filledSample().max_wallets.toLocaleString("en-US")]);
  assert.match(view(ready({ draft: { ...filledSample(), ...start }, step: "raise" })), /aria-label="What lifting limits does"/);
});

test("a wrong pool or pool fee is marked on Pool, not on Raise", () => {
  const issue = (path: string) => [{ section: "raise", path, message: "Wrong" }] as const;
  const marked = (path: string) => presaleReviewGroups({ ...ready({ draft: filledSample() }), allowlistWallets: null }, issue(path) as never).filter(({ warning }) => warning).map(({ title }) => title);
  assert.deepEqual([marked("venue"), marked("pool_fee"), marked("target")], [["Pool"], ["Pool"], ["Raise"]]);
});

test("holders are promised rewards only with a share, and the fee is named whole", () => {
  assert.equal(reviewed({ holders_bps: 5_000 }, "Trading fees")["Holder rewards"], "Daily");
  assert.equal(reviewed({ holders_bps: 0 }, "Trading fees")["Holder rewards"], undefined);
  assert.deepEqual([presaleFeeText(10_004_000_000n), presaleFeeText(10_000_000_000n)], ["10.004 SUI", "10 SUI"]);
});

test("the Raise step names the presale fee", () => {
  assert.match(words(view(ready({ draft: filledSample(), step: "raise" }))), /Presale fee 10 SUI/);
});

test("switching the raise coin says when it had to round the target", () => {
  const [brook, buck] = [BROOK, BUCK].map((quote_type) => draftQuote({ quote_type })) as [CreateQuote, CreateQuote];
  assert.equal(quoteSwitchMessage(buck, brook, true), QUOTE_PICKER_COPY.rounded);
  assert.equal(quoteSwitchMessage(buck, brook, false), QUOTE_PICKER_COPY.unchanged);
});

test("three wallets at $333.35 reach $1,000.05 exactly: enough, not above it", () => {
  const draft = { ...filledSample(), target: 1_000.05, max_wallets: 3, min_commitment: 333.35, lift: true, lift_access: "anyone" as const, lift_min: 333.35, lift_max_wallets: 3, lift_hard_cap: true, launch_when_filled: false };
  const raise = words(view(ready({ draft, step: "raise" })));
  assert.match(raise, /If all pay the minimum: 1,000\.05 USDC 3 wallets · Enough for the target/);
  assert.match(raise, /If all pay the minimum: 1,000\.05 USDC 3 open slots · Enough for the target/);
});

test("at 0% the fee step promises holders nothing", () => {
  assert.match(words(view(ready({ draft: { ...filledSample(), holders_bps: 0 }, step: "raise" }))), /Holders No holder rewards/);
});

test("a market cap next to nothing never reads 0", () => {
  assert.equal(words(renderToStaticMarkup(<>{valuation(0.00003333, "hashiBTC")}</>)).trim(), "&lt;0.0001 hashiBTC");
});

/** On 2026-12-25 a target of 250,000 took a second line on phones, and a share left empty a pixel less: both moved the page. */
test("an amount that grows or goes keeps its line's height", () => {
  const { document } = new JSDOM(view(ready({ draft: filledSample(), step: "raise" }))).window;
  const css = postcss.parse(readFileSync(new URL("./create.module.css", import.meta.url), "utf8"));
  const set = (node: Element, prop: string, container?: string) => {
    const values: string[] = [];
    css.walkDecls(prop, ({ parent, value }) => {
      const at = parent?.parent;
      const inside = at?.type === "atrule" ? (at as postcss.AtRule).params : undefined;
      if (inside === container && node.matches((parent as postcss.Rule).selector.replace(/:global\(\[data-blast-ui\]\) /g, ""))) values.push(value);
    });
    return values.at(-1);
  };
  const amounts = [...document.querySelectorAll(".cr-kv dd > *")];
  assert.deepEqual(amounts.map((amount) => amount.textContent), ["300,000,000 MRDN", "+ 187,500 USDC"]);
  assert.deepEqual(amounts.map((amount) => set(amount, "display", "(max-width: 480px)")), ["block", "block"]);
  const coins = [...document.querySelectorAll(".cr-rec .cr-help .cr-amount > *")];
  assert.ok(coins.length > 1);
  for (const coin of coins) assert.equal(set(coin, "margin-block"), "-4px", "a coin's mark stretches no line");
});

/** On 2026-12-25 the buyers' and the pool's share had a box as wide as its "%" on phones: an input asks for no width of its own. */
test("a share's field fills its column at every width, so its figure can be read and typed", () => {
  const { document } = new JSDOM(view(ready({ draft: filledSample(), step: "raise" }))).window;
  const boxes = ["buyers_bps", "pool_bps", "token_recipients.0.bps", "raise_recipients.0.bps", "holders_bps"]
    .map((path) => ({ path, box: document.querySelector(`[data-f="${path}"]`)!.closest("[data-ui-field]")! }));
  const shrunk: string[] = [];
  postcss.parse(readFileSync(new URL("./create.module.css", import.meta.url), "utf8")).walkRules((rule) => {
    const selector = rule.selector.replace(/:global\(\[data-blast-ui\]\) /g, "");
    rule.walkDecls(/^(justify|place)-self$/, ({ value }) => {
      if (value !== "stretch") shrunk.push(...boxes.filter(({ box }) => box.matches(selector)).map(({ path }) => `${path}: ${selector}`));
    });
  });
  assert.deepEqual(shrunk, []);
});

test("a new draft in the place of one that is gone keeps what was typed since the last save", () => {
  const before = createStore.get();
  try {
    createStore.reset({ ...ready({ phase: "gone", dirty: true }), ownerId: "me", draftId: "old", version: 4, draft: { ...ready({}).draft, name: "Typed", allowlist_id: "list" } });
    createStore.replaceGoneDraft();
    const { phase, draftId, version, draft, dirty } = createStore.get();
    assert.deepEqual([phase, version, draft.name, draft.allowlist_id, dirty], ["ready", 0, "Typed", null, true]);
    assert.notEqual(draftId, "old");
    createStore.set({ phase: "gone", dirty: false });
    createStore.replaceGoneDraft();
    assert.equal(createStore.get().draft.name, "");
  } finally {
    createStore.reset(before);
  }
});
