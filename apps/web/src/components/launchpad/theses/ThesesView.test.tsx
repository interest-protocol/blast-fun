import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { FIXTURE_ALPHA_THESES, FIXTURE_LAUNCH_ALPHA } from "../../../../../../packages/server/test/fixtures/modules/launchpad-social/fixtures.ts";
import type { PublicPost } from "@blast/core/modules/launchpad-social/post-contract.ts";

import { ComposerForm } from "./ComposerForm";
import { afterRead, EMPTY_DRAFT, INITIAL_THESES, type ThesesState } from "./theses-model";
import { ThesesView } from "./ThesesView";

const PROVENANCE = {
  source: "replica", network: "mainnet", deployment: "5d2f2a4be1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c",
  checkpoint: 326_274_009, timestampMs: 1, observedAt: 1_790_000_000_000, lagMs: 400,
} as const;
const [UPDATE, DUPLICATE, REVISED] = FIXTURE_ALPHA_THESES.theses;

function stateOf(items: readonly PublicPost[], nextCursor: string | null = null): ThesesState {
  return afterRead(INITIAL_THESES, { launchId: FIXTURE_LAUNCH_ALPHA, theses: { state: "available", data: { items, nextCursor }, provenance: PROVENANCE } });
}

function render(state: ThesesState) {
  return renderToStaticMarkup(<ThesesView state={state} symbol="ALPHA" onMore={() => {}} onRetry={() => {}} />);
}

function text(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, "\"").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

test("each post shows its kind, stance, author, text, evidence, checked facts, times and provenance", () => {
  const html = render(stateOf([UPDATE, DUPLICATE, REVISED], "next"));
  const words = text(html);
  assert.equal(html.match(/<article/g)?.length, 3);
  assert.equal(html.match(/<article[^>]*tabindex="-1"/g)?.length, 3, "each post can take focus after Show more");
  assert.match(words, /0x4242…4242 , 1 Oct ’26 Creator update/, "an unnamed author with a disclosed wallet shows that wallet");
  assert.match(words, /Liquidity plan published; migration target unchanged\./);
  assert.match(words, /unchanged\. example\.com\/alpha-plan Disclosed wallet Holding Held Checked 1 Oct ’26/, "the well does not repeat the author's wallet");
  assert.match(words, /Holding Not held Checked 1 Oct ’26/);
  assert.doesNotMatch(words, /Author’s disclosure|Small holder|Creator wallet, holding/, "the well shows the disclosure; the author's own words about it never repeat it");
  assert.match(html, /class="num [^"]*up[^"]*">Held</, "held reads green");
  assert.match(html, /class="num [^"]*down[^"]*">Not held</, "not held reads red");
  assert.match(words, /Anonymous , 1 Oct ’26 Neutral/, "no wallet known: plain words, nothing to tap");
  assert.doesNotMatch(words, /00000000…00/, "the internal author ID never shows");
  assert.doesNotMatch(words, /own claim|Blast does not review or endorse/i);
  assert.match(words, /Revised 1 Oct ’26/);
  assert.doesNotMatch(words, /[Cc]heckpoint|5d2f2a/);
  assert.match(html, /<a href="https:\/\/example\.com\/alpha-plan" rel="nofollow noopener noreferrer ugc" target="_blank" referrerPolicy="no-referrer">example\.com\/alpha-plan<\/a>/);
  assert.match(html, /<span class="body">/, "the body keeps its line breaks as text");
  assert.match(words, /Show more theses/);
  assert.doesNotMatch(words, /Source Network Sui mainnet/);
});

test("the author opens their profile, or copies their wallet in one tap, with no box in between", () => {
  const wallet = `0x${"ab".repeat(32)}`;
  const html = render(stateOf([
    { ...DUPLICATE, author: { type: "account", callsign: "quasar", displayName: "Quasar", avatarUrl: null, verified: true } },
    { ...REVISED, author: { type: "address", address: wallet } },
    { ...UPDATE, author: null, disclosure: { text: null, walletAddress: null, verification: "not_requested", observedCheckpoint: null, observedAt: null } },
  ]));
  assert.equal(html.match(/href="\/@quasar"/g)?.length, 2, "the name and the picture open the profile");
  assert.match(html, /<a title="@quasar" href="\/@quasar">Quasar<\/a>/);
  assert.match(html, /<button aria-label="0xabab…abab\. Copy wallet address"/, "a wallet is one copy button");
  for (const name of html.match(/<span class="name">.*?<\/span><(?:span|\/h3)/g) ?? []) assert.doesNotMatch(name, /data-inspect-value|aria-haspopup/, "nothing opens a box");
  assert.match(text(html), /Anonymous , 1 Oct ’26/);
});

test("text and links stay inert: markup is shown as text and only https links are links", () => {
  const hostile: PublicPost = {
    ...DUPLICATE,
    body: "<script>alert(1)</script> [click](javascript:alert(1)) <img src=x onerror=alert(1)>",
    evidenceLinks: ["https://example.com/ok", "javascript:alert(1)"],
    disclosure: { ...DUPLICATE.disclosure, text: "<b>bold</b>" },
  };
  const html = render(stateOf([hostile]));
  assert.doesNotMatch(html, /<script|<img|<b>|href="javascript/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(html.match(/<a /g)?.length, 1, "only the https link is a link");
});

test("no score, summary, profit, copy trading or chat appears anywhere", () => {
  const words = text(render(stateOf([UPDATE, DUPLICATE, REVISED])));
  assert.doesNotMatch(words, /\bscore|summary|summar|\bAI\b|PnL|profit|copy|chat|follow|reply|like/i);
});

test("loading, empty, stale and unavailable theses say so in words; a failed page keeps the posts", () => {
  assert.match(text(render(INITIAL_THESES)), /Loading Fetching thesis…/);
  const empty = afterRead(INITIAL_THESES, { launchId: FIXTURE_LAUNCH_ALPHA, theses: { state: "empty", provenance: PROVENANCE } });
  assert.match(text(render(empty)), /No theses yet\./);
  const unavailable = afterRead(INITIAL_THESES, null);
  assert.match(text(render(unavailable)), /Unavailable Thesis couldn’t load\. Try again/);
  const stale = afterRead(stateOf([DUPLICATE]), { launchId: FIXTURE_LAUNCH_ALPHA, theses: { state: "unavailable", reason: "replica-unavailable" } });
  const staleWords = text(render(stale));
  assert.match(staleWords, /Delayed Thesis may be out of date/);
  assert.match(staleWords, /Graduation looks near for Alpha\./);
  const failedPage = { ...stateOf([DUPLICATE], "next"), moreError: "More theses couldn’t load. Try again." };
  assert.match(text(render(failedPage)), /Graduation looks near for Alpha\. .*More theses couldn’t load/);
  const loadingMore = render({ ...stateOf([DUPLICATE], "next"), loadingMore: true });
  assert.match(loadingMore, /aria-label="Loading more theses"/);
});

function form(overrides: Partial<Parameters<typeof ComposerForm>[0]> = {}) {
  return renderToStaticMarkup(
    <ComposerForm embedded
      draft={EMPTY_DRAFT}
      creator signer="wallet"
      pending={null}
      problems={[]}
      result={null}
      onChange={() => {}}
      onPost={() => {}}
      {...overrides}
    />,
  );
}

test("the composer labels every field with its limit and uses only the active signer", () => {
  const html = form();
  const words = text(html);
  assert.match(html, /<select[^>]*id="[^"]+"/);
  assert.match(words, /Post type Community thesis Creator thesis Creator update/);
  assert.match(html, /aria-label="Stance"/);
  assert.equal(html.match(/role="radio"/g)?.length, 3);
  assert.match(words, /Thesis 0 \/ 1,000/);
  assert.match(words, /Add evidence link \(0\/3\)/);
  assert.doesNotMatch(words, /Disclosure|Share the wallet|Wallet public/i);
  assert.match(words, /Post thesis/);
  assert.match(words, /Requires a free wallet signature/);
  assert.doesNotMatch(text(form({ signer: "privy", creator: false })), /Post with|Creator update|free wallet/);
});

test("a creator update needs no stance; problems, progress and the result are announced", () => {
  assert.match(form({ draft: { ...EMPTY_DRAFT, kind: "creator_update" } }), /Stance \(optional for a creator update\)/);
  const blocked = form({ problems: ["Choose a stance: Bullish, Bearish or Neutral."] });
  assert.match(blocked, /role="alert"[^>]*>.*Choose a stance/s);
  const posting = form({ pending: "wallet" });
  assert.match(posting, /aria-disabled="true"/);
  assert.match(text(posting), /Waiting for the wallet and Blast…/);
  const done = form({ result: { tone: "ok", message: "Posted as a community thesis." } });
  assert.match(done, /role="status"[^>]*>Posted as a community thesis\./);
  const failed = form({ result: { tone: "problem", message: "The wallet couldn’t sign the proof, so nothing was posted. Try again. Code: sign_failed." } });
  assert.match(failed, /role="alert"[^>]*data-tone="problem"[^>]*>.*couldn’t sign the proof.*sign_failed/s, "a failure is an alert with its code");
  assert.match(failed, /role="status"/, "the status region stays mounted for the next announcement");
  const declined = form({ result: { tone: "cancelled", message: "Signing in was cancelled. Nothing was posted." } });
  assert.match(declined, /role="status"[^>]*data-tone="cancelled"[^>]*>Signing in was cancelled/);
  assert.doesNotMatch(declined, /role="alert"/, "a cancel is calm");
});

test("the collapsed composer exposes no fields and validates each evidence URL in the editor", () => {
  const html = renderToStaticMarkup(<ComposerForm draft={EMPTY_DRAFT} symbol="ALPHA" signer="wallet" creator={false} problems={[]}
    pending={null} result={null} onChange={() => {}} onPost={() => {}} />);
  assert.match(text(html), /Write a thesis/);
  assert.doesNotMatch(html, /<textarea/);
  const links = form({ draft: { ...EMPTY_DRAFT, links: "https://example.com\nhttp://unsafe.test" } });
  assert.equal(links.match(/type="url"/g)?.length, 2);
  assert.equal(links.match(/aria-invalid="true"/g)?.length, 1);
});
