import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { rules } from "../../../../test/fixtures/css-cascade.ts";

const read = (file: string) => rules(readFileSync(new URL(file, import.meta.url), "utf8"));

// The boards style a menu for desktop only, so on a phone the map's Share menu opened as a 40px strip.
test("a menu is placed, given a width and stacked in rows on desktop and on a phone", () => {
  const sheets = [...read("./kit.css"), ...read("./KitPopover.module.css")];
  for (const phone of [false, true]) {
    const body = sheets.filter(({ media, selector }) => /(^|\s)(\.k-pop|\.menu\.menu)$/.test(selector)
      && (media === "" || media.includes("not all") !== phone)).map(rule => rule.body).join(";");
    for (const rule of [/position:\s*absolute/, /(width|inline-size):/, /flex-direction:\s*column/]) assert.match(body, rule, phone ? "phone" : "desktop");
  }
});
