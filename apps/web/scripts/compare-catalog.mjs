// Photographs every /dev/ui frame on two running catalogs, before and after a change, and lists the frames that look
// different. No picture is stored in the repository, so none can go stale and none can be approved without a look.
//
//   BEFORE=http://127.0.0.1:4311 AFTER=http://127.0.0.1:4312 npm run catalog:compare -w @blast/web -- [id ...]
//
// Each frame is taken whole, in the dark and the light theme, at 390px, 1440px or both, as its example says. A frame
// that differs is taken again on the first server: if that differs too, the frame moves by itself, and only its
// pictures can say whether the change shows. Pictures of both kinds go to COMPARE_OUT (a new folder in the system's
// temporary directory).
// COMPARE_THEMES=dark takes one theme, and COMPARE_WORKERS sets how many frames are compared at once (default 2), each
// with a page on both servers.
// COMPARE_SAME=1, for a change that must not be seen, exits 1 when a frame differs or moves by itself.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import sharp from 'sharp';

import { catalogExamples } from './catalog-source.mjs';
import { countChanged } from './compare-pixels.mjs';

const { BEFORE, AFTER, CHROME_BIN, COMPARE_SAME, COMPARE_THEMES = 'dark,light', COMPARE_WORKERS = '2' } = process.env;
if (!BEFORE || !AFTER) throw new Error('Set BEFORE and AFTER to the origins of two running catalogs');
const workers = Number(COMPARE_WORKERS);
if (!Number.isInteger(workers) || workers < 1) throw new Error('COMPARE_WORKERS must be a whole number from 1');
const themes = COMPARE_THEMES.split(',');
if (themes.some(theme => theme !== 'dark' && theme !== 'light')) throw new Error('COMPARE_THEMES takes dark, light or dark,light');
const out = process.env.COMPARE_OUT ?? mkdtempSync(join(tmpdir(), 'catalog-compare-'));
mkdirSync(out, { recursive: true });

const WIDTHS = { phone: [390], desktop: [1440], both: [390, 1440] };
const wanted = new Set(process.argv.slice(2));
const examples = catalogExamples(fileURLToPath(new URL('../', import.meta.url)));
const unknown = [...wanted].filter(id => !examples.some(example => example.id === id));
if (unknown.length) throw new Error('No catalog example is called ' + unknown.join(', '));
const shots = examples
  .filter(({ id }) => wanted.size === 0 || wanted.has(id))
  .flatMap(({ id, frame, height = 0 }) => (WIDTHS[frame] ?? WIDTHS.desktop).flatMap(width => themes.map(theme => ({ id, width, height: Math.max(900, height), theme }))));
const total = shots.length;
const different = [], moving = [], failed = [];

// Only the two catalogs resolve. Blocking the rest with page.route would also turn off the browser's cache, and every
// picture would load the same 129 files again.
const hosts = [BEFORE, AFTER].map(url => new URL(url).hostname);
const browser = await chromium.launch({
  executablePath: CHROME_BIN,
  args: ['--host-resolver-rules=' + ['MAP * ~NOTFOUND', ...hosts.map(host => 'EXCLUDE ' + host)].join(', ')],
});

async function photograph({ page, origin }, { id, width, height, theme }) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.goto(`${origin}/dev/ui/frame/${encodeURIComponent(id)}?theme=${theme}`, { waitUntil: 'load', timeout: 20000 });
  await page.locator('html[data-blast-motion]').waitFor({ state: 'attached', timeout: 10000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  return page.screenshot({ animations: 'disabled', caret: 'hide', fullPage: true });
}

async function pixels(png) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function compare(sites, shot) {
  const [before, after] = await Promise.all(sites.map(site => photograph(site, shot)));
  const [first, second] = await Promise.all([before, after].map(pixels));
  const changed = countChanged(first, second);
  if (changed === 0) return;
  const name = `${shot.id}@${shot.width}-${shot.theme}`;
  const again = await pixels(await photograph(sites[0], shot));
  if (countChanged(first, again) > 0) moving.push(name);
  else different.push({ name, changed });
  writeFileSync(join(out, name + '-before.png'), before);
  writeFileSync(join(out, name + '-after.png'), after);
}

async function work() {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'));
  const sites = await Promise.all([BEFORE, AFTER].map(async url => ({ origin: new URL(url).origin, page: await context.newPage() })));
  for (let shot; (shot = shots.shift());) {
    try { await compare(sites, shot); } catch (error) { failed.push(`${shot.id}@${shot.width}-${shot.theme}: ${error.message.split('\n')[0]}`); }
  }
  await context.close();
}

try { await Promise.all(Array.from({ length: workers }, work)); } finally { await browser.close(); }

different.sort((a, b) => b.changed - a.changed);
for (const { name, changed } of different) console.log(`${name}  ${changed} pixels`);
if (moving.length) console.log(`Move by themselves, so look at their pictures: ${moving.join(', ')}`);
for (const line of failed) console.error(line);
console.log(`${total} pictures, ${different.length} different, ${moving.length} moving by themselves, ${failed.length} failed. ${different.length + moving.length ? out : ''}`);
process.exitCode = failed.length || (COMPARE_SAME === '1' && different.length + moving.length) ? 1 : 0;
