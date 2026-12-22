import assert from "node:assert/strict";
import test from "node:test";

import { missingNames } from "./guide-names.mjs";

const sources = [
  ["apps/web/src/components/blast-ui/kit/Seg.tsx", "export function Seg() {}"],
  ["apps/web/src/components/blast-ui/kit/Card.tsx", 'import styles from "./Fold.module.css"; const top = "var(--gone-gap)";'],
  ["apps/web/src/components/blast-ui/kit/Fold.module.css", ".local { gap: var(--gone-gap); }"],
  ["apps/web/src/components/blast-ui/kit/KitButton.tsx", "/* OldButton and --rd-gone went on 2026-12-22. */\nexport function KitButtonLink() { useFold(); } // OldButton"],
  ["apps/web/src/components/blast-ui/kit/kit.css", ":root { --rd-m: 8px; }\n/* .old-class */ .err-code { top: 0 }"],
  ["apps/web/src/components/blast-ui/Card.example.tsx", "<b>Successful</b>"],
  ["packages/core/src/app.ts", 'import { NO_VALUE } from "@blast/core/web/format.ts";'],
  ["scripts/ui-kit.test.mjs", "const sample = '--text-sm .ticker GoneButton Gone';"],
];
const missing = (guide) => missingNames(guide, sources);

test("a component, hook, file, class or token the code lost is reported", () => {
  assert.deepEqual(missing("Use `KitButtonLink`, `OldButton`, `useFold`, `useGone`, `kit/Seg.tsx`, `kit/Tabs.tsx`, `--rd-m` and `--r-xs`."), ["OldButton", "useGone", "kit/Tabs.tsx", "--r-xs"]);
  assert.deepEqual(missing("`Seg`, `Tabs`, `.err-code`, `.old-class`"), ["Tabs", ".old-class"]);
});

test("a longer name, another folder, a comment or a test does not stand in for the one that is gone", () => {
  assert.deepEqual(missing("`KitButton` `Button.tsx` `social/Seg.tsx` `--rd`"), ["KitButton", "Button.tsx", "social/Seg.tsx", "--rd"]);
  assert.deepEqual(missing("`@blast/core/web/old.ts` `--old-*` `*.sample.tsx`"), ["@blast/core/web/old.ts", "--old-", "*.sample.tsx"]);
  assert.deepEqual(missing("`--rd-gone` `--text-sm` `.ticker` `GoneButton` `Gone`"), ["--rd-gone", "--text-sm", ".ticker", "GoneButton", "Gone"]);
});

test("a file's name, a token's reader and a page's own class are not the part itself", () => {
  assert.deepEqual(missing("`Fold` `--gone-gap` `.local`"), ["Fold", "--gone-gap", ".local"]);
});

test("a package path, a file ending and every step of a token find what they mean", () => {
  assert.deepEqual(missing("`@blast/core/web/format.ts` `*.example.tsx` `.example.tsx` `--rd-*`"), []);
});

test("words, commands, values and fenced samples are not names", () => {
  assert.deepEqual(missing("Say `Successful`, run `npm run a -- --goneFlag` or `gh run view --log-failed`, keep `aria-current` at `#c11665`, never GoneName.\n```tsx\n<GoneButton />\n```\n"), []);
});
