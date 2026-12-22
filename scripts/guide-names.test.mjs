import assert from "node:assert/strict";
import test from "node:test";

import { missingNames } from "./guide-names.mjs";

const code = "apps/web/src/components/blast-ui/kit/Seg.tsx\nexport function KitButton() {}\n--rd-m: 8px;\nuseFold";

test("a component, hook, file or token the code lost is reported", () => {
  const guide = "Use `KitButton`, `OldButton`, `useFold`, `useGone`, `kit/Seg.tsx`, `kit/Tabs.tsx`, `--rd-m` and `--r-xs`.";
  assert.deepEqual(missingNames(guide, code), ["OldButton", "useGone", "kit/Tabs.tsx", "--r-xs"]);
});

test("words, commands, values and fenced samples are not names", () => {
  assert.deepEqual(missingNames("Say `Successful`, run `npm run a -- --goneFlag`, keep `aria-current` at `#c11665`, never GoneName.\n```tsx\n<GoneButton />\n```\n", code), []);
});
