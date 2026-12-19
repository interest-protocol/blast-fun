import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import { rules } from "./spacing-scale.ts";

// Flag common structural patterns for review. Control borders and compact
// label/value spacing are separate concerns. Rendered spacing belongs in e2e.
const GROUP = /\.[\w-]*(?:section|group|summary|options|advanced|body|settings|pair|fold|finish|form|panel|card)(?:\[.*?\])?$/i;
const NESTED = /\.[\w-]*(?:section|group|fold|card|panel|advanced|options)\b.*\s+\.[\w-]*(?:section|group|fold|body|card|panel)\b/i;
const EDGE = /(?:^|;)\s*(?:border-(?:top|bottom|block(?:-start|-end)?)\s*:\s*(?:[.1-9]|var\(|solid)|box-shadow:\s*inset 0 -?1px)/i;
const BOX = /(?:^|;)\s*(?:background(?:-color)?|box-shadow|border)\s*:\s*(?:var\(|[1-9#]|inset)/;
const TIGHT = /(?:^|;)\s*(?:gap|row-gap|--[\w-]+gap|margin-block)\s*:\s*(?:0(?:\s|;|$)|-|0?\.\d+rem|[1-9]px|1[0-5]px|var\(--blast-space-[123]\))/;

function concerns(css: string) {
  const findings: string[] = [];
  for (const { selector, media, body } of rules(css)) {
    if (EDGE.test(body) && (GROUP.test(selector) || /\+\s*\./.test(selector))) findings.push(`divider ${selector}`);
    if (NESTED.test(selector) && BOX.test(body)) findings.push(`box ${selector}`);
    if (GROUP.test(selector) && media.some(query => /max-height/.test(query)) && TIGHT.test(body)) {
      findings.push(`short-screen gap ${selector}`);
    }
  }
  return findings;
}

test("flag repeated rules, nested surfaces and compressed groups while preserving control affordances", () => {
  assert.deepEqual(concerns(`
    .section + .section { border-top: 1px solid var(--hair); }
    .card .panel { background: var(--raised); }
    .advanced .section[data-expanded] { background: var(--raised); }
    .options { @media (max-height: 700px) { row-gap: var(--blast-space-1); } }
    .field:focus-visible { box-shadow: inset 0 0 0 1px var(--ink); }
    .card .button { border: 1px solid var(--hair); }
    .label { gap: .25rem; }
  `), [
    "divider .section + .section",
    "box .card .panel",
    "box .advanced .section[data-expanded]",
    "short-screen gap .options",
  ]);
});

test("use space first across web stylesheets", () => {
  const src = new URL("../../", import.meta.url);
  const allowed = [
    // Retain the Launch overview boundary only for high contrast and forced colors.
    "blast-ui/blocks/launch/LaunchOverview.module.css divider .summary",
    // The two disclosures are peers. Neither opens or contains the other.
    "social/launch/launch-card.module.css divider .advanced + .advanced",
    // Recipient, pool split and protocol fees have different scopes.
    "social/launch/launch-card.module.css divider .group + .group",
    // The last boundary introduces the wallet requirement and action.
    "social/launch/launch-card.module.css divider .finish",
    "social/coin-home/CoinHome.module.css divider .activityRow + .activityRow",
    "social/create/create.module.css divider :global([data-blast-ui]) .cr-fold + .cr-fold",
    "social/referrals/MonthlyReferrals.module.css divider .panel",
    "social/rewards/Rewards.module.css divider .coin + .coin",
    "social/rewards/Rewards.module.css divider .fig + .fig",
    // A graduated presale's Terms and vesting tabs open each later subject (Rules, Buyer vesting) under one
    // hairline, the same boundary a curve coin's Launch history and About draw (bonding-coin `.launchHistory`).
    "presale-pages/presales.module.css divider :global([data-blast-ui]) .presale-panel:where(.sale-card) .card + .card",
    "social/rewards/Rewards.module.css box .section .panel",
    "social/blast-mode/workspace/panels/CoinPanel.module.css short-screen gap .panel",
  ].map(entry => `components/${entry}`);
  const unexpected: string[] = [];
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".css")) continue;
    for (const finding of concerns(readFileSync(new URL(file, src), "utf8"))) {
      const key = `${file} ${finding}`;
      const index = allowed.indexOf(key);
      if (index < 0) unexpected.push(key);
      else allowed.splice(index, 1);
    }
  }
  assert.deepEqual(unexpected, [], "Use spacing or document the specific boundary in design review");
  assert.deepEqual(allowed, [], "Remove retired composition exceptions");
});
