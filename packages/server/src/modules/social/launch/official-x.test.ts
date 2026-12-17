import assert from "node:assert/strict";
import test from "node:test";

import { withOfficialX } from "@blast/server/modules/social/launch/details.ts";
import { officialXOf } from "@blast/server/modules/social/operator/coin-trust.ts";

const details = {
  tagline: "A coin",
  iconUrl: "https://example.test/icon.png",
  cover: null,
  links: [{ label: "Website", url: "https://example.test" }, { label: "X", url: "https://x.com/old" }],
} as const;

test("the official X replaces the launch's X link and keeps the other links", () => {
  assert.deepEqual(withOfficialX(details, "69xsui"), {
    ...details,
    links: [{ label: "Website", url: "https://example.test" }, { label: "X", url: "https://x.com/69xsui" }],
  });
});

test("a coin with no launch details gets an About with only its X link", () => {
  assert.deepEqual(withOfficialX(null, "69xsui"), { tagline: "", cover: null, links: [{ label: "X", url: "https://x.com/69xsui" }] });
});

test("no official X leaves the details as they are", () => {
  assert.equal(withOfficialX(details, null), details);
  assert.equal(withOfficialX(null, null), null);
});

test("an X handle is read from a handle, an @handle or a link; blank clears; anything else is refused", () => {
  for (const raw of ["69xsui", "@69xsui", "https://x.com/69xsui", "https://twitter.com/69xsui?s=20"]) assert.equal(officialXOf(raw), "69xsui", raw);
  for (const raw of ["", "  ", null]) assert.equal(officialXOf(raw), null, String(raw));
  for (const raw of ["not a handle!", "sixteen_chars_xxx", "https://example.test/69xsui"]) assert.equal(officialXOf(raw), undefined, raw);
});
