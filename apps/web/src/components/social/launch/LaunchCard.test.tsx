import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { LaunchCard } from "./LaunchCard";
import { initialLaunchState, issuesOf, launchStore, reviewLaunch, type LaunchState } from "./launch-store";

const USDC = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
const WAL = "0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::WAL";
const RULES: LaunchRules = {
  meme_decimals: [6, 9],
  quote_fee_bps: 100,
  meme_fee_bps: 50,
  protocol_meme_bps: 250,
  protocol_quote_bps: 150,
  creation_fee: "1000000000",
  protocol_fee_share_bps: 6_500,
  pool_fee_meme_bps: 5_000,
  pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE, USDC, WAL],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

function ready(change: Partial<LaunchState> = {}): LaunchState {
  const base = initialLaunchState({
    rules: RULES,
    publish: { available: true, reasons: [] },
    post_quantum: { worker: "0x" + "9".repeat(64), fee_mist: "2500000000" },
  });
  return {
    ...base,
    selfAddress: "0x" + "1".repeat(64),
    phase: "ready",
    draftId: "00000000-0000-4000-8000-000000000101",
    version: 2,
    logoUrl: "https://blob.example/pip.webp",
    draft: { ...base.draft, name: "Pip", symbol: "PIP", virtual_quote: 268, graduation_target: 759 },
    amountsFor: null,
    ...change,
  };
}

const card = (state: LaunchState) =>
  renderToStaticMarkup(<LaunchCard form={{ state, issues: issuesOf(state), rules: RULES }} onLogo={() => undefined} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** The element's own opening tag, where its `disabled` would be. */
const tagAt = (html: string, mark: string) => html.slice(html.indexOf(mark), html.indexOf(">", html.indexOf(mark)) + 1);

/**
 * Whether anything before `mark` leaves it inside a disabled fieldset: a
 * nested enabled fieldset cannot reopen a field inside a disabled one, so this
 * walks the open ones rather than looking at the nearest tag.
 */
function lockedAt(html: string, mark: string): boolean {
  const open: boolean[] = [];
  for (const tag of html.slice(0, html.indexOf(mark)).match(/<\/?fieldset[^>]*>/g) ?? []) {
    if (tag.startsWith("</")) open.pop();
    else open.push(/\sdisabled/.test(tag));
  }
  return open.some(Boolean);
}

test("creator fees use the publishing wallet by default and preserve legacy Blast accounts", () => {
  const base = ready({ recipientOpen: true });
  const context = { ...base.context, creator_x_available: true };
  const draft = base.draft;
  const html = card({ ...base, context, draft });
  assert.match(html, /placeholder="Your wallet"/);
  assert.match(html, /Sui address or X @handle/);
  const { creator_fee_recipient, ...legacy } = draft;
  assert.equal(creator_fee_recipient, "");
  assert.match(card({ ...base, context, draft: legacy }), /placeholder="Your Blast account"/);
  assert.match(card({ ...base, context, draft: { ...legacy, creator_x_handle: "Mira" } }), /@Mira/i);
  assert.doesNotMatch(card(base), /Sui address or X @handle/);
});

test("a missing X recipient can be retried unchanged and clears only when the recipient changes", () => {
  const base = ready();
  const draft = { ...base.draft, creator_fee_recipient: "@Mira", x_handle: "Coin" };
  const context = { ...base.context, creator_x_available: true };
  const state = { ...base, context, draft, recipientOpen: true, missingCreatorX: "Mira" };
  launchStore.reset(state);
  assert.deepEqual(issuesOf(state), [], "a retry can perform a fresh lookup");
  assert.match(text(card(state)), /Retry launch/);
  assert.equal(launchStore.get().advancedOpen, false);
  assert.match(text(card(launchStore.get())), /X account @Mira not found/);
  launchStore.edit(draft => ({ ...draft, x_handle: "Other" }));
  assert.equal(launchStore.get().missingCreatorX, "Mira");
  launchStore.edit(draft => ({ ...draft, creator_fee_recipient: "@Other" }));
  assert.equal(launchStore.get().missingCreatorX, null);
  assert.deepEqual(issuesOf(launchStore.get()), []);
  const off = { ...state, missingCreatorX: null, context: { ...context, creator_x_available: false } };
  assert.deepEqual(issuesOf(off), [], "the page's capability snapshot cannot veto a saved handle");
  assert.match(text(card(off)), /Sui address or X @handle/);
  assert.deepEqual(issuesOf({ ...off, publishing: true }), [], "an already pinned recipient can resume");
  launchStore.reset(base);
});

test("the one page asks for the picture, the name, the ticker, the links, the pair and the first buy", () => {
  const html = card(ready());
  for (const label of ["Name", "Ticker", "X", "Telegram", "Site", "Opening FDV 327.07 SUI", "Graduation FDV 4.8K SUI", "Trading pair", "First buy", "Launch \\$PIP", "Advanced"]) {
    assert.match(text(html), new RegExp(label), label);
  }
  // Supply is always a billion, so it is a fact and never a setting (owner ruling 2026-12-11).
  assert.match(text(html), /1B total supply Blast 2.5%/);
  assert.doesNotMatch(text(html), /Coins made|progressbar|Starts at|Graduates at/);
});

test("the recipient is directly accessible before the three Advanced settings", () => {
  const html = card(ready());
  for (const row of ["Description", "Graduation", "Pool", "Fees"]) assert.match(text(html), new RegExp(`${row} `), row);
  for (const field of ["Curve allocation", "Pool allocation", "Holders", "Back into the pool", "Burned", "Adds up to"]) {
    assert.match(text(html), new RegExp(field), field);
  }
  const rows = [...html.matchAll(/<button[^>]*aria-expanded="false"[^>]*class="[^"]*advRow[^>]*>(.*?)<\/button>/g)];
  assert.deepEqual(rows.map(row => text(row[1]!).trim().split(" ")[0]), ["Creator", "Graduation", "Pool", "Fees"]);
});

test("the pair row shows two coins and holds the rest behind More, with its own search", () => {
  const html = card(ready());
  assert.match(text(html), /SUI USDC More/);
  assert.match(html, /aria-haspopup="dialog"/);
  assert.doesNotMatch(html, /placeholder="Search coins"/, "the closed selector takes no space in the form");
});

test("a pair outside the row keeps its symbol on More", () => {
  const html = card(ready({ draft: { ...ready().draft, quote_type: WAL } }));
  assert.match(text(html), /SUI USDC WAL/);
});

test("post-quantum is a toggle on the card, and names what launching costs either way", () => {
  const off = card(ready());
  assert.match(text(off), /Post-quantum publishing \+2.5 SUI.*Creation fee 1 SUI Gas reserve 2 SUI/);
  assert.match(off, /<button(?=[^>]*aria-checked="false")(?=[^>]*aria-label="Post-quantum publishing")(?=[^>]*role="switch")/);
  const on = card(ready({ selectPostQuantum: true }));
  assert.match(text(on), /Post-quantum publishing \+2.5 SUI.*Launch fee 3.5 SUI/);
  assert.doesNotMatch(text(on), /Gas reserve/);
  assert.match(on, /<button(?=[^>]*aria-checked="true")(?=[^>]*aria-label="Post-quantum publishing")(?=[^>]*role="switch")/);
});

test("waiting for default amounts never asks for a graduation correction", () => {
  const state = ready();
  const draft = { ...state.draft, graduation_target: 0, virtual_quote: 0 };
  const pending = { ...state, draft, amountsFor: draft.quote_type };
  assert.match(text(card(pending)), /Loading starting amounts/);
  assert.match(text(card({ ...pending, logoUrl: null })), /Add a logo to launch/);
  assert.match(text(card({ ...pending, amountsFor: null })), /Fix graduation/);
  assert.ok(issuesOf(pending).length > 0, "publishing still requires valid amounts");
});

test("a fee split over the whole fee is marked, not silently accepted", () => {
  const over = ready();
  const html = card({ ...over, draft: { ...over.draft, creator_fee_bps: 8_000, holders_fee_bps: 5_000 } });
  assert.match(text(html), /Adds up to 130%/);
  assert.match(html, /data-over="true"/);
});

test("Launch is held while the draft is loading, and says why", () => {
  const html = card(ready({ phase: "loading", draft: { ...ready().draft, name: "" } }));
  assert.match(html, /disabled=""/);
});

/**
 * A creator who pressed Launch, approved the first transaction and then lost
 * the flow has their coin package on chain already. Resuming is the only way
 * forward, so Launch and the first buy they may need to lower stay live while
 * everything the launch has already sent is fixed. The page used to wrap the
 * whole card in one disabled fieldset, which closed Launch too.
 */
test("a launch that stopped halfway can still be resumed, and its first buy lowered", () => {
  const html = card(ready({ publishing: true }));
  assert.equal(lockedAt(html, "data-launch"), false, "Launch sits outside the lock");
  assert.doesNotMatch(tagAt(html, "data-launch"), /disabled/);
  assert.match(text(html), /Resume launch/);
  assert.equal(lockedAt(html, 'data-f="first_buy"'), false, "the first buy sits outside the lock");

  // What the launch has already sent is still fixed.
  assert.equal(lockedAt(html, 'data-f="name"'), true);
  assert.equal(lockedAt(html, 'data-f="graduation_target"'), true);
});

/**
 * The total the creator reads has to count what the publish guard counts
 * (`launchFeeTotalBps`). A saved draft can carry named fee recipients this
 * page does not draw yet, and their shares are part of the same 100%: the card
 * used to add up the four shares alone and say "80%" while the chain took all
 * of it.
 */
test("the fee total counts a saved draft's fee recipients, so it never disagrees with the guard", () => {
  const base = ready();
  const withRecipient = {
    ...base,
    draft: {
      ...base.draft,
      creator_fee_bps: 3_000,
      holders_fee_bps: 5_000,
      fee_recipients: [{ label: "Designer", address: "0x" + "7".repeat(64), bps: 2_000 }],
    },
  };
  assert.match(text(card(withRecipient)), /Adds up to 100%/);
  assert.doesNotMatch(card(withRecipient), /data-over="true"/);

  // The same four shares without the recipient are 80%, and that is marked.
  const short = { ...base, draft: { ...withRecipient.draft, fee_recipients: [] } };
  assert.match(text(card(short)), /Adds up to 80%/);
  assert.match(card(short), /data-over="true"/, "under 100 is wrong too, not only over");
});

/**
 * Launch answers a creator who asks what is left: an unfinished draft keeps it
 * pressable, and pressing shows every field's error at once. It used to be
 * disabled, which made the one call that reveals them unreachable, so a draft
 * with a bad link showed no error anywhere.
 */
test("an unfinished draft leaves Launch pressable, and only a launch in flight closes it", () => {
  const base = ready();
  const unfinished = card({ ...base, draft: { ...base.draft, x_handle: "elon/evil" } });
  assert.doesNotMatch(tagAt(unfinished, "data-launch"), /disabled/);
  assert.match(text(unfinished), /Fix the links to launch/);

  // No wallet is not something the creator can fix on this page: that closes it.
  assert.match(tagAt(card({ ...base, selfAddress: null }), "data-launch"), /disabled/);
});

/**
 * A coin the page has no price for still launches. The creator sets the two
 * amounts themselves and their figures publish, so nothing on the card asks
 * them to wait for a price or to pick another coin (Jose, 2026-12-13).
 */
test("a raise coin with no price does not stop the launch", () => {
  const base = ready();
  const priceless = card({ ...base, draft: { ...base.draft, quote_type: WAL }, raiseMinimum: null });
  assert.doesNotMatch(text(priceless), /price is needed|Wait(ing)? for (a )?price|choose another coin|another pair/i);
  // `tagAt` slices from the mark, so it returns something misleading when the mark is absent: prove the
  // button is there before reading it, or "not disabled" would pass on a card with no Launch at all.
  const launch = tagAt(priceless, "data-launch");
  assert.match(launch, /^data-launch[^>]*>$/, "the Launch button is on the card");
  assert.doesNotMatch(launch, /disabled/, "Launch stays open with no price");
});

/**
 * The money sentence and one press. These moved here with Launch itself: the
 * page's only action is the card's, so what a press does is the card's to
 * pin. Mounted, because a press is the behaviour under test.
 */
test("the gas details sit right above Launch, and one press starts the launch", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { launchPublishAction } = await import("./launch-store");

  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  let launches = 0;
  launchPublishAction.set(() => {
    launches += 1;
  });
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    launchPublishAction.set(null);
  });
  const show = (state: LaunchState) =>
    act(async () => root.render(<LaunchCard form={{ state, issues: issuesOf(state), rules: RULES }} onLogo={() => undefined} />));

  const base = ready();
  await show({ ...base, draft: { ...base.draft, first_buy: 1 } });
  const cost = container.querySelector(".gas")!;
  assert.match(text(container.innerHTML), /Creation fee 1 SUI Gas reserve 2 SUI First buy 1 SUI/);
  const result = container.querySelector(".progress")!;
  assert.equal(result.textContent, "0.1% of target");
  assert.match(cost.textContent!, /^Launching locks the curve and pool\.$/);
  assert.equal(cost.nextElementSibling, container.querySelector("[data-launch]"), "the cost details are directly above Launch");
  assert.doesNotMatch(container.textContent!, /You get at least|Min\. received/);

  await act(async () => container.querySelector<HTMLButtonElement>("[data-launch]")!.click());
  assert.equal(launches, 1, "one press, one launch: no confirm step in between");

  // A wallet the page cannot verify is not the creator's to fix here.
  await show({ ...base, selfAddress: null });
  assert.ok(container.querySelector<HTMLButtonElement>("[data-launch]")!.disabled);
  assert.equal(container.querySelector(".note")?.textContent, "Verify your selected wallet to launch.");
});

test("a resuming creator can open Advanced and read what they are about to finish", () => {
  const html = card(ready({ publishing: true, advancedOpen: true, advancedRows: ["curve"] }));
  // The header is outside the lock, so it can be pressed; the fields inside it are not.
  assert.equal(lockedAt(html, "advRow"), false, "an Advanced header stays pressable while publishing");
  assert.equal(lockedAt(html, 'data-f="graduation_target"'), true, "its fields stay locked");
  assert.equal(lockedAt(html, "Advanced"), false, "the Advanced toggle itself is never locked");
  // And the figures are readable: the point of opening it.
  assert.match(text(html), /Raise target/);
});

test("the first buy closes once the launch exists, because the server would refuse it", () => {
  const live = card(ready({ publishing: true, publishedLaunchId: "0xlaunch" }));
  assert.equal(lockedAt(live, 'data-f="first_buy"'), true, "a live coin's first buy cannot be saved, so it is not offered");
  const resuming = card(ready({ publishing: true }));
  assert.equal(lockedAt(resuming, 'data-f="first_buy"'), false, "while the launch does not exist yet it is the one field that moves");
});

test("a bad link shows its error under the row, not inside a pill", () => {
  const message = "Use the handle without the @";
  const html = card(ready({ draft: { ...ready().draft, x_handle: "elon/evil" }, touched: new Set(["x_handle"]), reviewed: true }));
  // Once in words. It is also the pill's `title`, which is the hover, not a line.
  assert.equal(text(html).split(message).length - 1, 1, "said once on screen");
  assert.match(html.slice(html.indexOf('class="links"'), html.indexOf("linkErrors")), new RegExp(`title="${message}"`), "and the pill keeps it on hover");
  // Said under the row of pills, not inside the third of them: at 390px a
  // sentence in a pill squeezed the handle to "@l" over five lines.
  // Each line opens with the link it is about, because two can be wrong at once.
  assert.match(text(html), new RegExp(`X\\s+${message}`), "the line opens with the link it is about");
  const row = html.slice(html.indexOf('class="links"'), html.indexOf("linkErrors"));
  // The class, not the substring: the pill now *points* at the error's id
  // (`aria-describedby="cr-error-…"`), which is the tie the sentence needs.
  assert.doesNotMatch(row, /class="[^"]*\bcr-err\b/, "no sentence inside the pills: three of them share one line");
  assert.match(row, /aria-describedby="cr-error-x_handle"/, "and the pill names the error that explains it");
  assert.match(html, /id="cr-error-x_handle"/, "which exists, so the tie is real");
  assert.match(html.slice(html.indexOf("linkErrors")), new RegExp(message), "it is in the row's own error line");
  // The pill still carries the mark, so the creator can see which one is wrong.
  const pill = html.slice(html.indexOf('class="links"'), html.indexOf("linkErrors"));
  assert.match(pill, /data-invalid/, "the pill still carries the mark, so the creator sees which link is wrong");
});

test("pressing Launch on a folded fee error opens the row holding it", () => {
  const broken = ready({ draft: { ...ready().draft, creator_fee_bps: 9_000 } });
  assert.equal(broken.advancedOpen, false, "Advanced starts shut");
  reviewLaunch(issuesOf(broken));
  const { advancedOpen, advancedRows } = launchStore.get();
  assert.equal(advancedOpen, true);
  assert.deepEqual(advancedRows, ["fees"], "the row with the first error, not the first row");
});

test("a share the draft already pays is shown, not only counted", () => {
  const html = card(ready({
    draft: { ...ready().draft, creator_fee_bps: 3_000, holders_fee_bps: 3_000, auto_lp_fee_bps: 2_000, burn_fee_bps: 0, fee_recipients: [{ label: "Team", address: "0xabc", bps: 2_000 }] },
    advancedOpen: true, advancedRows: ["fees"],
  }));
  assert.match(text(html), /Team/, "the recipient is named");
  assert.match(text(html), /20%/, "and its share is on the page beside the four that are editable");
  assert.match(text(html), /Adds up to 100%/);
});

test("first-buy progress is only shown for a positive buy and valid target", () => {
  const base = ready({ logoUrl: null });
  const draft = { ...base.draft, first_buy: 1 };
  assert.match(text(card({ ...base, draft })), /0\.1% of target/);
  assert.doesNotMatch(text(card({ ...base, draft: { ...draft, graduation_target: 0 } })), /% of target/);
  assert.doesNotMatch(text(card(base)), /% of target/);
});

test("a fee error does not invent a first-buy error", () => {
  const broken = ready({ draft: { ...ready().draft, creator_fee_bps: 9_000, first_buy: 1 }, reviewed: true });
  const messages = issuesOf(broken).map((issue) => issue.message);
  assert.ok(messages.some((message) => /Make the shares add up to 100%/.test(message)), "the fees are wrong");
  assert.ok(!messages.some((message) => /first buy cannot execute/.test(message)), "and the first buy is not");
  assert.match(text(card(broken)), /Fix the fees to launch\./);
});

test("a creator resuming a launch can still copy a recipient's address", () => {
  const paid = { ...ready().draft, creator_fee_bps: 3_000, holders_fee_bps: 3_000, auto_lp_fee_bps: 2_000, burn_fee_bps: 0, fee_recipients: [{ label: "Team", address: "0x" + "a".repeat(64), bps: 2_000 }] };
  const html = card(ready({ draft: paid, publishing: true, advancedOpen: true, advancedRows: ["fees"] }));
  const copy = html.indexOf("Copy this address");
  assert.notEqual(copy, -1, "the copy control is on the page");
  // Reading is not editing: the lock is around the fields, not around this.
  assert.equal(lockedAt(html, "Copy this address"), false);
  assert.equal(lockedAt(html, 'data-f="creator_fee_bps"'), true, "while the shares beside it stay locked");
});

test("pressing Launch brings the first bad field on screen, not the top of the page", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");

  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(() => {
    container.remove();
  });

  // jsdom has no scroller; record who was asked.
  const asked: string[] = [];
  Object.defineProperty(dom.window.HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value(this: HTMLElement) {
      asked.push(this.getAttribute("data-f") ?? this.getAttribute("data-err") ?? this.tagName);
    },
  });
  let scrolledPage = false;
  dom.window.scrollTo = () => {
    scrolledPage = true;
  };

  const broken = ready({ advancedOpen: true, advancedRows: ["fees"], draft: { ...ready().draft, creator_fee_bps: 9_000 } });
  await act(async () => root.render(<LaunchCard form={{ state: broken, issues: issuesOf(broken), rules: RULES }} onLogo={() => undefined} />));
  await act(async () => container.querySelector<HTMLButtonElement>("[data-launch]")!.click());
  // The reveal waits a frame for the row it just opened to render.
  await act(async () => {
    await new Promise<void>((resolve) => dom.window.requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => dom.window.requestAnimationFrame(() => resolve()));
  });

  // A 90% split is one issue, on the total, and its line sits under the four
  // shares — so centring it puts the shares and the reason on screen together.
  assert.deepEqual(asked, ["fee_total"], "the error the creator has to fix, not the page top");
  assert.equal(scrolledPage, false, "and the page is not thrown back to the top");
  assert.deepEqual(launchStore.get().advancedRows, ["fees"], "with its row open");
  await act(async () => root.unmount());
});

test("two identical recipient rows render without a React key warning", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");

  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(() => {
    container.remove();
  });

  // Two rows agreeing on wallet, label and share: a validation error, and a
  // state a creator passes through while typing the second one.
  const twin = { address: "0x" + "c".repeat(64), bps: 1_000, label: "Team" };
  const draft = { ...ready().draft, creator_fee_bps: 4_000, holders_fee_bps: 2_000, auto_lp_fee_bps: 2_000, burn_fee_bps: 0, fee_recipients: [twin, { ...twin }] };
  const state = ready({ draft, advancedOpen: true, advancedRows: ["fees"] });

  const complaints: string[] = [];
  const realError = console.error;
  console.error = (...args: readonly unknown[]) => {
    complaints.push(args.map((arg) => String(arg)).join(" "));
  };
  t.after(() => {
    console.error = realError;
  });

  await act(async () => root.render(<LaunchCard form={{ state, issues: issuesOf(state), rules: RULES }} onLogo={() => undefined} />));
  await act(async () => root.unmount());

  assert.deepEqual(complaints.filter((line) => /key/i.test(line)), []);
});

test("Undo pushes no history and scrolls nowhere, while the wizard's own navigation still does both", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const dom = installTestDom();
  const { goToLaunchStep, launchStore, restoreLaunchDraft, startLaunchAgain, typeLaunchField } = await import("./launch-store");

  const pushes: string[] = [];
  const scrolls: number[] = [];
  dom.window.history.pushState = ((_state: unknown, _title: string, url?: string) => {
    pushes.push(String(url));
  }) as typeof dom.window.history.pushState;
  dom.window.scrollTo = ((options?: { top?: number }) => {
    scrolls.push(options?.top ?? 0);
  }) as typeof dom.window.scrollTo;
  t.after(() => launchStore.reset(ready()));

  launchStore.reset({ ...ready(), accountId: "acct", draftId: "draft", dirty: true });
  typeLaunchField("name", (draft) => ({ ...draft, name: "Changed" }));
  const before = startLaunchAgain();
  assert.notEqual(before, null, "there was something to put back");
  assert.deepEqual(pushes, [], "start again pushes no wizard hash");
  assert.deepEqual(scrolls, [], "and throws nobody to the top");

  assert.equal(restoreLaunchDraft(before!), true);
  assert.deepEqual(pushes, [], "nor does Undo: it is pressed by someone who wants to be where they were");
  assert.deepEqual(scrolls, []);
  assert.equal(dom.window.location.hash, "", "and the card's one screen needs no hash");

  // The control: the wizard's own navigation still does all of it, so this
  // test fails if the two ever get wired back together.
  goToLaunchStep("curve");
  assert.deepEqual(pushes, ["#curve"]);
  assert.deepEqual(scrolls, [0]);
});

test("the press waits for every panel between the error and the card, not just the nearest", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");

  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(() => {
    container.remove();
  });

  const asked: string[] = [];
  Object.defineProperty(dom.window.HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value(this: HTMLElement) {
      asked.push(this.getAttribute("data-f") ?? this.getAttribute("data-err") ?? this.tagName);
    },
  });

  const broken = ready({ advancedOpen: true, advancedRows: ["fees"], draft: { ...ready().draft, creator_fee_bps: 9_000 } });
  await act(async () => root.render(<LaunchCard form={{ state: broken, issues: issuesOf(broken), rules: RULES }} onLogo={() => undefined} />));

  // Model the two simultaneous height transitions that jsdom cannot run.
  const panels: HTMLElement[] = [];
  const finish = new Map<HTMLElement, () => void>();
  for (const panel of container.querySelectorAll<HTMLElement>("[data-advanced-panel]")) {
    const finished = new Promise<void>(resolve => finish.set(panel, resolve));
    Object.defineProperty(panel, "getAnimations", { configurable: true, value: () => [{ transitionProperty: "height", finished }] });
  }
  await act(async () => container.querySelector<HTMLButtonElement>("[data-launch]")!.click());
  await act(async () => {
    await new Promise<void>((resolve) => dom.window.requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => dom.window.requestAnimationFrame(() => resolve()));
  });
  for (let box = container.querySelector<HTMLElement>('[data-err="fee_total"]')!.closest<HTMLElement>("[data-advanced-panel]"); box; box = box.parentElement?.closest<HTMLElement>("[data-advanced-panel]") ?? null) {
    panels.push(box);
  }
  assert.equal(panels.length, 2, "the error sits inside the Fees row, inside Advanced");
  assert.deepEqual(asked, [], "nothing scrolls while both are still at height 0");

  // The two panels must land at *different* times, or a version that waits only
  // on the nearest cannot be told from one that waits on both: firing both in
  // one step satisfies either. The inner finishes first, as it does on a real
  // card, where the row is often already at full height inside an outer panel
  // that has not grown yet.
  const [inner, outer] = panels as [HTMLElement, HTMLElement];
  await act(async () => finish.get(inner)!());
  assert.deepEqual(asked, [], "the inner row being ready is not enough: the page is still short");

  await act(async () => finish.get(outer)!());
  await new Promise<void>(resolve => dom.window.requestAnimationFrame(() => resolve()));
  assert.deepEqual(asked, ["fee_total"], "and the error lands once the page itself has grown");

  await act(async () => root.unmount());
});

test("a step the card sets takes a stale wizard hash out of the URL, without a history entry", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const dom = installTestDom();
  const { setLaunchStep, launchStore } = await import("./launch-store");
  t.after(() => launchStore.reset(ready()));

  // The stub still navigates. A recorder that only records would leave the
  // hash in place, so swapping `replaceState` for `pushState` would fail the
  // hash assertion below and the history assertion would never be the thing
  // that caught it — the guarantee would read as pinned while being untested.
  const pushes: string[] = [];
  const realPush = dom.window.history.pushState.bind(dom.window.history);
  dom.window.history.pushState = ((state: unknown, title: string, url?: string) => {
    pushes.push(String(url));
    realPush(state, title, url);
  }) as typeof dom.window.history.pushState;
  dom.window.history.replaceState(null, "", "/launch?new_draft=abc#coin");
  assert.equal(dom.window.location.hash, "#coin");

  launchStore.reset(ready());
  setLaunchStep("review");

  // The harm was not the ugly URL: `useLaunchStepLocation` re-reads the hash on
  // every popstate, so `#coin` pulled the step back the next time the creator
  // pressed Back.
  assert.equal(dom.window.location.hash, "", "the stale step is gone");
  assert.equal(dom.window.location.search, "?new_draft=abc", "and the draft's owner marker stays");
  assert.deepEqual(pushes, [], "replaceState, so Back still goes where it went before");
});

test("the stale-draft reset is a card action too: no wizard hash, nobody moved", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const dom = installTestDom();
  const { launchStore } = await import("./launch-store");
  const { resetToFreshLaunchDraft } = await import("./use-launch-draft");
  t.after(() => launchStore.reset(ready()));

  const pushes: string[] = [];
  const scrolls: number[] = [];
  dom.window.history.pushState = ((_s: unknown, _t: string, url?: string) => {
    pushes.push(String(url));
  }) as typeof dom.window.history.pushState;
  dom.window.scrollTo = ((options?: { top?: number }) => {
    scrolls.push(options?.top ?? 0);
  }) as typeof dom.window.scrollTo;

  // Stale is one of the states the reset is offered in (`canResetToFreshLaunchDraft`).
  launchStore.reset({ ...ready(), accountId: "acct", draftId: "draft", stored: null, dirty: false, staleDraft: true });
  const old = resetToFreshLaunchDraft();

  assert.notEqual(old, null, "there was a draft to put aside");
  assert.deepEqual(pushes, [], "no wizard hash pushed into the creator's history");
  assert.deepEqual(scrolls, [], "and nobody thrown to the top of the page");
});

test("reopening the live draft after a refused reset moves nobody and pushes nothing", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const dom = installTestDom();
  const { launchStore } = await import("./launch-store");
  const { reopenLiveLaunchDraft } = await import("./use-launch-draft");
  t.after(() => launchStore.reset(ready()));

  const pushes: string[] = [];
  const scrolls: number[] = [];
  const realPush = dom.window.history.pushState.bind(dom.window.history);
  dom.window.history.pushState = ((state: unknown, title: string, url?: string) => {
    pushes.push(String(url));
    realPush(state, title, url);
  }) as typeof dom.window.history.pushState;
  dom.window.scrollTo = ((options?: { top?: number }) => {
    scrolls.push(options?.top ?? 0);
  }) as typeof dom.window.scrollTo;

  const live = { ...ready({ publishing: true }), accountId: "acct", draftId: "live", step: "coin" as const };
  launchStore.reset({ ...ready(), accountId: "acct", draftId: "blank" });
  reopenLiveLaunchDraft(live, "blank");

  assert.equal(launchStore.get().step, "review", "the live draft is back on review, where Launch resumes it");
  assert.deepEqual(pushes, [], "with no wizard hash in the creator's history");
  assert.deepEqual(scrolls, [], "and nobody thrown to the top");
});

test("a blank draft's first save takes its wizard hash out of the URL", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const dom = installTestDom();
  const { launchStore } = await import("./launch-store");
  const { adoptLaunchDraft } = await import("./use-launch-draft");
  t.after(() => launchStore.reset(ready()));

  // `resetToFreshLaunchDraft` writes exactly this URL, hash included, and marks
  // the account that owns the blank draft in the history state. This is the
  // path where the cleanup is the only thing stripping the hash: no step is
  // set, so nothing else can do it — the reopen path is covered twice and
  // hides the gap.
  dom.window.history.replaceState({ blastLaunchDraftOwner: "acct" }, "", "/launch?new_draft=blank#coin");
  launchStore.reset({ ...ready(), accountId: "acct", draftId: "blank", step: "coin", version: 0, stored: null });

  const saved = {
    draft_id: "blank", version: 1, publishing: false, published_launch_id: null,
    draft: launchStore.get().draft, rules: RULES, transactions: [],
  } as unknown as Parameters<typeof adoptLaunchDraft>[0];
  assert.equal(adoptLaunchDraft(saved, "save"), true, "the save is adopted");

  assert.equal(dom.window.location.search, "", "the blank draft's marker is gone");
  assert.equal(dom.window.location.hash, "", "and so is the step it was opened on");
  assert.equal(launchStore.get().step, "coin", "with the step untouched: nothing navigated");
});
