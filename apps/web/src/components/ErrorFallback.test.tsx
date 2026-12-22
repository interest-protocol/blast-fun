import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ErrorFallback } from "./ErrorFallback.tsx";

test("the page boundary shows recovery, a safe code and a support reference without exception text", () => {
  const error = Object.assign(new Error("secret database connection and wallet payload"), { digest: "render-123" });
  const html = renderToStaticMarkup(<ErrorFallback error={error} retry={() => undefined} />);
  assert.match(html, /Code: page_unavailable/);
  assert.match(html, /Reference: render-123/);
  assert.match(html, /role="alert"/);
  assert.match(html, /class="empty page"/, "the same page-level message as the 404");
  assert.match(html, /Try again<\/button>/);
  assert.match(html, /<a(?=[^>]*\bhref="\/")(?=[^>]*\bclass="k-btn")[^>]*>Back to Home<\/a>/, "the return link is a visible shared ButtonLink");
  assert.doesNotMatch(html, /secret|database|wallet payload/);
});

test("the boundary that replaces the root layout loads the shared styles itself", () => {
  const source = readFileSync(new URL("../app/global-error.tsx", import.meta.url), "utf8");
  for (const sheet of ["globals.css", "blast-ui/blast-ui.css", "blast-ui/kit/kit.css"]) assert.ok(source.includes(sheet), sheet);
});
