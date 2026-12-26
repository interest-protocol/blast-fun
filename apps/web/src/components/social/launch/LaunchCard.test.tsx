import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";

import { LaunchFixture } from "#web/app/dev/ui/screens/launch-form.dev.tsx";
import { LaunchRefundNotice } from "./LaunchRecoveryNotice";
import { valuation } from "#web/components/blast-ui/blocks/launch/launch-values.tsx";
import { initialLaunchState, issuesOf, launchStore, reviewLaunch, type LaunchState } from "./launch-store";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";

const USDC = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
const BROOK = listedType("BROOK");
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
  quotes: [CREATE_SUI_QUOTE_TYPE, USDC, BROOK],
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
  renderToStaticMarkup(<LaunchFixture state={state} onLogo={() => undefined} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** What the Launch button says, whatever draws it. */
const launchName = (html: string) => text(/<button[^>]*data-launch=""[^>]*>(.*?)<\/button>/.exec(html)![1]!).trim();
/** The element's own opening tag, where its `disabled` would be. */
const tagAt = (html: string, mark: string) => html.slice(html.indexOf(mark), html.indexOf(">", html.indexOf(mark)) + 1);
/** What the sheet says once Launch is pressed. */
const review = (state: LaunchState) => {
  const html = renderToStaticMarkup(<LaunchFixture onLaunch={() => undefined} state={{ ...state, reviewing: true }} />);
  return text(html.slice(html.indexOf('aria-label="Review launch"')));
};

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
  assert.ok(html.includes(`placeholder="${base.selfAddress}"`));
  assert.match(html, /Creator wallet/);
  const { creator_fee_recipient, ...legacy } = draft;
  assert.equal(creator_fee_recipient, "");
  assert.match(card({ ...base, context, draft: legacy }), /placeholder="Your Blast account"/);
  assert.match(card({ ...base, context, draft: { ...legacy, creator_x_handle: "Mira" } }), /Mira/i);
  assert.doesNotMatch(card(base), /Sui address or X @handle/);
});

test("only a launch that pays the publishing wallet says who can claim its fees", () => {
  const note = /Claim fees with<.*>This wallet</;
  const base = ready();
  assert.equal(base.recipientOpen, false);
  assert.match(card(base), note);
  const { creator_fee_recipient, ...legacy } = base.draft;
  assert.equal(creator_fee_recipient, "");
  for (const [name, draft] of Object.entries({
    "Blast account": legacy,
    "X account": { ...base.draft, creator_fee_recipient: "@Mira" },
    "legacy X account": { ...legacy, creator_x_handle: "Mira" },
    "another address": { ...base.draft, creator_fee_recipient: "0x" + "2".repeat(64) },
    "an unreadable recipient": { ...base.draft, creator_fee_recipient: "nope" },
  })) assert.doesNotMatch(card({ ...base, draft }), note, name);
});

test("in the open fee row the note stands at the wallet field, so picking an X account does not move the choice", () => {
  const base = ready({ recipientOpen: true });
  const context = { ...base.context, creator_x_available: true };
  const row = (creator_fee_recipient: string) => {
    const html = text(card({ ...base, context, draft: { ...base.draft, creator_fee_recipient } }));
    return html.slice(html.lastIndexOf("Creator fees", html.indexOf("Wallet X account")));
  };
  const [above, below] = row("").split("Wallet X account") as [string, string];
  assert.doesNotMatch(above, /Claim fees with/);
  assert.match(below, /Creator wallet.*Claim fees with This wallet/);
  const mira = row("@Mira");
  assert.match(mira, /Wallet X account.*Creator X handle/);
  assert.doesNotMatch(mira, /Claim fees with/);
  const noX = text(card({ ...base, context: { ...context, creator_x_available: false } }));
  assert.match(noX, /Creator wallet.*Claim fees with This wallet X accounts Unavailable now/);
});

test("the closed fee row never calls an unfinished recipient your wallet", () => {
  const base = ready();
  const draft = { ...base.draft, creator_fee_recipient: "@" };
  assert.match(text(card({ ...base, draft })), /Creator fees Check recipient/);
  assert.match(text(card(base)), /Creator fees Your wallet · /);
  assert.doesNotMatch(text(card({ ...base, draft, recipientOpen: true })), /Creator fees Check recipient/, "not while it is typed");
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
  assert.match(text(card(off)), /Creator X handle/);
  assert.deepEqual(issuesOf({ ...off, publishing: true }), [], "an already pinned recipient can resume");
  launchStore.reset(base);
});

test("the one page asks for the picture, the name, the ticker, the links, the pair and the first buy", () => {
  const html = card(ready());
  for (const label of ["Name", "Ticker", "X handle", "Telegram", "Website", "Docs URL", "Audit URL", "Start MCap", "Graduates at", "Pool opens at", "Pool price Same", "Trading pair", "First buy", "Launch \\$PIP", "Advanced"]) {
    assert.match(text(html), new RegExp(label), label);
  }
  // Supply is always a billion, so it is a fact and never a setting (owner ruling 2026-12-11).
  const supply = card(ready({ advancedOpen: true, advancedTab: "supply" }));
  assert.match(text(supply), /Token supply 1B/);
  assert.match(supply, /Blast<\/dt><dd>2\.5%<\/dd>/);
  assert.doesNotMatch(text(html), /Coins made|progressbar|Starts at/);
});

test("the recipient is directly accessible before the three Advanced settings", () => {
  const html = card(ready());
  for (const label of ["Description &amp; links", "Graduation", "Pool fee split", "Creator fees", "Auto LP", "Holders", "Adds up to"]) {
    assert.ok(text(html).includes(label), label);
  }
  assert.ok(html.indexOf("Creator fees") < html.indexOf(">Advanced<"));
  assert.doesNotMatch(text(html), /Graduation payouts|Review launch|Edit fee split/);
});

test("one trading pair selector names the current coin", () => {
  const html = card(ready());
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /aria-label="Trading pair, SUI"/);
  assert.doesNotMatch(html, /placeholder="Search coins"/);
  const paired = card(ready({ draft: { ...ready().draft, quote_type: BROOK } }));
  assert.match(paired, /aria-label="Trading pair, BROOK"/);
  assert.match(paired, /Your first buy in BROOK/);
});

test("with the raise coin's rate, market caps read in dollars and keep the coin amount on hover", () => {
  assert.equal(renderToStaticMarkup(<>{valuation(4_518_000 / 0.8194, "MANIFEST", "0.000235")}</>), '<span title="5.5M MANIFEST">$1.3K</span>');
  assert.match(renderToStaticMarkup(<>{valuation(6_102, "SUI", null)}</>), /^6\.1K .*SUI/, "no rate, the coin amount");
});

test("the pool price warns only when the pool opens below the curve's last price", () => {
  const poolPrice = (split: { curve_bps: number; pool_bps: number }) =>
    /<dt>Pool price<\/dt>(<dd[^>]*>)<span>([^<]+)/.exec(card(ready({ draft: { ...ready().draft, ...split } })))!.slice(1);
  assert.deepEqual(poolPrice({ curve_bps: 8_194, pool_bps: 1_556 }), ["<dd>", "Same"]);
  assert.deepEqual(poolPrice({ curve_bps: 8_194, pool_bps: 1_400 }), ["<dd>", "11% higher"]);
  assert.deepEqual(poolPrice({ curve_bps: 8_000, pool_bps: 1_750 }), ['<dd data-tone="warn">', "13% lower"]);
});

test("post-quantum is a toggle on the card, and names what launching costs either way", () => {
  const off = card(ready());
  assert.match(text(off), /Post-quantum publishing 2.5 SUI.*Required balance 3 SUI/);
  assert.match(review(ready()), /Creation fee 1 SUI Gas reserve 2 SUI.*Unused gas Stays in your wallet/);
  assert.match(off, /<button(?=[^>]*aria-checked="false")(?=[^>]*aria-label="Post-quantum publishing")(?=[^>]*role="switch")/);
  const on = card(ready({ selectPostQuantum: true }));
  assert.match(text(on), /Post-quantum publishing 2.5 SUI.*Required balance 3.5 SUI \+ gas/);
  const terms = review(ready({ selectPostQuantum: true }));
  assert.match(terms, /Launch fee 3.5 SUI/);
  assert.doesNotMatch(terms, /Gas reserve/);
  assert.match(terms, /Paid first 2.5 SUI If publishing fails Refunded/);
  const stored = { post_quantum: ready().context.post_quantum, publishing: true, payment_state: "paid" } as LaunchState["stored"];
  const paid = text(card(ready({ publishing: true, stored })));
  assert.match(paid, /Paid 2.5 SUI/);
  const resumed = review(ready({ publishing: true, stored }));
  assert.match(resumed, /Creation fee 1 SUI/);
  assert.match(resumed, /Publishing fee Already paid/);
  assert.doesNotMatch(resumed, /Paid first/);
  assert.match(resumed, /Resume launch/);
  assert.match(on, /<button(?=[^>]*aria-checked="true")(?=[^>]*aria-label="Post-quantum publishing")(?=[^>]*role="switch")/);
});

test("a post-quantum coin pays its own price instead of the launch price, before and after its draft is stored", () => {
  // The contract's own 1 SUI stays in both.
  const rules = { ...RULES, creation_fee: "5000000000" };
  const context = { ...ready().context, rules, launch_fee: "4000000000" };
  for (const change of [{ context, rules }, { rules, stored: { launch_fee: "4000000000" } as LaunchState["stored"] }]) {
    assert.match(review(ready(change)), /Creation fee 5 SUI/);
    assert.match(review(ready({ ...change, selectPostQuantum: true })), /Launch fee 3.5 SUI/);
  }
});

test("waiting for default amounts never asks for a graduation correction", () => {
  const state = ready();
  const draft = { ...state.draft, graduation_target: 0, virtual_quote: 0 };
  const pending = { ...state, draft, amountsFor: draft.quote_type };
  assert.doesNotMatch(text(card(pending)), /Fix graduation/);
  assert.match(text(card(pending)), /Launch \$PIP/);
  assert.match(text(card({ ...pending, logoUrl: null })), /Add logo/);
  assert.match(text(card({ ...pending, amountsFor: null })), /Fix graduation/);
  assert.ok(issuesOf(pending).length > 0, "publishing still requires valid amounts");
});

test("a failed allocation name lookup on blur stays quiet until validation, and a name with an @ is never looked up", async t => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SuiGrpcClient } = await import("@mysten/sui/grpc");
  const lookup = t.mock.method(SuiGrpcClient.prototype, "resolveNameServiceAddress", async () => ({ address: null }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const base = ready({ recipientOpen: true });
  const render = (reviewed: boolean, address = "missing.sui") => act(async () => {
    const draft = { ...base.draft, fee_recipients: [{ label: "Team", address, bps: 100 }] };
    const state = { ...base, draft, reviewed };
    root.render(<LaunchFixture state={state} onLogo={() => undefined} />);
  });
  await render(false);
  const input = host.querySelector<HTMLInputElement>('[data-f="fee_recipients.0.address"]')!;
  await act(async () => { input.focus(); input.blur(); });
  assert.equal(lookup.mock.calls.length, 1);
  assert.equal(input.getAttribute("aria-invalid"), null);
  assert.doesNotMatch(host.textContent!, /no wallet address/);
  await render(true);
  assert.equal(input.getAttribute("aria-invalid"), "true");
  assert.match(host.textContent!, /no wallet address/);

  await render(true, "@missing");
  await act(async () => { input.focus(); input.blur(); });
  assert.equal(input.getAttribute("aria-invalid"), "true");
  assert.match(host.textContent!, /Use a 0x address or name\.sui/);
  assert.equal(lookup.mock.calls.length, 1, "a name with an @ is never looked up");
});

test("a fee split over the whole fee is marked, not silently accepted", () => {
  const over = ready();
  const state = { ...over, draft: { ...over.draft, creator_fee_bps: 8_000, holders_fee_bps: 5_000 } };
  const html = card(state);
  assert.match(text(html), /Adds up to 130%/);
  assert.doesNotMatch(text(html), /Reduce by/);
  assert.match(text(card({ ...state, reviewed: true })), /Reduce by 30%/);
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
  assert.match(tagAt(html, "data-launch"), /disabled/, "resume waits for the wallet");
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

test("an unfinished draft names its invalid fields on the button, also while the wallet is checked", () => {
  const base = ready();
  const noWallet = { ...base, selfAddress: null, checkingWallet: false };
  const draft = { ...base.draft, x_handle: "elon/evil" };
  for (const unfinished of [card({ ...noWallet, draft }), card({ ...base, draft })]) {
    assert.equal(launchName(unfinished), "Fix the links to launch");
    assert.doesNotMatch(tagAt(unfinished, "data-launch"), /disabled/, "a press leads to the bad field");
  }

  // No wallet is not something the form can fix: the button names it, once the lookup is over.
  assert.equal(launchName(card(noWallet)), "Verify your selected wallet to launch");
});

/**
 * A coin the page has no price for still launches. The creator sets the two
 * amounts themselves and their figures publish, so nothing on the card asks
 * them to wait for a price or to pick another coin (Jose, 2026-12-13).
 */
test("a raise coin with no price does not stop the launch", () => {
  const base = ready();
  const priceless = card({ ...base, draft: { ...base.draft, quote_type: BROOK }, raiseMinimum: null });
  assert.doesNotMatch(text(priceless), /price is needed|Wait(ing)? for (a )?price|choose another coin|another pair/i);
  // `tagAt` slices from the mark, so it returns something misleading when the mark is absent: prove the
  // button is there before reading it, or "not disabled" would pass on a card with no Launch at all.
  const launch = tagAt(priceless, "data-launch");
  assert.match(launch, /^data-launch[^>]*>$/, "the Launch button is on the card");
  assert.match(launch, /disabled/, "server markup waits for a verified wallet");
});

test("a resuming creator can open Advanced and read what they are about to finish", () => {
  const html = card(ready({ publishing: true, advancedOpen: true, advancedTab: "curve" }));
  // The header is outside the lock, so it can be pressed; the fields inside it are not.
  assert.equal(lockedAt(html, ">Advanced<"), false, "an Advanced header stays pressable while publishing");
  assert.equal(lockedAt(html, 'data-f="graduation_target"'), true, "its fields stay locked");
  // And the figures are readable: the point of opening it.
  assert.match(text(html), /Raise target/);
});

test("the first buy closes once the launch exists, because the server would refuse it", () => {
  const live = card(ready({ publishing: true, publishedLaunchId: "0xlaunch" }));
  assert.equal(lockedAt(live, 'data-f="first_buy"'), true, "a live coin's first buy cannot be saved, so it is not offered");
  const resuming = card(ready({ publishing: true }));
  assert.equal(lockedAt(resuming, 'data-f="first_buy"'), false, "while the launch does not exist yet it is the one field that moves");
});

test("a bad link opens with its inline error and a programmatic description", () => {
  const broken = ready({ draft: { ...ready().draft, x_handle: "elon/evil" } });
  launchStore.reset(broken);
  reviewLaunch(issuesOf(broken));
  const html = card(launchStore.get());
  assert.equal(launchStore.get().descriptionOpen, true);
  assert.equal(text(html).split("Use the handle without the @").length - 1, 1);
  assert.match(html, /aria-describedby="cr-error-x_handle"/);
  assert.match(html, /id="cr-error-x_handle"/);
});

test("following fee guidance opens Creator fees and leaves Advanced closed", () => {
  const broken = ready({ draft: { ...ready().draft, creator_fee_bps: 9_000 } });
  launchStore.reset(broken);
  reviewLaunch(issuesOf(broken));
  assert.equal(launchStore.get().advancedOpen, false);
  assert.equal(launchStore.get().recipientOpen, true);
});

test("supply and venue errors select the relevant Advanced tab", () => {
  for (const [path, tab] of [["curve_bps", "supply"], ["pool_fee", "pool"]] as const) {
    const broken = ready({ draft: { ...ready().draft, [path]: 0 } });
    launchStore.reset(broken);
    reviewLaunch(issuesOf(broken));
    assert.equal(launchStore.get().advancedTab, tab);
    assert.equal(launchStore.get().advancedOpen, true);
    assert.equal(launchStore.get().recipientOpen, false);
  }
});

test("a share the draft already pays is shown, not only counted", () => {
  const html = card(ready({
    draft: { ...ready().draft, creator_fee_bps: 3_000, holders_fee_bps: 3_000, auto_lp_fee_bps: 2_000, burn_fee_bps: 0, fee_recipients: [{ label: "Team", address: "0xabc", bps: 2_000 }] },
    recipientOpen: true,
  }));
  assert.match(html, /Team/, "the recipient is named");
  assert.match(html, /value="20"/, "and its share is on the page beside the four that are editable");
  assert.match(text(html), /Adds up to 100%/);
});

test("first-buy progress is only shown for a positive buy and valid target", () => {
  const base = ready({ logoUrl: null });
  const draft = { ...base.draft, first_buy: 1 };
  assert.match(text(card({ ...base, draft })), /0\.1% of target/);
  const share = (first_buy: number) => text(card({ ...base, draft: { ...draft, first_buy, graduation_target: 1_000 } })).match(/First buy (.*?target)/)?.[1];
  assert.deepEqual([0.5, 25, 999.9, 1_000, 10_603].map(share), ["&lt;0.1% of target", "2.5% of target", "99% of target", "100% of target", "Over target"],
    "short enough for half a line on a phone, and never rounded up to a full raise");
  assert.doesNotMatch(text(card({ ...base, draft: { ...draft, graduation_target: 0 } })), /% of target/);
  assert.doesNotMatch(text(card(base)), /% of target/);
});

test("a fee error does not invent a first-buy error", () => {
  const broken = ready({ draft: { ...ready().draft, creator_fee_bps: 9_000, first_buy: 1 }, reviewed: true });
  const messages = issuesOf(broken).map((issue) => issue.message);
  assert.ok(messages.some((message) => /Make the shares add up to 100%/.test(message)), "the fees are wrong");
  assert.ok(!messages.some((message) => /first buy can't go through/.test(message)), "and the first buy is not");
  assert.match(text(card(broken)), /Fix the fees to launch/);
});

test("a creator resuming a launch can still copy a recipient's address", () => {
  const paid = { ...ready().draft, creator_fee_bps: 3_000, holders_fee_bps: 3_000, auto_lp_fee_bps: 2_000, burn_fee_bps: 0, fee_recipients: [{ label: "Team", address: "0x" + "a".repeat(64), bps: 2_000 }] };
  const html = card(ready({ draft: paid, publishing: true, recipientOpen: true }));
  const copy = html.indexOf("Copy this address");
  assert.notEqual(copy, -1, "the copy control is on the page");
  // Reading is not editing: the lock is around the fields, not around this.
  assert.equal(lockedAt(html, "Copy this address"), false);
  assert.equal(lockedAt(html, 'data-f="creator_fee_bps"'), true, "while the shares beside it stay locked");
});

test("following the guidance brings the first bad field on screen, not the top of the page", async (t) => {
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

  const broken = ready({ recipientOpen: true, draft: { ...ready().draft, creator_fee_bps: 9_000 } });
  await act(async () => root.render(<LaunchFixture state={broken} onLogo={() => undefined} />));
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
  assert.equal(launchStore.get().recipientOpen, true);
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
  const state = ready({ draft, recipientOpen: true });

  const complaints: string[] = [];
  const realError = console.error;
  console.error = (...args: readonly unknown[]) => {
    complaints.push(args.map((arg) => String(arg)).join(" "));
  };
  t.after(() => {
    console.error = realError;
  });

  await act(async () => root.render(<LaunchFixture state={state} onLogo={() => undefined} />));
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

test("the press waits for the Creator fees panel to expand", async (t) => {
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

  const broken = ready({ recipientOpen: true, draft: { ...ready().draft, creator_fee_bps: 9_000 } });
  await act(async () => root.render(<LaunchFixture state={broken} onLogo={() => undefined} />));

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
  assert.equal(panels.length, 1, "the fee error is directly inside Creator fees");
  assert.deepEqual(asked, [], "nothing scrolls during expansion");
  await act(async () => finish.get(panels[0]!)!());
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

test("confirmed creation no longer asks for a second payment", () => {
  const html = text(card(ready({ publishing: true, networkFees: "wallet", accountId: "acct", receipt: { launchId: "0xabc" } })));
  assert.match(html, /Your coin Live/);
  assert.doesNotMatch(html, /Required balance/);
  assert.match(html, /Finish saving/);
});

test("team wallets: the supply is one sum, and going over it is one offer, never a silent change", async (t) => {
  const { installTestDom } = await import("../../../../test/fixtures/social/test-dom.ts");
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { useLaunchState } = await import("./launch-store");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const Live = () => <LaunchFixture state={useLaunchState()} />;
  const supply = ready({ advancedOpen: true, advancedTab: "supply", checkingWallet: false, selfAddress: null });
  const wallet = (bps: number, label = "Marketing") => ({ label, address: "0x" + "7".repeat(64), bps });
  const show = async (change: Partial<LaunchState["draft"]>) => {
    launchStore.reset({ ...supply, draft: { ...supply.draft, ...change } });
    await act(async () => root.render(<Live />));
  };
  const button = (label: string | RegExp) => [...host.querySelectorAll("button")].find((each) => typeof label === "string" ? each.textContent === label : label.test(each.textContent!));
  const press = (label: string) => act(async () => button(label)!.click());
  const fact = (label: string) => [...host.querySelectorAll("dt")].find((name) => name.textContent === label)?.nextElementSibling?.textContent ?? null;
  const main = () => host.querySelector("[data-launch]")!.textContent;

  // The default supply is all given out: exactly 100%.
  await show({});
  assert.equal(fact("Total supply"), "100%");
  await press("Add team wallet");
  assert.deepEqual(launchStore.get().draft.recipients, [{ label: "", address: "", bps: 0 }]);
  assert.ok(host.querySelector('input[aria-label="Team wallet: name"]'));

  // Over: the button says by how much, and the curve moves only on a press.
  await show({ recipients: [wallet(500)] });
  assert.equal(fact("Total supply"), "105%");
  assert.equal(main(), "Reduce supply by 5%");
  assert.equal(launchStore.get().draft.curve_bps, 8_194);
  await press("Set curve to 76.94%");
  assert.deepEqual([launchStore.get().draft.curve_bps, launchStore.get().draft.pool_bps], [7_694, 1_556], "the pool keeps its share");
  assert.equal(fact("Total supply"), "100%");
  assert.equal(button(/^Set curve/), undefined);
  assert.equal(issuesOf(launchStore.get()).length, 0);

  // Over with no curve left to give and no team share: the pool is what must come down, so the press lands there.
  await show({ curve_bps: 100, pool_bps: 9_900, recipients: [] });
  assert.equal(main(), "Reduce supply by 2.5%");
  assert.equal(button(/^Set curve/), undefined);
  assert.equal(host.querySelector('[data-f="recipients"] input')!.getAttribute("aria-label"), "Pool (% of supply)");

  // Under: what nobody gets is locked, and said.
  await show({ curve_bps: 7_000, recipients: [wallet(500)] });
  assert.equal(fact("Locked forever"), "6.94%");
  assert.equal(issuesOf(launchStore.get()).length, 0);

  // The contract pays 16. What is left over takes one place, so the last wallet starts with all of it.
  const fifteen = Array.from({ length: 15 }, (_, index) => ({ ...wallet(10, `W${index}`), address: "0x" + (index + 1).toString(16).repeat(64).slice(0, 64) }));
  await show({ curve_bps: 7_000, recipients: fifteen });
  await press("Add team wallet");
  assert.equal(launchStore.get().draft.recipients.at(-1)!.bps, 10_000 - 7_000 - 1_556 - 250 - 150);
  assert.equal(button("Add team wallet")!.disabled, true);
  assert.match(host.textContent!, /16 of 16/);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove W0"]')!.click());
  assert.equal(launchStore.get().draft.recipients.length, 15);
  assert.equal(launchStore.get().draft.recipients[0]!.label, "W1");

  // A wrong address keeps Launch off; a launch on its way keeps the wallets to read and copy, not to change.
  await show({ curve_bps: 7_000, recipients: [{ ...wallet(500), address: "bad" }] });
  assert.equal(main(), "Fix the team wallets to launch");
  const sent = text(card(ready({ publishing: true, advancedOpen: true, advancedTab: "supply", draft: { ...supply.draft, curve_bps: 7_000, recipients: [wallet(500)] } })));
  assert.match(sent, /Marketing 0x7777…7777/);
  assert.doesNotMatch(sent, /Add team wallet/);
});

test("the banner is in Description & links, and one alone counts as added", () => {
  const cover = { url: "https://blob.example/banner.webp" } as LaunchState["cover"];
  assert.match(text(card(ready())), /Description &amp; links Optional/);
  const html = card(ready({ cover, descriptionOpen: true }));
  assert.match(text(html), /Description &amp; links Added/);
  assert.match(html, /<img alt="Banner preview"[^>]*src="https:\/\/blob\.example\/banner\.webp"/);
  const order = ["Description", "Banner", "Tagline", "Website"].map((label) => html.indexOf(`>${label}<`));
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  assert.match(card(ready({ cover, descriptionOpen: true, coverRemoving: true })), /aria-busy="true"/);
});

test("a busy logo keeps an accessible label and uses the kit ring over the preview", () => {
  const html = card(ready({ logoPreview: "blob:pending" }));
  assert.match(html, /aria-label="Uploading logo"/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /class="k-spin"/);
  assert.doesNotMatch(html, />Uploading…</);
});

test("a refund the server unwound names what came back beside an editable launch; an older refunded answer asks for a new draft", () => {
  const recipient = "0x12" + "0".repeat(58) + "abcd";
  const refund = { fee_mist: "5000000000", recipient, payment_digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi", refund_digest: "Abc9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bxyz", refunded_at_ms: 1 };
  const stored = { publishing: false, published_launch_id: null, recovery: { unresolved: 0, refund } } as unknown as LaunchState["stored"];
  const refundOf = (state: LaunchState) => renderToStaticMarkup(<LaunchRefundNotice state={state} />);
  const unwound = refundOf(ready({ stored }));
  // `text` folds the no-break space; the markup keeps the amount and its unit together.
  assert.match(unwound, /5(?:\u00a0|&nbsp;)SUI refunded/);
  assert.match(text(unwound), /Publishing failed\. 5 SUI refunded to 0x1200…abcd · tx Abc…xyz(?: \(refund on the explorer, opens in a new tab\))? ?\. You can edit and launch again\. Dismiss/);
  assert.match(text(card(ready({ stored }))), /Launch \$PIP/, "the launch stays available below the notice");
  assert.doesNotMatch(text(unwound), /Start a new draft/);
  // Without the paying wallet the sentence drops the address, never invents one.
  const unnamed = { ...stored!, recovery: { unresolved: 0, refund: { ...refund, recipient: undefined } } } as LaunchState["stored"];
  assert.match(text(refundOf(ready({ stored: unnamed }))), /5 SUI refunded · tx Abc…xyz/);

  const pinned = { publishing: true, published_launch_id: null, payment_state: "refunded", post_quantum: ready().context.post_quantum } as unknown as LaunchState["stored"];
  const older = text(card(ready({ publishing: true, stored: pinned })));
  assert.match(older, /Publishing Failed Publishing fee Refunded Start a new draft to launch/);
  assert.doesNotMatch(older, /You can edit and launch again/);
});
