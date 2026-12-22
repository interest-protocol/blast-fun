import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import postcss from "postcss";

import { defaultTheme } from "./default-theme.ts";

const WEB = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, WEB), "utf8");

/**
 * A page root without a palette falls back to the shared tokens alone: another black, another
 * green, no accent. The 404, the error page, Telegram and every frame of `/dev/ui` shipped that
 * way, so a component could be approved in colours no trader ever sees.
 */
test("every page root names its theme and its palette together", () => {
  const roots = globSync("src/**/*.tsx", { cwd: WEB }).filter((path) => !/\.test\.tsx$/.test(path))
    .flatMap((path) => [...read(path).matchAll(/<\w+[^<>]*?\bdata-blast-ui=""(?:[^<>]|=>)*>/g)].map(([tag]) => ({ path, tag })));
  assert.ok(roots.length >= 3, "the app root, the last-resort error page and the catalog frame");
  for (const { path, tag } of roots) {
    const named = /data-applied-palette=/.test(tag) && /data-theme=/.test(tag);
    assert.ok(named || tag.includes("{...defaultTheme}"), `${path}: ${tag}`);
  }
  assert.deepEqual(Object.keys(defaultTheme), ["data-theme", "data-applied-palette"]);
});

test("the primary action has one flat fill, stated once", () => {
  const fills: string[] = [];
  for (const path of ["src/components/blast-ui/blast-ui.css", "src/components/blast-ui/kit/kit.css"]) {
    postcss.parse(read(path)).walkDecls((declaration) => {
      const selector = (declaration.parent as postcss.Rule).selector ?? "";
      if (declaration.prop === "--action-fill") fills.push(`${selector}: ${declaration.value}`);
      if (/\.k-btn\.pri$|\.btn-primary$|\.k-sw::before$|\.tab-ln-c$/.test(selector) && declaration.prop === "background") {
        assert.match(declaration.value, /^var\(--action-fill[,)]/, `${path} ${selector}`);
        assert.doesNotMatch(declaration.value, /gradient/, `${path} ${selector}`);
      }
    });
  }
  assert.deepEqual(fills, ["[data-blast-ui][data-applied-palette]: var(--home-accent)"]);
});
