// Warns where a page builds its own button, field or window, or takes one from beside the kit (Jose, 2026-12-25), with a
// count for each page, so the list can be seen to shrink. It never fails: `lint-ui-kit.mjs` stops new ones.
// `node scripts/ui-kit-report.mjs --all` names every place.
import { fileURLToPath } from 'node:url';
import { kitGaps, themeFiles, themeProperties } from './ui-kit-rules.mjs';
import { filesByPage, webSources } from './unreachable-ui.mjs';

const WEB = 'apps/web/';
const CHECKED = /^src\/.*\.(?:css|tsx?)$/;
/** The parts that stand beside `kit/` and wrap a library themselves: they are what a page should use. */
const PARTS = new Set(['BlastMenu.tsx', 'Collapse.tsx', 'Disclosure.tsx'].map(name => 'src/components/blast-ui/' + name).concat('src/components/ui-libraries/LibraryProviders.tsx'));
const NOT_A_PAGE = /\.(?:test|spec|testing|dev|generated|gen)\.|\.example[.-]|\/example-|^src\/app\/dev\//;

/** `gaps`: file → its places. `pages`: address → places only that page and a few others draw. `shared`: places most pages draw. */
export function kitReport(sources) {
  const tokens = themeProperties(themeFiles.map(file => sources.get(file.slice(WEB.length))));
  const gaps = new Map();
  for (const [file, code] of sources) {
    if (!CHECKED.test(file) || NOT_A_PAGE.test(file) || PARTS.has(file)) continue;
    const found = kitGaps(WEB + file, code, tokens);
    if (found.length) gaps.set(file, found);
  }
  const pages = filesByPage(sources);
  const drawnBy = file => [...pages.values()].filter(files => files.has(file)).length;
  const shared = new Set([...gaps.keys()].filter(file => { const count = drawnBy(file); return count === 0 || count > pages.size / 2; }));
  const sum = files => files.reduce((total, file) => total + gaps.get(file).length, 0);
  return {
    gaps,
    total: sum([...gaps.keys()]),
    shared: sum([...shared]),
    pages: new Map([...pages].map(([address, files]) => [address, sum([...gaps.keys()].filter(file => files.has(file) && !shared.has(file)))])),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { gaps, total, shared, pages } = kitReport(webSources());
  if (process.argv.includes('--all')) {
    for (const [file, found] of gaps) for (const { line, message, value } of found) console.warn(`${WEB}${file}:${line}  warning  ${message}  ${value.replace(/\s+/g, ' ')}`);
  }
  for (const [address, count] of [...pages].filter(([, count]) => count).sort((a, b) => b[1] - a[1])) console.warn(`${String(count).padStart(4)}  ${address}`);
  if (shared) console.warn(`${String(shared).padStart(4)}  the frame around every page`);
  console.warn(`warning: ${total} places in ${gaps.size} files do not use the UI kit. Name them with: node scripts/ui-kit-report.mjs --all`);
}
