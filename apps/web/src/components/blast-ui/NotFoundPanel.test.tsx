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
  assert.match(html, /<h1[^>]*>Off the board<\/h1>/, "the title is the page's heading");
  assert.match(html, /This page doesn’t exist\. The market is still running\./);
  // The code is typography, not a second heading: a reader hears the title and the sentence.
  assert.match(html, /<p aria-hidden="true" class="[^"]*\bnum\b[^"]*">404<\/p>/);
  assert.equal([...html.matchAll(/<h1/g)].length, 1, "one heading");
  const links = [...html.matchAll(/href="([^"]*)"[^>]*>([^<]*)</g)].map(([, href, text]) => [href, text]);
  assert.deepEqual(links, [["/", "Back to Home"], ["/launch", "Launch a coin"]], "Home first, then a coin to launch");
});

/**
 * The floors this page has to hold on its own: 16px body text, 44px targets, and no decorative
 * loop for a reader who asked for less motion. The glow is the page's only motion.
 */
test("the 404 holds the readability, target and reduced-motion floors", () => {
  const css = readFileSync(new URL("./NotFoundPanel.module.css", import.meta.url), "utf8");
  assert.match(css, /\.panel > p:not\(\.code\) \{[^}]*font-size: 1rem;/, "the sentence is 16px");
  assert.match(css, /\.acts a \{[^}]*min-block-size: 2\.75rem;/, "both actions are 44px tall");
  const glow = /\.mark::before \{[^}]*animation: notFoundBreathe[^}]*infinite;/;
  assert.match(css, glow, "the glow breathes");
  const reduced = css.slice(css.indexOf("prefers-reduced-motion"));
  assert.match(reduced, /\.mark::before \{ animation: none;/, "and stops under reduced motion");
  assert.equal([...css.matchAll(/infinite/g)].length, 1, "the glow is the page's only loop");
});
