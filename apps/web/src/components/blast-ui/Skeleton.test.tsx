import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { PendingStatus, SkeletonBox, SkeletonLine, SkeletonRegion, SkeletonRows, SkeletonText } from "./Skeleton";

test("a skeleton region is a busy status named for its operation; its shapes are hidden from assistive technology", () => {
  const html = renderToStaticMarkup(<SkeletonRegion className={uiSlots.list} label="Loading coins"><SkeletonBox className={uiSlots.tile} round /><SkeletonText>Coin name</SkeletonText></SkeletonRegion>);
  assert.match(html, /^<div aria-busy="true" aria-label="Loading coins" class="list" role="status">/);
  assert.match(html, /<span aria-hidden="true" class="box round tile"><\/span>/);
  assert.match(html, /<span aria-hidden="true" class="text">Coin name<\/span>/);
  assert.match(html, /<span class="sr-only">Loading coins<\/span><\/div>$/);
  assert.match(renderToStaticMarkup(<SkeletonRegion inline label="Reading"><SkeletonText>0.00 SUI</SkeletonText></SkeletonRegion>), /^<span aria-busy="true"/);
});

test("skeleton rows repeat one row in the list's own classes, under one name or none", () => {
  const named = renderToStaticMarkup(<SkeletonRows className={uiSlots.list} count={3} label="Loading presales" rowClassName="row"><SkeletonBox /></SkeletonRows>);
  assert.equal(named.match(/<div aria-hidden="true" class="row">/g)?.length, 3);
  assert.match(named, /role="status"/);
  const nested = renderToStaticMarkup(<SkeletonRows className={uiSlots.list} count={2} rowClassName="row"><SkeletonBox /></SkeletonRows>);
  assert.equal(nested.includes("role="), false, "inside a region that already names the read, the rows add no second status");
});

test("a pending line reads exactly its operation's name; a pending status draws nothing", () => {
  assert.equal(renderToStaticMarkup(<SkeletonLine label="Checking your sign-in…" />), '<span aria-busy="true" aria-label="Checking your sign-in…" class="text" role="status">Checking your sign-in…</span>');
  assert.equal(renderToStaticMarkup(<SkeletonLine label="Finding coins" status={false} />), '<span class="text">Finding coins</span>');
  assert.equal(renderToStaticMarkup(<PendingStatus label="Loading activity page 2" />), '<span aria-busy="true" aria-label="Loading activity page 2" class="sr-only" role="status">Loading activity page 2</span>');
});

test("a skeleton's fill waits the loading delay, so a fast answer never flashes one, while its shape holds the space at once", () => {
  const css = readFileSync(new URL("./Skeleton.module.css", import.meta.url), "utf8");
  assert.match(css, /\.text,\s*\.box\s*\{\s*animation: skeleton-wait 0s var\(--loading-delay, 300ms\) both;/);
  assert.match(css, /@keyframes skeleton-wait \{\s*from \{ background-color: transparent; \}\s*\}/, "only the fill waits: never visibility, which would hide a status line's name");
});

test("reduced motion keeps the skeleton's wait: no theme's catch-all rule cancels animations or their delay", () => {
  for (const sheet of ["./blast-ui.css", "../launchpad/primitives/LaunchpadTheme.module.css"]) {
    const css = readFileSync(new URL(sheet, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const catchAll = reducedMotionBlocks(css).flatMap((block) => [...block.matchAll(/([^{}]*\*[^{}]*)\{([^{}]*)\}/g)].map((rule) => rule[2]!));
    assert.ok(catchAll.length > 0, `${sheet}: its catch-all reduced-motion rule is read`);
    for (const declarations of catchAll) assert.doesNotMatch(declarations, /animation(?:-delay)?:\s*(?:none|0m?s)\b/, `${sheet}: a delay must survive reduced motion`);
  }
});

/** Each `@media (prefers-reduced-motion: reduce)` block's body. */
function reducedMotionBlocks(css: string) {
  return [...css.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{/g)].map((match) => {
    let depth = 1, end = match.index + match[0].length;
    for (; depth > 0; end++) depth += css[end] === "{" ? 1 : css[end] === "}" ? -1 : 0;
    return css.slice(match.index + match[0].length, end - 1);
  });
}
