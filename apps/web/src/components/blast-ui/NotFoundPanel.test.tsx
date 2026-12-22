import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { NotFoundPanel } from "./NotFoundPanel.tsx";

/**
 * Six routes could miss, and they used to show three different pages: the launchpad's "Page not
 * found", the shell's "Nothing here" and a bare "Presale not found". They all draw this one now
 * (Jose, 2026-12-10), so the checks live with the panel rather than with each caller.
 */
test("the 404 names itself once, says what happened, and offers the two ways on", () => {
  const html = renderToStaticMarkup(<NotFoundPanel />);
  assert.match(html, /<h1[^>]*>Off the board<span class="vh"> — page not found<\/span><\/h1>/, "the heading says it, seen and heard");
  assert.match(html, /This page doesn’t exist\. The market is still running\./);
  // The code is typography, not a second heading: a reader hears the title and the sentence.
  assert.match(html, /<p aria-hidden="true" class="code">404<\/p>/);
  assert.equal([...html.matchAll(/<h1/g)].length, 1, "one heading");
  // It is `EmptyState`'s page variant, not a box with the styling fought off from outside.
  assert.match(html, /class="empty page"/);
  const links = [...html.matchAll(/href="([^"]*)"[^>]*>([^<]*)</g)].map(([, href, text]) => [href, text]);
  assert.deepEqual(links, [["/", "Back to Home"], ["/launch", "Launch a coin"]], "Home first, then a coin to launch");
});

// Where the social layout is off there is no `/launch`, so offering it would land the reader on a
// second 404. The routes that can be in that position read the flag and say so.
test("the 404 offers a coin to launch only where that page exists", () => {
  const off = [...renderToStaticMarkup(<NotFoundPanel launch={false} />).matchAll(/href="([^"]*)"/g)].map(([, href]) => href);
  assert.deepEqual(off, ["/"], "only the way home");
});

/**
 * The floors this page has to hold on its own: 16px body text, 44px targets, and no decorative
 * loop for a reader who asked for less motion. `Controls.module.css` sets a control's height and
 * padding `!important`, so a plain `min-block-size` here would read as finished work and measure
 * 40px in a browser; the custom properties those rules read are the way in.
 */
test("the 404 holds the readability, target and reduced-motion floors", () => {
  const empty = readFileSync(new URL("./EmptyState.module.css", import.meta.url), "utf8");
  assert.match(empty, /\.page \.body \{[^}]*font-size: 1rem;/, "the sentence is 16px");
  const css = readFileSync(new URL("./NotFoundPanel.module.css", import.meta.url), "utf8");
  const controls = readFileSync(new URL("./Controls.module.css", import.meta.url), "utf8");
  assert.match(controls, /min-height:var\(--control-height\) !important/, "control height is still set this way");
  assert.match(empty, /\.page \.action :is\(a, button\) \{[^}]*--control-height: 2\.75rem;/, "so 44px targets come from the property it reads");
  const glow = /\.mark::before \{[^}]*animation: notFoundBreathe[^}]*infinite;/;
  assert.match(css, glow, "the glow breathes");
  const reduced = css.slice(css.indexOf("prefers-reduced-motion"));
  assert.match(reduced, /\.mark::before \{ animation: none;/, "and stops under reduced motion");
  assert.equal([...css.matchAll(/infinite/g)].length, 1, "the glow is the page's only loop");
});
