// Mounts every /dev/ui frame (the Blast UI catalog and the feature screens) in Chromium and runs
// the interaction checks below. CATALOG_WORKERS sets how many pages load at once (default 2; more
// makes the interaction checks time out on a busy machine). Builds the catalog into `.next-catalog` and serves it with
// `next start` on a free loopback port (CATALOG_PORT picks one), unless CATALOG_ORIGIN names a running
// server (`next dev` works, slowly). CATALOG_SKIP_BUILD=1 reuses the last catalog build. Pages may only
// reach that origin. A frame fails if it does not mount, does not hydrate or throws an uncaught error.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { catalogExamples } from './catalog-source.mjs';
import { checkModalFocus } from './check-modal-focus.mjs';
import { checkLaunchStory, launchStates } from './check-launch-stories.mjs';
import { checkMarketStory } from './check-market-stories.mjs';
import { choicesThatMove, layoutFaults, motionThatStays, smallTargets, strangeFocusRings } from './layout-faults.ts';
import { HOME_PALETTES } from '../src/components/blast-ui/prefs.ts';

const web = fileURLToPath(new URL('../', import.meta.url));
// CATALOG_ONLY=id,id reruns a few frames; the required-state checks below still see every id.
const only = process.env.CATALOG_ONLY ? new Set(process.env.CATALOG_ONLY.split(',').map(id => id.trim())) : null;
const examples = catalogExamples(web);
// The first width is the one the frame's own checks run at.
const WIDTHS = { phone: [390, 320], desktop: [1440], both: [1440, 390, 320] };
const all = examples.map(({ id, frame }) => ({ id, width: WIDTHS[frame][0], widths: WIDTHS[frame] }));
const ids = new Set(all.map(item => item.id));
if (ids.size !== all.length) throw new Error('Two catalog examples share an id');
// CATALOG_SHARD=K/N mounts every Nth frame, starting with the Kth, so CI can split the catalog across runners.
const [, shard, shards] = (/^(\d+)\/(\d+)$/.exec(process.env.CATALOG_SHARD ?? '1/1') ?? []).map(Number);
if (!(shard >= 1 && shard <= shards)) throw new Error('CATALOG_SHARD needs K/N with K from 1 to N');
const queue = (only ? all.filter(item => only.has(item.id)) : all).filter((_, index) => index % shards === shard - 1);
for (const id of launchStates) {
  if (!ids.has(id)) throw new Error('Missing required Launch screen ' + id);
}
const count = queue.length;
const errors = [];
const menuStories = new Set(['blast-menu-docked', 'blast-menu-anchored']);

// A fixed port could be held by another checkout's catalog server, and the check would test that build.
const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = probe.address();
    probe.close(() => resolve(String(port)));
  });
});
const port = process.env.CATALOG_ORIGIN ? null : process.env.CATALOG_PORT ?? await freePort();
const origin = process.env.CATALOG_ORIGIN ? new URL(process.env.CATALOG_ORIGIN).origin : 'http://127.0.0.1:' + port;
const env = {
  // It has no API to read the coin list from: its server starts with the made-up coins of the tests.
  NODE_OPTIONS: '--import ' + new URL('../test/register-listed-coins.mjs', import.meta.url).href,
  PATH: process.env.PATH, HOME: process.env.HOME, BLAST_CATALOG_BUILD: '1', BLAST_DEPLOYMENT_TARGET: 'local',
  NEXT_PUBLIC_SITE_URL: origin, NEXT_TELEMETRY_DISABLED: '1',
  ...(process.env.TURBO_TASKS_AVAILABLE_PARALLELISM ? { TURBO_TASKS_AVAILABLE_PARALLELISM: process.env.TURBO_TASKS_AVAILABLE_PARALLELISM } : {}),
};
let server = null;
let serverExit = null;
// `next build` and `next start` rewrite the tracked next-env.d.ts to point at the catalog's distDir.
const nextEnv = join(web, 'next-env.d.ts');
const trackedNextEnv = readFileSync(nextEnv, 'utf8');
const stopServer = () => {
  if (server?.pid) try { process.kill(-server.pid, 'SIGTERM'); } catch { /* Already gone. */ }
  writeFileSync(nextEnv, trackedNextEnv);
};
process.on('exit', stopServer);
// 'exit' does not run on a signal, and the detached server would outlive a cancelled run.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { stopServer(); process.exit(130); });

function startServer() {
  if (process.env.CATALOG_ORIGIN) return;
  if (process.env.CATALOG_SKIP_BUILD !== '1') {
    const build = spawnSync('npx', ['--no-install', 'next', 'build'], { cwd: web, env, stdio: 'inherit' });
    if (build.status !== 0) throw new Error('The catalog build failed');
  }
  server = spawn('npx', ['--no-install', 'next', 'start', '-H', '127.0.0.1', '-p', port], { cwd: web, env, detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
  server.on('exit', code => { serverExit = code ?? 'a signal'; });
}

// Under `next dev` the first request compiles the frame route with every example, which takes a while.
async function waitForCatalog() {
  const url = origin + '/dev/ui/frame/' + encodeURIComponent(queue[0].id);
  for (let i = 0; i < 300; i++) {
    if (serverExit !== null) throw new Error('The catalog server exited with ' + serverExit);
    const status = await fetch(url).then(r => r.status, () => 0);
    if (status === 200) return;
    // A built catalog answers at once; only `next dev` answers 404 or 500 while it compiles.
    if (status && (server || (status !== 404 && status < 500))) throw new Error('Catalog answered ' + status + ' at ' + url);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('The catalog did not answer at ' + url);
}

const frameUrl = (id, query = {}) => {
  const url = new URL(origin + '/dev/ui/frame/' + encodeURIComponent(id));
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url.href;
};

let browser;

// The server's markup arrives before React attaches handlers, so a click can land on a dead page.
// The frame's motion boot marks <html> in a layout effect, once the hydrated tree has committed.
const hydrated = page => page.locator('html[data-blast-motion]').waitFor({ state: 'attached', timeout: 20000 });

async function localOnly(route) {
  return new URL(route.request().url()).origin === origin ? route.continue() : route.abort();
}

async function checkLaunchOverview(page) {
  const overview = page.locator('dl[aria-label="Market cap"]');
  await overview.waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const error = await overview.evaluate(row => {
      const values = [...row.querySelectorAll('dd')];
      const unit = row.querySelector('dd .sr-only');
      if (unit && unit.getBoundingClientRect().width > 1) return 'Currency label repeats beside its icon';
      const size = parseFloat(getComputedStyle(values[0]).fontSize);
      if (Math.round(size) !== (innerWidth < 768 ? 20 : 24)) return 'Figure size differs from Launch';
      if (values.some(value => value.scrollWidth > value.clientWidth)) return 'Amount exceeds its column';
      const amounts = values[2].querySelectorAll(':scope > span[title]');
      const line = parseFloat(getComputedStyle(values[2]).lineHeight);
      if ([...amounts].some(amount => amount.getBoundingClientRect().height > line + 1)) return 'Currency wrapped below amount';
      const top = values[0].getBoundingClientRect().top;
      if (values.some(value => Math.abs(value.getBoundingClientRect().top - top) > 1)) return 'Misaligned values';
    });
    if (error) throw new Error(width + 'px ' + error);
  }
}

async function checkGridPress(page) {
  const url = new URL(page.url());
  url.searchParams.set('motion', 'Off');
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  const grid = page.locator('html[data-blast-motion="Off"] .hm-view button[aria-label="Grid"][aria-checked="true"]');
  const transform = () => page.locator('.hm-view .k-thumb').evaluate(el => getComputedStyle(el).transform);
  await grid.hover();
  const baseline = await transform();
  await page.mouse.down();
  try {
    if (!await grid.evaluate(el => el.matches(':active'))) throw new Error('Grid did not receive the press');
    if (await transform() !== baseline) throw new Error('Grid selection moved during press with motion off');
  } finally {
    await page.mouse.up();
  }
}

async function checkToolbarFeedback(page, id) {
  if (id === 'desktop-trending-following-off') {
    const timeframe = page.getByRole('radiogroup', { name: 'Timeframe' });
    const following = page.getByRole('button', { name: 'Following', exact: true });
    const height = await timeframe.evaluate(node => node.offsetHeight);
    if (height !== 40 || await following.evaluate(node => node.offsetHeight) !== height) {
      throw new Error('Trending controls must match the 40px Home toolbar');
    }
    const divider = await page.getByRole('row').first().evaluate(row => getComputedStyle(row, '::after').content);
    if (divider !== 'none') throw new Error('The Trending header should meet the first row without a divider');
  }
  if (id === 'desktop-tabs-grid-filtered') return checkGridPress(page);
  if (id !== 'desktop-tabs-held-order') return;
  const display = page.getByRole('dialog', { name: 'Display' });
  await display.getByRole('button', { name: 'Move Launches, position 1 of 3' }).press('Alt+ArrowDown');
  await display.getByRole('button', { name: 'Move Launches, position 2 of 3' }).waitFor();
  await page.keyboard.press('Escape');
  await display.waitFor({ state: 'hidden' });
  await page.locator('button[aria-label="Positions"][aria-pressed="true"]').waitFor();
  await page.getByRole('button', { name: 'Following', exact: true }).click();
  await page.mouse.move(0, 0);
  const controls = page.locator('button[aria-label="Positions"][aria-pressed="true"], button[aria-label="Following"][aria-pressed="true"]');
  const faces = await controls.evaluateAll(async buttons => {
    await Promise.allSettled(buttons.flatMap(button => button.getAnimations().map(animation => animation.finished)));
    return buttons.map(button => {
      const style = getComputedStyle(button);
      return [style.backgroundColor, style.backgroundImage, style.boxShadow, style.transform, style.transitionDuration].join('|');
    });
  });
  if (faces.length !== 2 || faces[0] !== faces[1]) throw new Error('Selected Following and Positions should have the same finish and motion');
}

async function checkPortfolioHeader(page, id) {
  const phone = id === 'phone-header-down';
  const desktop = id === 'desktop-header-portfolio-down';
  if (!phone && !desktop) return;
  await page.evaluate(() => document.fonts.ready);
  const controls = phone ? 'header a, header .mp'
    : 'header [data-header-balance], header [data-header-preset], header [data-header-wallet], header [data-header-profile]';
  const row = await page.locator(controls).evaluateAll(buttons => buttons.map(button => {
    const { top, height } = button.getBoundingClientRect();
    return { top, height };
  }));
  if (row.length !== 2 || row.some(box => box.top !== row[0].top || box.height !== (phone ? 44 : 36))) {
    throw new Error('Uneven header controls ' + JSON.stringify(row));
  }
  if (desktop) {
    const portfolio = page.locator('button[data-header-balance="ready"]');
    if (await portfolio.locator('img').count() !== 2) throw new Error('Missing portfolio token marks');
    const box = await portfolio.boundingBox();
    // 12.75rem in the app shell, which is where a trader sees it.
    if (!box || Math.abs(box.width - 204) > 3) throw new Error('Unexpected portfolio dimensions ' + JSON.stringify(box));
  } else {
    await checkPhonePortfolio(page);
  }
}

async function checkPhonePortfolio(page) {
  if (await page.locator('header [data-header-wallet]').count()) throw new Error('Duplicate wallet picker in phone header');
  for (const width of [320, 360, 361, 373, 375, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const fits = await page.locator('header .mp').evaluate(button => {
      const box = button.getBoundingClientRect();
      const amount = button.querySelector('.mp-v');
      const move = button.querySelector('.mp-d');
      return [amount, move].every(part => {
        const bounds = part.getBoundingClientRect();
        return bounds.width > 0 && bounds.height > 0 && part.scrollWidth <= part.clientWidth
          && bounds.left >= box.left && bounds.right <= box.right && bounds.top >= box.top && bounds.bottom <= box.bottom;
      });
    });
    if (!fits) throw new Error('Clipped phone portfolio value or 24h change at ' + width + 'px');
    // The 24h strip has its own full-width row under the header, never a place between the helmet and the balance.
    // It drifts by itself, so any coin may stand half outside: what counts is that each one fits.
    // A figure that rolls as it changes stands outside its coin for a moment, so the strip has a few seconds to be right.
    const legible = await page.waitForFunction(() => {
      const row = document.querySelector('[data-shell-strip] .tk-hit');
      const strip = row.closest('[data-shell-strip]').getBoundingClientRect();
      const header = document.querySelector('header').getBoundingClientRect();
      const links = [...row.querySelectorAll('a')];
      return strip.top >= header.bottom && strip.width === header.width
        && links.length === 10
        // One of the ten has no 24h change, and shows none.
        && row.querySelectorAll('a [data-dir]').length === 9
        && links.every(link => {
          const coin = link.getBoundingClientRect();
          return coin.height === 44 && coin.width >= 44 && coin.width <= strip.width && [...link.children].every(part => {
            const box = part.getBoundingClientRect();
            return box.width > 0 && box.left >= coin.left && box.right <= coin.right;
          });
        })
        && document.documentElement.scrollWidth <= window.innerWidth;
    }, undefined, { timeout: 5_000 }).then(() => true, () => false);
    if (!legible) throw new Error('Clipped 24h strip, or not on its own row, at ' + width + 'px');
  }
}

async function checkGuestHeader(page, id) {
  if (id === 'desktop-home-frame-guest') {
    await page.locator('[data-header-sign-in]').waitFor();
    if (await page.locator('[data-header-preset]').count()) throw new Error('Guest header shows a preset');
  }
  if (id === 'phone-header-signed-out') {
    for (const size of [320, 390]) {
      await page.setViewportSize({ width: size, height: 900 });
      const gap = await page.locator('[data-header-sign-in]').evaluate(button => {
        const bar = button.closest('header');
        return bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight) - button.getBoundingClientRect().right;
      });
      if (Math.abs(gap) > 1) throw new Error('Sign in is misaligned at ' + size + 'px');
    }
  }
}

async function checkWayBack(page, id) {
  if (id !== 'return-centred') return;
  await page.setViewportSize({ width: 320, height: 900 });
  const cut = await page.locator('[data-page-return] span').evaluate(word => word.scrollWidth > word.clientWidth);
  if (cut) throw new Error('The way back is cut at 320px');
}

const vestingCharts = new Set(examples.filter(({ path }) => path === 'src/components/blast-ui/blocks/vesting/VestingChart.example.tsx').map(({ id }) => id));

async function checkVestingChart(page, id) {
  if (!vestingCharts.has(id)) return;
  await page.locator('[data-blast-ui] [role="img"] canvas').first().waitFor({ state: 'visible' });
}

async function checkCoinChart(page, id) {
  if (id === 'chart-coin-controls') return page.locator('[data-chart-skeleton]').waitFor();
  // The other chart frames have candles. Mounting the server skeleton alone is insufficient.
  if (id === 'chart-opening-history' || id === 'chart-quiet-history' || id === 'chart-launch-spike') {
    await page.locator('[data-kline-plot][data-timing-state="settled"] canvas').first().waitFor({ state: 'visible' });
  }
}

async function checkMenu(page, width) {
  const menu = page.getByRole('menu');
  await menu.waitFor({ state: 'visible', timeout: 4000 });
  const bounds = await menu.boundingBox();
  if (!bounds || bounds.x < 0 || bounds.x + bounds.width > width + 1) throw new Error('Menu outside viewport');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden', timeout: 3000 });
  await page.getByLabel('Actions', {exact: true}).and(page.locator('button')).click({timeout: 3000});
  await menu.waitFor({ state: 'visible', timeout: 3000 });
}

/** A frame shows the theme its address names, whatever this browser saved in the app. */
async function checkFrameTheme(page, id) {
  if (id !== 'appearance' && id !== 'shell-account') return;
  try {
    // First a saved palette of the other theme, then one the frame's own theme would accept.
    for (const [theme, palette, saved] of [['light', 'sui-coins', 'dracula'], ['light', 'sui-coins', 'bitcoin'], ['dark', 'blast', 'bitcoin'], ['dark', 'blast', 'dracula']]) {
      await page.evaluate(([setting, name]) => {
        localStorage.setItem('blast.theme', JSON.stringify(setting));
        localStorage.setItem('blast.home.palette', name);
      }, [theme === 'light' ? 'dark' : 'light', saved]);
      await page.goto(frameUrl(id, { theme }), { waitUntil: 'domcontentloaded' });
      await hydrated(page);
      const root = await page.locator('[data-blast-ui]').first().evaluate(async node => {
        // Hydration first renders the server's palette; the saved one, if anything reads it, lands before the next frame.
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        return [node.dataset.theme, node.dataset.appliedPalette];
      });
      if (root.join() !== [theme, palette].join()) throw new Error('The ' + theme + ' frame turned ' + root.join(' '));
    }
  } finally {
    await page.evaluate(() => ['blast.theme', 'blast.home.palette'].forEach(key => localStorage.removeItem(key)));
  }
}

const switchStories = new Set(['switch-on', 'switch-sound-sm', 'switch-settings']);

/**
 * A switch that is on stands out from its own track in every palette: 3:1, WCAG's floor for a control's parts.
 * The kit draws the phone's switch and the desktop's from separate rules, so both widths are measured.
 */
async function checkSwitch(page, id) {
  if (!switchStories.has(id)) return;
  for (const [width, forcedColors] of [[390, 'none'], [390, 'active'], [1440, 'none'], [1440, 'active']]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ forcedColors, reducedMotion: 'reduce' });
    const faint = await page.locator('[role="switch"][aria-checked="true"]').first().evaluate((control, palettes) => {
      const root = control.closest('[data-blast-ui]');
      const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const light = color => {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map(c => c / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
        return .2126 * r + .7152 * g + .0722 * b + .05;
      };
      return palettes.flatMap(([theme, palette]) => {
        Object.assign(root.dataset, { theme, appliedPalette: palette });
        const fill = getComputedStyle(control, '::before');
        if (fill.opacity !== '1') return [palette + ' draws no fill'];
        const track = light(fill.backgroundColor);
        const knob = light(getComputedStyle(control.querySelector('.k-th')).backgroundColor);
        const ratio = Math.max(track, knob) / Math.min(track, knob);
        return ratio < 3 ? [palette + ' ' + ratio.toFixed(2) + ':1'] : [];
      });
    }, Object.entries(HOME_PALETTES).flatMap(([theme, names]) => names.map(name => [theme, name])));
    if (faint.length) throw new Error('A switch that is on fades into its track (' + width + 'px, forced colours ' + forcedColors + '): ' + faint.join(', '));
  }
  await page.emulateMedia({ forcedColors: null, reducedMotion: null });
}

const titleTop = page => page.locator('[data-page-head]').evaluate(node => getComputedStyle(node).paddingTop);

/**
 * In a header the helmet, the way back, a warning and the money are one row on one line, none over another, each at
 * least as big as a finger (44px) on a phone. Each size is a width and the reader's text size, both in px.
 */
const wayBack = (least, ...sizes) => async page => {
  for (const [width, text] of sizes) {
    await page.setViewportSize({ width, height: 900 });
    const row = await page.locator('header').first().evaluate((header, size) => {
      document.documentElement.style.fontSize = size + 'px';
      return [...header.querySelectorAll('a, button')].filter(node => node.offsetWidth).map(node => {
        const { left, right, top, width: wide, height } = node.getBoundingClientRect();
        return { name: node.ariaLabel, left, right, middle: top + height / 2, small: Math.min(wide, height) };
      });
    }, text);
    const named = row[0].name === 'Blast home' && row[1].name.startsWith('Back to ');
    const clear = row.every((each, at) => each.small >= least && (!at || (each.left >= row[at - 1].right && Math.abs(each.middle - row[0].middle) < 1)));
    if (!named || !clear) return 'The header is not one clear row at ' + width + 'px, text ' + text + 'px: ' + JSON.stringify(row);
  }
  return '';
};

/** Boxes that only a browser can measure, by the frame that shows them. Each answers what is wrong, or nothing. */
const layoutChecks = {
  // Beside Retry, Home's header leaves the message this much between 761 and 992px. The box a browser reports for
  // words is 2px taller than their line on each side.
  'profile-account-error': page => page.locator('[data-header-wallet]').evaluate(node => {
    node.style.cssText = 'inline-size: 6.625rem; block-size: 2.25rem';
    const words = document.createRange();
    words.selectNodeContents(node.firstChild);
    const text = words.getBoundingClientRect(), box = node.getBoundingClientRect();
    const fits = text.left >= box.left - .5 && text.right <= box.right + .5 && text.top >= box.top - 2.5 && text.bottom <= box.bottom + 2.5;
    return fits ? '' : 'The account message is cut beside Retry';
  }),
  'disclosure-inline': page => page.locator('summary[data-ui-disclosure="inline"]').first().evaluate(node => {
    const { paddingLeft, paddingRight } = getComputedStyle(node);
    return paddingLeft === '0px' && paddingRight === '0px' ? '' : 'An inline row is not flush with its text: ' + paddingLeft + ' ' + paddingRight;
  }),
  // An icon button sizes every picture as a glyph, 16px in an 18px circle.
  'iconbutton-face': page => page.locator('.av').evaluate(face => face.firstElementChild.getBoundingClientRect().width >= face.getBoundingClientRect().width - .5
    ? '' : 'A face inside an icon button does not fill its circle'),
  'return-coin-long': wayBack(32, [1440, 16], [1024, 16]),
  'return-phone-full': wayBack(44, [390, 16], [320, 16], [320, 18]),
  'return-title': async page => await titleTop(page) === '0px' ? '' : 'The title keeps its own space under a Back row',
  'return-title-screen': async page => await titleTop(page) === '0px' ? '' : 'The title of a wrapped screen keeps its own space under a Back row',
};

async function checkLayout(page, id) {
  const problem = await layoutChecks[id]?.(page);
  if (problem) throw new Error(problem);
}

// Faults older than the check, by frame. The list only shrinks (`scripts/ledger-growth.test.mjs`): take a line off with
// the change that repairs it. LAYOUT_LEDGER=write lists what the frames show now.
const LEDGER = new URL('./layout-faults-legacy.json', import.meta.url);
const known = JSON.parse(readFileSync(LEDGER, 'utf8'));
const found = {};
for (const id of Object.keys(known)) if (!ids.has(id)) throw new Error(id + ' is no longer in the catalog: take it off layout-faults-legacy.json');

/** Keeps a frame's faults for the list, and returns the ones the list doesn't know. */
function freshFaults(id, faults) {
  if (faults.length) found[id] = [...new Set([...found[id] ?? [], ...faults])].sort();
  return process.env.LAYOUT_LEDGER === 'write' ? [] : faults.filter(fault => !known[id]?.includes(fault));
}

/** What any screen can get wrong, at each width the frame is for. */
async function checkFaults(page, thumb, id, widths) {
  const all = async () => [...await faultsAt(page, widths), ...widths.includes(WIDTHS.phone[0]) ? await missedByThumb(thumb, id) : []];
  const fresh = freshFaults(id, await all());
  if (!fresh.length) return;
  // A screen still on its way in can look cut or covered for a moment: a fault counts when a second look finds it too.
  await page.goto(frameUrl(id), { waitUntil: 'domcontentloaded' });
  await hydrated(page);
  const again = new Set(await all());
  const both = fresh.filter(fault => again.has(fault));
  if (both.length) throw new Error(both.join('; '));
}

async function missedByThumb(thumb, id) {
  await thumb.goto(frameUrl(id), { waitUntil: 'domcontentloaded' });
  await hydrated(thumb);
  return smallTargets(thumb);
}

async function faultsAt(page, widths) {
  const faults = new Set();
  // A frame has no page margin, so a control's wider press area would count as sideways scroll. A coin page gets the site's own.
  await page.evaluate(() => {
    const coin = document.querySelector('[data-coin-page]');
    (coin?.parentElement ?? document.body).style.paddingInline = coin ? 'var(--page-gutter)' : '1rem';
  });
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))));
    for (const fault of await layoutFaults(page)) faults.add(width + 'px, ' + fault);
  }
  await page.setViewportSize({ width: widths[0], height: 900 });
  for (const fault of await choicesThatMove(page)) faults.add(widths[0] + 'px, ' + fault);
  for (const fault of await motionThatStays(page)) faults.add(fault);
  await page.emulateMedia({ reducedMotion: null });
  for (const fault of await strangeFocusRings(page)) faults.add(fault);
  return [...faults];
}

/** What a frame has to show, beyond being there. */
async function checkFrame(page, id, width) {
  await checkCoinChart(page, id);
  await checkVestingChart(page, id);
  await checkMarketStory(page, id);
  await checkGuestHeader(page, id);
  await checkWayBack(page, id);
  await checkPortfolioHeader(page, id);
  await checkToolbarFeedback(page, id);
  await checkModalFocus(page, id);
  await checkFrameTheme(page, id);
  await checkSwitch(page, id);
  await checkLayout(page, id);
  if (launchStates.has(id)) {
    await checkLaunchStory(page, id);
    await page.goto(frameUrl(id, { theme: 'light' }), { waitUntil: 'domcontentloaded' });
    await hydrated(page);
    await page.locator('[data-blast-ui][data-theme="light"]').waitFor();
    await checkLaunchStory(page, id);
  }
  if (id === 'launch-overview-separate-minimum' || id === 'launch-overview-large') await checkLaunchOverview(page);
  if (menuStories.has(id)) await checkMenu(page, width);
}

async function worker() {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(30000);
  await page.route('**/*', localOnly);
  let thrown = null;
  page.on('pageerror', error => { thrown ??= error; });
  // `?motion=Off` stands for the device setting a trader saves; every other frame gets the default.
  await page.addInitScript(() => {
    if (new URL(location.href).searchParams.get('motion') === 'Off') localStorage.setItem('blast.animations', '"Off"');
    else localStorage.removeItem('blast.animations');
  });
  const thumb = await browser.newPage({ serviceWorkers: 'block', hasTouch: true, isMobile: true, viewport: { width: WIDTHS.phone[0], height: 900 } });
  await thumb.route('**/*', localOnly);
  const target = page.locator('[data-kit] > *, [role=dialog]').first();
  /** Opens a frame and answers what is wrong with it, or nothing. */
  async function opened(id, width) {
    thrown = null;
    try {
      if (serverExit !== null) throw new Error('The catalog server exited with ' + serverExit);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(frameUrl(id), {waitUntil:'domcontentloaded'});
      // The frame by itself is insufficient. A dialog can have a mounted but empty portal.
      await target.waitFor({ state: 'attached', timeout: 20000 });
      await hydrated(page);
      // A frame that failed on the server is a whole, quiet page: the app's own error page.
      if (!id.startsWith('page-error') && await page.locator('.err-code', { hasText: 'page_unavailable' }).count()) throw new Error('The frame fails on the server');
      await checkFrame(page, id, width);
      if (thrown) throw new Error('Uncaught ' + thrown.message);
      return '';
    } catch (error) {
      return error.message;
    }
  }
  while (queue.length) {
    const { id, width, widths } = queue.shift();
    const current = count - queue.length;
    if (current % 50 === 0) console.log('Loading frame ' + current + ' of ' + count);
    let problem = await opened(id, width);
    // Drawings and moving strips can still be on their way: a frame fails when a second try finds it too.
    if (problem && serverExit === null) problem = await opened(id, width);
    // The measurements after the sentence change with the machine, so the list keeps the sentence.
    if (problem && freshFaults(id, [problem.split(/[:\n]/)[0]]).length) errors.push(id + ' ' + problem.slice(0, 180));
    try {
      await page.goto(frameUrl(id), { waitUntil: 'domcontentloaded' });
      await hydrated(page);
      await checkFaults(page, thumb, id, widths);
    } catch (error) {
      errors.push(id + ' ' + error.message.slice(0, 4000));
    }
  }
}

try {
  if (!count) throw new Error('No catalog examples found');
  startServer();
  await waitForCatalog();
  browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' });
  await Promise.all(Array.from({ length: Number(process.env.CATALOG_WORKERS ?? 2) }, worker));
  if (process.env.LAYOUT_LEDGER === 'write') writeFileSync(process.env.LAYOUT_LEDGER_FILE ?? LEDGER, JSON.stringify(Object.fromEntries(Object.entries(found).sort()), null, 2) + '\n');
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Mounted all ' + count + ' catalog frames in Chromium.');
} finally {
  await browser?.close();
  stopServer();
}
