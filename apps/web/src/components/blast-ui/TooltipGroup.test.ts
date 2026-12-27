import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const COMPONENTS = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

test("the shell mounts the one tooltip group, at 180ms with no close delay", () => {
  assert.match(read("./TooltipGroup.tsx"), /delay = TOOLTIP_DELAY_MS,[^]*<Tooltip\.Provider delay=\{delay\} closeDelay=\{0\}>/);
  assert.match(read("./TooltipGroup.tsx"), /TOOLTIP_DELAY_MS = 180;/);
  assert.match(read("./AppShell.tsx"), /<TooltipGroup>\s*<ShellFrame \{\.\.\.props\} \/>\s*<\/TooltipGroup>/);
});

test("no live component opens its own tooltip provider", () => {
  const dead = /social\/blast-mode\/(lanes|ticker|dock|panel|timeline|rail|live|composer)\//;
  const providers = sources(COMPONENTS)
    .filter((path) => !dead.test(path) && !path.endsWith("TooltipGroup.tsx") && !path.includes("/ui-libraries/"))
    .filter((path) => /<Tooltip\.Provider\b/.test(readFileSync(path, "utf8")));
  assert.deepEqual(providers, []);
});

test("the inspector and service status triggers answer a mouse press", () => {
  const css = read("./kit/CopyValue.module.css");
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\) \{[^@]*\.trigger:active \{\s*transform: scale\(\.97\);/);
  assert.match(read("./ServiceStatus.module.css"), /@media \(hover: hover\) and \(pointer: fine\) \{[^@]*\.trigger:active \{ transform: scale\(\.97\);/);
});
