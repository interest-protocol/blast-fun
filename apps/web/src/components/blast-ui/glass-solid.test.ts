import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { rules, split } from "../../../test/fixtures/css-cascade.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const body = (css: string, selector: string) => {
  const found = rules(css).filter((rule) => rule.selector === selector && rule.media === "");
  assert.equal(found.length, 1, selector);
  return found[0]!.body;
};

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../..");
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx") ? [join(dir, entry.name)] : [],
  );

/** The index after the string literal that opens at `at`. */
function skipString(src: string, at: number): number {
  const quote = src[at];
  let i = at + 1;
  while (i < src.length && src[i] !== quote) i += src[i] === "\\" ? 2 : 1;
  return i + 1;
}

/** The index after the `{ … }` expression that opens at `at`, strings and nested braces included. */
function skipBraces(src: string, at: number): number {
  let depth = 0;
  let i = at;
  while (i < src.length) {
    const c = src[i]!;
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(src, i);
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
    i++;
  }
  return i;
}

/** Where the JSX opening tag at `start` ends, and whether it closes itself. */
function tagEnd(src: string, start: number): [number, boolean] {
  let i = start + 1;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "{") i = skipBraces(src, i);
    else if (c === '"' || c === "'") i = skipString(src, i);
    else if (c === "/" && src[i + 1] === ">") return [i + 2, true];
    else if (c === ">") return [i + 1, false];
    else i++;
  }
  return [src.length, true];
}

/** Where the element whose opening tag ends at `end` closes, counting nested elements of the same tag. */
function closeOf(src: string, tag: string, end: number): number {
  const name = tag.replace(".", "\\.");
  const next = new RegExp(`<${name}\\b|</${name}>`, "g");
  next.lastIndex = end;
  let at = end;
  for (let depth = 1, found = next.exec(src); found && depth > 0; found = next.exec(src)) {
    depth += found[0].startsWith("</") ? -1 : tagEnd(src, found.index)[1] ? 0 : 1;
    at = next.lastIndex;
  }
  return at;
}

/** The source of every glass element: a glass component, or a tag whose own class names the kit's glass. */
function glassSubtrees(src: string, glass: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const match of src.matchAll(/<([A-Za-z][\w.]*)\b/g)) {
    const tag = match[1]!;
    const [end, closed] = tagEnd(src, match.index);
    if (glass.has(tag) || /k-glass/.test(src.slice(match.index, end))) out.push(src.slice(match.index, closed ? end : closeOf(src, tag, end)));
  }
  return out;
}

type Source = readonly [file: string, src: string];

/** Glass components, plus every exported component that renders its children inside glass (AccountMenu, WalletDialog …). */
function glassComponents(files: readonly Source[]): Set<string> {
  const glass = new Set(["BlastMenu", "BlastSubmenu", "PopoverSurface", "KitPopover", "KitDialog", "KitSheet", "Glass"]);
  const wraps = (own: string) => glassSubtrees(own, glass).some((tree) => /\{\s*children\s*\}|children\(/.test(tree));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [, src] of files) {
      for (const match of src.matchAll(/export (?:default )?function (\w+)\(/g)) {
        const rest = src.slice(match.index);
        const next = rest.search(/\nexport /);
        if (glass.has(match[1]!) || !wraps(next > 0 ? rest.slice(0, next) : rest)) continue;
        glass.add(match[1]!);
        grew = true;
      }
    }
  }
  return glass;
}

/** For each CSS module, the classes used anywhere inside a glass element. */
function glassClasses(): Map<string, Set<string>> {
  const files = walk(SRC).map((file) => [file, readFileSync(file, "utf8")] as const);
  const glass = glassComponents(files);
  const used = new Map<string, Set<string>>();
  for (const [file, src] of files) {
    const modules = new Map([...src.matchAll(/import (\w+) from "(\.{1,2}\/[^"]+\.module\.css)"/g)].map((match) => [match[1]!, relative(SRC, join(dirname(file), match[2]!))]));
    const references = modules.size ? glassSubtrees(src, glass).flatMap((tree) => [...tree.matchAll(/\b(\w+)\.(\w+)\b/g)]) : [];
    for (const [, name, cls] of references) {
      const css = modules.get(name!);
      if (css) (used.get(css) ?? used.set(css, new Set()).get(css)!).add(cls!);
    }
  }
  return used;
}

/**
 * A popover is glass (Jose, 2026-12-08), so nothing inside it may paint the page or the card: in
 * dark both are darker than the glass and draw a band (a sticky footer, a fade, a checked row).
 * A part that needs an opaque fill paints `--glass-solid`; a selected row takes an ink tint.
 */
test("nothing inside a glass surface paints the page or the card", () => {
  const used = glassClasses();
  // The scan reaches the glass parts it is meant to guard, so an empty result means clean, not blind.
  for (const [css, cls] of [
    ["components/social/blast-mode/workspace/panels/ChartTrades.module.css", "footer"],
    ["components/social/blast-mode/workspace/WorkspaceSignals.module.css", "footer"],
    ["components/social/bridge/bridge.module.css", "chainOption"],
    ["components/social/blast-mode/workspace/TrackedPanels.module.css", "disclosure"],
  ] as const) {
    assert.ok(used.get(css)?.has(cls), `${css} .${cls} is inside glass`);
  }
  const fill = /background(?:-color)?:[^;]*var\(--(?:c-)?(?:card|bg)[,)]/;
  const found: string[] = [];
  for (const [css, classes] of used) {
    for (const rule of rules(readFileSync(join(SRC, css), "utf8"))) {
      if (!fill.test(rule.body)) continue;
      for (const selector of split(rule.selector)) {
        const subject = selector.trim().split(/\s*[\s>+~]\s*/).pop()!;
        if ([...classes].some((cls) => new RegExp(`\\.${cls}(?![\\w-])`).test(subject))) found.push(`${css} ${selector.trim()}`);
      }
    }
  }
  assert.deepEqual(found, []);
  for (const [path, selector] of [
    ["../social/blast-mode/workspace/panels/ChartTrades.module.css", ".footer"],
    ["../social/blast-mode/workspace/panels/ChartTrades.module.css", ".footer::before"],
    ["../social/blast-mode/workspace/WorkspaceSignals.module.css", ".footer"],
  ] as const) {
    assert.match(body(read(path), selector), /background:[^;]*var\(--glass-solid\)/, `${path} ${selector}`);
  }
});

test("the glass companions are set for light and both dark roots, and glass reads its faint ink", () => {
  const css = read("./blast-ui.css");
  const light = rules(css).find((rule) => rule.selector === "[data-blast-ui]" && rule.media === "" && /--tint-rgb: 15, 14, 19;/.test(rule.body))?.body ?? "";
  assert.match(light, /--glass-solid: var\(--card\);/);
  assert.match(light, /--glass-faint: var\(--faint\);/);
  const dark = rules(css).filter((rule) => /data-theme="dark"\]$|:not\(\[data-theme="light"\]\)$/.test(rule.selector) && /--tint-rgb: 255/.test(rule.body));
  assert.equal(dark.length, 2, "the system dark root and the chosen dark root");
  for (const rule of dark) {
    assert.match(rule.body, /--glass-solid: #212126;/);
    assert.match(rule.body, /--glass-faint: #7c7c84;/);
  }
  assert.match(body(css, "[data-blast-ui] :is(.k-glass, .k-glass-thick)"), /--faint: var\(--glass-faint\);/);
});
