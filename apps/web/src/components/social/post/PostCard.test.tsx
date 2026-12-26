import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import type { FeedItem } from "@blast/core/modules/social/contracts/items.ts";

import { feedItem, fixturePresale, FIXTURE_ADDRESS, FIXTURE_NOW } from "../../../../test/fixtures/social/feed-fixtures.ts";
import { FeedOverlaysProvider } from "../feed-ui/shell-bridge";
import { seedTradeStoryPrices, tradeStoryItems } from "../../../../test/fixtures/social/home/trade-story.ts";
import { SocialViewerProvider } from "../SignInGate";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { PostCard } from "./PostCard";
import { PostPage } from "./PostPage";
import { rocketCount, rocketLabel } from "./post-model";

/** UI-03: the post card's markup for each variant, rendered on the server as the app router would. */

function at(node: ReactNode, viewer?: string): string {
  const tree = viewer ? (
    <SocialViewerProvider signedIn callsign={viewer} getAccessToken={async () => "token"}>
      {node}
    </SocialViewerProvider>
  ) : node;
  return renderToStaticMarkup(<PathnameContext value="/">{tree}</PathnameContext>);
}

const card = (item: FeedItem, viewer?: string) => at(<PostCard item={item} nowMs={FIXTURE_NOW} />, viewer);
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");


/** No More menu (Jose, 2026-12-18): the thesis's own actions are icons on its last line, beside the rocket. */
function assertActionIcons(html: string, labels: readonly string[], label?: string): void {
  assert.doesNotMatch(html, /aria-label="More"/, label);
  const names = [...html.matchAll(/aria-label="((?:On-chain: open this transaction in the explorer|Share: copy the link to this thesis|Report thesis[^"]*|Delete this thesis))"/g)].map((match) => match[1]);
  assert.deepEqual(names, labels, label);
}

/** A footer call to action: the neutral shared button once its dialog is mounted, the same button as a link before. */
const ctaButton = (label: string) => new RegExp(`<button(?=[^>]*aria-haspopup="dialog")(?=[^>]*class="k-btn cta")[^>]*>${label}</button>`);
const ctaLink = (label: string, href: string) => new RegExp(`<a class="k-btn cta" href="${href}">${label}</a>`);

test("§3.1 a named commit is a thesis: avatar link, name with the check, 6m linked to Suiscan, Blasted $2,000 in green, the words, the MRDN well", () => {
  const html = card(feedItem());
  // Every feed item is the one thesis row (`ThesisPost`), wrapped only to carry its entry and kind.
  const wrap = [...JSDOM.fragment(html).children].find((node) => node.matches('div.thesis[data-entry-id="a:5000:1:0:0"][data-kind="presale_commit"]'));
  assert.ok(wrap);
  const post = wrap.querySelector(":scope > article.hp");
  assert.ok(post);
  const heading = [...wrap.querySelectorAll("h3")].find((node) => node.id === post.getAttribute("aria-labelledby"));
  assert.match(heading?.textContent ?? "", /^Mira Chen, 6m/);
  assert.match(html, /<a aria-label="Mira Chen" class="lead" href="\/@mirachen">/);
  assert.match(html, /<span class="name"><a href="\/@mirachen">Mira Chen<\/a><\/span><span class="marks"><span [^>]*aria-label="Verified"/);
  assert.match(html, /<span class="time"><a href="https:\/\/suiscan\.xyz\/mainnet\/tx\/8Fq1+" rel="noopener noreferrer" target="_blank" title="[^"]+ UTC"><time dateTime="[^"]+">6m<\/time>/);
  assert.match(html, /<span class="action num" data-k="up">Blasted \$2,000<\/span><span class="body">Been using their app for months\. First presale I have joined with real size\.<\/span>/);
  // The coin in the one well, linked to its sale; a commit has no price yet, so no stat columns.
  assert.match(html, /<a aria-label="\$MRDN, Meridian" class="well compact link" href="\/presale\/0x(ab)+"><span class="row" data-stats="0">.*class="mk s34 mk-0x(ab)+"/s);
  assert.match(html, /<span class="thru" title="Through this thesis">.*<b class="num">6<\/b> blasted too<span class="thruAmt"> · <span class="num">\$3\.2K<\/span>/s);
  // While the commit dialog is not built, "Blast" is a link to the presale page; with it, a dialog button.
  assert.match(html, ctaLink("Blast", "\\/presale\\/0x(ab)+"));
  const withDialog = at(<FeedOverlaysProvider value={{ openCommit: () => undefined }}><PostCard item={feedItem()} nowMs={FIXTURE_NOW} /></FeedOverlaysProvider>);
  assert.match(withDialog, ctaButton("Blast"));
  // Its own actions: the on-chain proof link, share, report (a visitor's goes through sign-in).
  assertActionIcons(html, ["On-chain: open this transaction in the explorer", "Share: copy the link to this thesis", "Report thesis. Sign in first"]);
});

test("§3.1: user text is plain text: a display name and a why with markup and a domain are never markup or links", () => {
  const html = card(feedItem({
    actor: { ...(feedItem().actor as Extract<FeedItem["actor"], { type: "account" }>), display_name: "<b>x</b> see blast.fun" },
    why: { why_id: "w", text: "<script>alert(1)</script> visit https://blast.fun" },
  }));
  assert.doesNotMatch(html, /<b>x<\/b>|<script>|href="https:\/\/blast\.fun"/);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt; see blast\.fun/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; visit https:\/\/blast\.fun/);
});

test("§3.1 own thesis: the You tag, no Follow, no call to action", () => {
  const html = card(feedItem(), "mirachen");
  assert.match(html, /<span class="tag">You<\/span>/);
  assert.doesNotMatch(html, /<(?:a|button)\b[^>]*>Blast<|View presale|>Follow</);
});

test("§3.8 big commit: Big blast, the wallet's gradient and short address, no name link", () => {
  const html = card(feedItem({ actor: { type: "address", address: FIXTURE_ADDRESS, short: "0x1a2b…9f0e" }, why: null }));
  assert.match(html, /<span class="tag up">Big blast<\/span>/);
  assert.match(html, /<span class="lead"><span aria-hidden="true" class="wav"><svg[^>]*><defs><linearGradient id="wav-\d+"[^>]*><stop offset="0" stop-color="hsl\(\d+ 70% 66%\)"/);
  // No inline style anywhere: the page's CSP allows none.
  assert.doesNotMatch(html, / style="/);
  assert.match(html, /<span class="name"><span class="mono">0x1a2b…9f0e<\/span><\/span>/);
  assert.doesNotMatch(html, /class="body"/);
});

test("§3.4 call: Called, the words, then the well with the price now and the result (shown once), View presale", () => {
  const presale = fixturePresale({
    symbol: "KSTL", name: "Kestrel", lifecycle: "migrated",
    market: { presale_price_usd: "0.0005", price_usd: "0.0021", price_as_of_ms: FIXTURE_NOW, multiple: "4.2000" },
  });
  const html = card(feedItem({ call: true, presale, do_the_same: { kind: "commit", enabled: false, label: "View presale", href: `/presale/${presale.presale_id}` } }));
  assert.match(html, /<span class="action num" data-k="">Called( \$[^<]+)?<\/span>/);
  assert.equal(html.match(/4\.2×/g)?.length, 1, "the result is not repeated");
  assert.match(html, /<a aria-label="\$KSTL, Kestrel" class="well compact link"[^>]*>.*<small>Now<\/small><b class="num">\$0\.0021<\/b>.*<small>Since<\/small><b class="num up">4\.2×<\/b>/s);
  assert.match(html, ctaLink("View presale", "\\/presale\\/0x(ab)+"));
  // The words come before the well.
  assert.ok(html.indexOf('class="body"') < html.indexOf('class="wellSlot"'));
});

test("§3.8 a presale's own news: the presale's mark with the Blast badge, its name, 14m, headline, line and facepile", () => {
  const html = card(feedItem({
    kind: "milestone_participants", actor: null, amounts: null, why: null, milestone_value: "1000",
    occurred_at_ms: FIXTURE_NOW - 14 * 60_000, digest: null,
    backers: [
      { callsign: "luca", display_name: "Luca Romano", avatar_url: null, verified: true, path: "/@luca", usd: "25000.00" },
      { callsign: "ana", display_name: "Ana Souza", avatar_url: null, verified: true, path: "/@ana", usd: "1200.00" },
    ],
  }));
  assert.match(html, /<a aria-label="Meridian" class="lead" href="\/presale\/0x(ab)+"><span aria-hidden="true" class="mk[^"]* mk-0x(ab)+">.*<span class="badge" title="Posted by Blast"><svg/s);
  assert.match(html, /<span class="name"><a href="\/presale\/0x(ab)+">Meridian<\/a><\/span>.*<span class="time"><time dateTime="[^"]+" title="[^"]+">14m<\/time><\/span>/s);
  assert.match(html, /<span class="action num" data-k="">1,000 people are in<\/span>.*<p class="sub">Meridian passed 1,000 backers with 6 hours left\.<\/p>/s);
  assert.match(html, /<a aria-label="Luca, \$25,000 in" class="face" href="\/@luca">.*<span aria-hidden="true" class="tip" role="tooltip"><b>Luca<\/b><span>@luca · \$25,000 in<\/span><\/span><\/a>/s);
  assert.match(html, /<span class="pileTxt"><span class="num">1,012<\/span> others are in<\/span>/);
  assert.doesNotMatch(html, />Follow</);
  assert.match(html, ctaLink("Blast", "\\/presale\\/0x(ab)+"));
});

// Fails if a backer's cents round to `$0`, or a `0.00` (nothing, or under half a cent) is shown as a figure.
test("a facepile backer under a dollar reads in cents, and one served as 0.00 shows no figure", () => {
  const html = card(feedItem({
    kind: "milestone_participants", actor: null, amounts: null, why: null, milestone_value: "1000",
    backers: [
      { callsign: "luca", display_name: "Luca Romano", avatar_url: null, verified: true, path: "/@luca", usd: "0.06" },
      { callsign: "ana", display_name: "Ana Souza", avatar_url: null, verified: true, path: "/@ana", usd: "0.00" },
    ],
  }));
  assert.match(html, /<a aria-label="Luca, \$0\.06 in"/);
  assert.match(html, /<a aria-label="Ana, in"/);
  // A through total the read rounded to nothing draws no figure, not `$0`.
  assert.match(card(feedItem({ through: { people: 2, volume_usd: "0.40" } })), /class="thruAmt[^"]*"[^>]*>.*\$0\.40/s);
  assert.doesNotMatch(card(feedItem({ through: { people: 2, volume_usd: "0.00" } })), /thruAmt/);
});

test("§3.2 rocket: a visitor's links to sign-in; a signed-in viewer's is a toggle labelled with its count", () => {
  const visitor = card(feedItem());
  assert.match(visitor, /<a class="rocket" data-gated="sign-in" aria-label="Rocket, 41\. Sign in to react" href="\/sign-in\?next=%2F">|<a[^>]*aria-label="Rocket, 41\. Sign in to react"[^>]*href="\/sign-in\?next=%2F"/);
  const member = card(feedItem(), "kai");
  assert.match(member, /<button aria-label="Rocket, 41" aria-pressed="false" class="rocket" type="button"><svg[^>]*>.*<\/svg><span aria-hidden="true" class="roll"><span>41<\/span><\/span><\/button>/s);
  // No rockets: a centered icon-only target for both visitors and members.
  const empty = feedItem({ reactions: { rocket: 0 } });
  assert.match(card(empty, "kai"), /<button aria-label="Rocket" aria-pressed="false" class="rocket iconOnly" type="button">/);
  assert.match(card(empty), /<a[^>]*class="rocket iconOnly"[^>]*aria-label="Rocket\. Sign in to react"/);
  // The count with the viewer's own rocket: as read, then after a tap here.
  assert.equal(rocketCount(41, false, true), 42);
  assert.equal(rocketCount(41, true, true), 41);
  assert.equal(rocketCount(41, true, false), 40);
  assert.equal(rocketCount(0, true, false), 0);
  assert.equal(rocketLabel(1234), "Rocket, 1,234");
  assert.equal(rocketLabel(0), "Rocket");
});

test("unknown kinds render nothing; the permalink page shows the one card with a way home, or why it couldn’t load", () => {
  assert.equal(card(feedItem({ kind: "launch_buy" })), "");
  const page = at(<PostPage postId="fixture" loaded={{ post: { item: feedItem(), as_of: { checkpoint: 1, timestamp_ms: FIXTURE_NOW, lag_ms: 0 } }, nowMs: FIXTURE_NOW }} />);
  assert.match(page, /aria-label="Back to Home"[^>]*href="\/">/);
  // The title is the shared page header's.
  assert.match(page, /<header class="phead" data-page-head=""><div><h1>Post<\/h1>/);
  assert.equal(page.match(/<article /g)?.length, 1);
  // Your own post has nothing to copy: on its page it leads to its coin.
  const mine = at(<PostPage postId="fixture" loaded={{ post: { item: feedItem({ kind: "trade_buy" }), as_of: { checkpoint: 1, timestamp_ms: FIXTURE_NOW, lag_ms: 0 } }, nowMs: FIXTURE_NOW }} />, "mirachen");
  assert.match(mine, />View coin</);
  const failed = at(<PostPage postId="fixture" loaded={null} />);
  assert.match(failed, /<div class="empty card"[^>]* role="alert"><p class="title">This post couldn’t load<\/p>/);
});

test("T-021: the author's own item without words offers Add thesis (collapsed to the one button); nobody else sees it", () => {
  const item = feedItem({ why: null });
  const own = card(item, "mirachen");
  assert.match(own, /<button class="k-btn xs add" type="button">Add thesis<\/button>/);
  assert.doesNotMatch(own, /textarea/);
  assert.doesNotMatch(card(item, "kaimoreno"), /Add thesis/);
  assert.doesNotMatch(card(item), /Add thesis/);
  assert.doesNotMatch(card(feedItem(), "mirachen"), /Add thesis/);
});

test("§3.7 and T-022: each viewer sees the thesis's own actions as icons: a reader reports, the author deletes, a visitor signs in to report", () => {
  const expected = {
    kaimoreno: ["On-chain: open this transaction in the explorer", "Share: copy the link to this thesis", "Report thesis"],
    mirachen: ["On-chain: open this transaction in the explorer", "Share: copy the link to this thesis", "Delete this thesis"],
    visitor: ["On-chain: open this transaction in the explorer", "Share: copy the link to this thesis", "Report thesis. Sign in first"],
  } as const;
  for (const viewer of ["kaimoreno", "mirachen", undefined] as const) {
    assertActionIcons(card(feedItem(), viewer), expected[viewer ?? "visitor"], viewer ?? "a visitor");
  }
});

test("OA-24: who came through the thesis, then its on-chain proof, sit on its last line at every width, and nobody through it draws nothing", () => {
  const html = card(feedItem());
  assert.match(html, /<div class="tail"><span class="evidence"><span class="thru" title="Through this thesis">.*<\/svg><b class="num">6<\/b> blasted too<span class="thruAmt"> · <span class="num">\$3\.2K<\/span><\/span><\/span><a class="proof" aria-label="On-chain: open this transaction in the explorer"[^>]*>On-chain<svg.*?<\/a><\/span><div class="footer">/s);
  assert.doesNotMatch(card(feedItem({ through: { people: 0, volume_usd: "0.00" } })), /class="thru"|blasted too/);
});

test("R3-83-AC-1: trade theses say Bought in green and Sold in red, the well shows the price at the trade and the move since, Big buy, the why-now tag, Buy too / View coin", () => {
  const [luca, big, , , , , , , theo] = tradeStoryItems(FIXTURE_NOW);
  const queries = createTestQueryClient();
  seedTradeStoryPrices(queries);
  const moved = (item: FeedItem) => at(withQueryClient(queries, <PostCard item={item} nowMs={FIXTURE_NOW} />));
  const buy = moved(luca!);
  assert.match(buy, /<span class="action num" data-k="up">Bought \$8,400<\/span>/);
  assert.match(buy, /<small>At<\/small><b class="num">\$0\.0019<\/b><\/span><span class="stat"><small>Since<\/small><b class="num up">\+10\.5%<\/b>/);
  assert.match(buy, /<span class="tag">Up 18\.4% today<\/span>/);
  assert.match(buy, ctaButton("Buy too"));
  assert.doesNotMatch(text(buy), /blasted too|bought too/);
  const bigBuy = moved(big!);
  assert.match(bigBuy, /<span class="tag up">Big buy<\/span>/);
  assert.match(bigBuy, /<b class="num up">\+3\.3%<\/b>/);
  assert.match(bigBuy, /<span class="tag">Top gainer today · \+32\.6%<\/span>/);
  const sell = moved(theo!);
  assert.match(sell, /<span class="action num" data-k="down">Sold \$1,100<\/span>/);
  assert.match(sell, /<small>At<\/small><b class="num">\$0\.0013<\/b>/);
  // View coin opens the coin's sale (R3-81's market sheet is not built): the sale dialog when mounted, else its page.
  assert.match(sell, ctaLink("View coin", "\\/presale\\/0x0+de5191a3"));
  const withDialog = at(<FeedOverlaysProvider value={{ openSale: () => undefined }}><PostCard item={theo!} nowMs={FIXTURE_NOW} /></FeedOverlaysProvider>);
  assert.match(withDialog, ctaButton("View coin"));
  // Without the moves (before they are read, or when they fail): no why-now tag, the rest unchanged.
  assert.doesNotMatch(card(luca!), /today<\/span>/);
  // Someone who bought through a trade thesis: "bought too".
  assert.match(card({ ...luca!, through: { people: 5, volume_usd: "2900.00" } }), /<b class="num">5<\/b> bought too<span class="thruAmt">/);
  // Your own trade: no call to action.
  assert.doesNotMatch(card(luca!, "lucaromano"), /Buy too/);
});

test("manually promoted Home theses disclose why they appear at the top", () => {
  assert.match(card(feedItem({ pinned: true })), /<span class="tag">Pinned by Blast<\/span>/);
  assert.doesNotMatch(card(feedItem()), /Pinned by Blast/);
});
