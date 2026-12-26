import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { CoinVerifiedMark } from "../CoinVerifiedMark.tsx";
import { BoltIcon, VerifiedBadge } from "../Icons.tsx";
import { VERIFIED_CHECK_PATH } from "./icons-coin.tsx";
import { HOT_GATE, HOT_WINDOW_MS } from "@blast/server/modules/social/home/heat.ts";

import { BlastTag, HOT_TAG_HINT, HotTag, VerifiedMark } from "./Tag.tsx";

/**
 * A hot coin says so once.
 *
 * Each HOT pill sits inside a link whose hidden label already ends in "hot", so a pill that is not
 * hidden is read on top of it: the phone row announced "HOT" from the pill and "hot" again from the
 * label, one after the other, on every hot coin in the list.
 */
test("every form of the HOT pill without a tip is hidden from assistive tech, so the row's own label says it once", async () => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");

  for (const form of ["phone", "desktop", "card", "image"] as const) {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(<HotTag form={form} />));
    const pill = host.firstElementChild!;
    assert.equal(pill.getAttribute("aria-hidden"), "true", `the ${form} pill is read on top of the link's own name`);
    assert.match(pill.textContent ?? "", /HOT/, `the ${form} pill still shows the word`);
    await act(async () => root.unmount());
    host.remove();
  }
});

/*
 * The Blast coin mark used to be a pink bolt, which read as the ⚡ quick buy beside it (Jose,
 * 2026-12-09). It is the helmet now, and on desktop both name-row marks say what they mean on
 * hover and keyboard focus; the phone draws them without a tip.
 */
test("the Blast coin mark is the helmet, never the buy bolt", () => {
  const tag = renderToStaticMarkup(<BlastTag />);
  assert.match(tag, /aria-label="Launched on Blast"/);
  assert.doesNotMatch(tag, new RegExp(renderToStaticMarkup(<BoltIcon />).match(/ d="([^"]{12})/)![1]!));
  assert.match(tag, /viewBox="408\.5 396\.5 436\.5 289\.5"/);
});

/*
 * A desktop mark rises above its row's stretched link to show its tip; in a row it is a link to the
 * row's coin (MissingFigures.test.tsx covers Trending). Without a row it is plain and inert.
 */
test("a mark with a tip but no row is plain: no link, no tab stop", () => {
  for (const mark of [renderToStaticMarkup(<BlastTag tip />), renderToStaticMarkup(<VerifiedMark size="s" tip />), renderToStaticMarkup(<BlastTag />), renderToStaticMarkup(<VerifiedMark />)]) {
    assert.doesNotMatch(mark, /<a |href=|tabindex/);
    assert.match(mark, /role="img"/);
  }
});

test("an unlabelled verified mark stays silent even when asked for a tip", () => {
  const silent = renderToStaticMarkup(<VerifiedMark labelled={false} tip />);
  assert.match(silent, /aria-hidden="true"/);
  assert.doesNotMatch(silent, /tabindex|aria-label/);
});


/*
 * One check means verified everywhere: the kit mark's mask (generated from the Home V2 boards), the
 * older screens' mark and an account's own badge all draw the same path, and none of
 * them draws the helmet. All three drawers are pinned, because the account badge spent weeks as a
 * hand-typed rosette that drifted to 18.8 x 20.4 in a 24 box while the other two were circles.
 */
test("the verified mask, the coin page's verified mark and an account's badge draw the same check", () => {
  const css = readFileSync(new URL("./kit.css", import.meta.url), "utf8");
  const masks = css.match(/\.k-vb\{background:#FF4C98;[^}]*\}/g) ?? [];
  assert.ok(masks.length > 0);
  for (const mask of masks) {
    assert.ok(mask.includes(`d='${VERIFIED_CHECK_PATH}'`), "the kit mask is the shared check");
    // The mask's circle is fitted `center/contain`, so a box wider than it is tall draws the same
    // circle with dead width beside it, and the plate behind the mark rounds the box. That is how the
    // mark's plate came to read as a capsule. The size belongs in the base rule alone, set once.
    assert.doesNotMatch(mask, /width:|height:/, "the mask rule never sizes the mark");
  }
  const deployer = renderToStaticMarkup(<CoinVerifiedMark />);
  assert.match(deployer, /aria-label="Verified"/);
  assert.ok(deployer.includes(`d="${VERIFIED_CHECK_PATH}"`));
  // An account's badge draws the same circle, in the padded box that keeps the old rosette's
  // footprint and centre, so the seven rules that size this mark need no change.
  const account = renderToStaticMarkup(<VerifiedBadge className={uiSlots.verified} />);
  assert.ok(account.includes(`d="${VERIFIED_CHECK_PATH}"`), "an account's badge is the shared check");
  assert.match(account, /viewBox="-3 -3 30 30"/);
});

/* The coin page's mark says its words in the same styled tip as Home's marks, never the browser's title. */
test("the coin page's verified mark carries the styled tip and no browser title", () => {
  const deployer = renderToStaticMarkup(<CoinVerifiedMark />);
  assert.match(deployer, /data-base-ui-tooltip-trigger/);
  assert.doesNotMatch(deployer, /<title>|tabindex/);
  assert.doesNotMatch(renderToStaticMarkup(<CoinVerifiedMark tip={false} />), /data-base-ui-tooltip-trigger/);
  assert.doesNotMatch(renderToStaticMarkup(<CoinVerifiedMark decorative />), /data-base-ui-tooltip-trigger|aria-label/);
});

/*
 * `HoverTip` renders the mark as its trigger and hands it the hover handlers, the ref and the
 * trigger attribute; a face that drops them shows no tip at all (CodeRabbit on #497). The test DOM
 * cannot drive a Base UI hover, so the attribute on the face itself stands for the whole hand-off.
 */
test("a desktop mark takes the tip trigger's props, in a row and alone", () => {
  const marks = [
    renderToStaticMarkup(<BlastTag href="/coin/a" tip />),
    renderToStaticMarkup(<BlastTag tip />),
    renderToStaticMarkup(<VerifiedMark href="/coin/a" tip />),
    renderToStaticMarkup(<VerifiedMark size="s" tip />),
  ];
  for (const html of marks) assert.match(html, /^<(a|span) [^>]*data-base-ui-tooltip-trigger/, html);
});

/*
 * On desktop the flame explains itself on hover (Jose, 2026-12-17): the pill becomes the tip's
 * trigger and, like the verified mark, a link to the row's coin. The phone forms stay hidden pills.
 * The hint states the server's rule, so its figures must move when `HOT_GATE` does.
 */
test("the desktop HOT pill carries the styled tip, and its rule matches the server's gate", () => {
  for (const form of ["desktop", "card"] as const) {
    const html = renderToStaticMarkup(<HotTag form={form} href="/coin/a" tip />);
    assert.match(html, /^<a [^>]*data-base-ui-tooltip-trigger/, html);
    assert.match(html, /href="\/coin\/a"/);
    assert.match(html, />HOT</);
    assert.doesNotMatch(html, /aria-hidden="true"[^>]*href/);
  }
  for (const form of ["phone", "image"] as const) {
    assert.match(renderToStaticMarkup(<HotTag form={form} href="/coin/a" tip />), /^<span aria-hidden="true"/);
  }
  assert.ok(HOT_TAG_HINT.includes(`${HOT_GATE.buyers}+ wallets`));
  assert.ok(HOT_TAG_HINT.includes(`$${HOT_GATE.volumeUsd}+`));
  assert.ok(HOT_TAG_HINT.includes(`last ${HOT_WINDOW_MS / 60_000} minutes`));
  assert.equal(HOT_GATE.accel, 2, "the hint says twice its usual pace");
});
