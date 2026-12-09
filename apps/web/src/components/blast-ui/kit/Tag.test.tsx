import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { CoinVerifiedMark } from "../Icons.tsx";
import { BOLT_PATH, VERIFIED_CHECK_PATH } from "./icons-coin.tsx";
import { BlastTag, HotTag, VerifiedMark } from "./Tag.tsx";

/**
 * A hot coin says so once.
 *
 * Each HOT pill sits inside a link whose hidden label already ends in "hot", so a pill that is not
 * hidden is read on top of it: the phone row announced "HOT" from the pill and "hot" again from the
 * label, one after the other, on every hot coin in the list.
 */
test("every form of the HOT pill is hidden from assistive tech, so the row's own label says it once", async () => {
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
  assert.doesNotMatch(tag, new RegExp(BOLT_PATH.slice(0, 12)));
  assert.match(tag, /viewBox="408\.5 396\.5 436\.5 289\.5"/);
});

test("a mark with a tip takes keyboard focus; one without stays out of the tab order", () => {
  assert.match(renderToStaticMarkup(<BlastTag tip />), /tabindex="0"/);
  assert.doesNotMatch(renderToStaticMarkup(<BlastTag />), /tabindex/);
  const verified = renderToStaticMarkup(<VerifiedMark tip />);
  assert.match(verified, /aria-label="Team verified by Blast"/);
  assert.match(verified, /tabindex="0"/);
  assert.doesNotMatch(renderToStaticMarkup(<VerifiedMark />), /tabindex/);
});

test("an unlabelled verified mark stays silent even when asked for a tip", () => {
  const silent = renderToStaticMarkup(<VerifiedMark labelled={false} tip />);
  assert.match(silent, /aria-hidden="true"/);
  assert.doesNotMatch(silent, /tabindex|aria-label/);
});


/*
 * One check means verified everywhere: the kit mark's mask (generated from the Home V2 boards) and
 * the older screens' Known deployer mark draw the same path, and neither draws the helmet.
 */
test("the verified mask and the Known deployer mark draw the same check", () => {
  const css = readFileSync(new URL("./kit.css", import.meta.url), "utf8");
  const masks = css.match(/\.k-vb\{width:18px;height:12px;[^}]*\}/g) ?? [];
  assert.ok(masks.length > 0);
  for (const mask of masks) assert.ok(mask.includes(`d='${VERIFIED_CHECK_PATH}'`), "the kit mask is the shared check");
  const deployer = renderToStaticMarkup(<CoinVerifiedMark />);
  assert.match(deployer, /aria-label="Known deployer"/);
  assert.ok(deployer.includes(`d="${VERIFIED_CHECK_PATH}"`));
});
