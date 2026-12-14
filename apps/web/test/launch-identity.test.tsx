import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { launchRules } from "../e2e/stub/launch.ts";
import { LaunchCard } from "#web/components/social/launch/LaunchCard.tsx";
import { initialLaunchState, issuesOf, type LaunchState } from "#web/components/social/launch/launch-store.ts";

function card(state: LaunchState) {
  return renderToStaticMarkup(<LaunchCard form={{ state, issues: issuesOf(state), rules: launchRules }} onLogo={() => undefined} />);
}

// The build host has no browser. CI also measures the rendered tile in check-launch-stories.mjs.
test("Launch sizes its logo and grid column together, independently of toolbar controls", () => {
  const css = readFileSync(new URL("../src/components/social/launch/launch-card.module.css", import.meta.url), "utf8");
  const sizes = [...css.matchAll(/--logo-size:\s*([^;]+);/g)];
  assert.ok(sizes.length > 0);
  for (const [, size] of sizes) {
    assert.match(size, /^[\d.]+rem$/);
    assert.ok(parseFloat(size) >= 5.5, "The tile must fit both lines and the upload icon");
  }
  assert.match(css, /grid-template-columns:\s*var\(--logo-size\)/);
  const tile = css.match(/\.logo\[data-f="logo"\][^{]*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(tile, /width:\s*var\(--logo-size\)/);
  assert.match(tile, /height:\s*var\(--logo-size\)/);
});

test("leaving identity fields stays quiet until validation, then each correction clears its own error", () => {
  const base = initialLaunchState({ rules: launchRules, publish: { available: true, reasons: [] } });
  const state = {
    ...base, phase: "ready" as const, touched: new Set(["name", "symbol", "logo"]),
    draft: { ...base.draft, virtual_quote: 268, graduation_target: 759 },
  };
  const blank = card(state);
  assert.doesNotMatch(blank, /aria-invalid="true"/);
  const picker = blank.match(/<button[^>]*data-f="logo"[^>]*>/)?.[0];
  assert.ok(picker);
  assert.doesNotMatch(picker, /data-ui-icon/, "an icon button would constrain the upload tile to toolbar size");
  const reviewed = { ...state, reviewed: true };
  assert.equal(card(reviewed).match(/aria-invalid="true"/g)?.length, 3);
  assert.equal(card({ ...reviewed, draft: { ...state.draft, name: "Pip" } }).match(/aria-invalid="true"/g)?.length, 2);
  assert.match(card({ ...state, logoFailed: true }), /Upload the logo again/);
});
