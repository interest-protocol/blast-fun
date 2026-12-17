import { checkModalFocus } from './check-modal-focus.mjs';
import { checkLaunchStory, launchStates } from './check-launch-stories.mjs';
import { checkMarketStory } from './check-market-stories.mjs';
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const dir = fileURLToPath(new URL('../storybook-static/', import.meta.url));
const index = JSON.parse(readFileSync(resolve(dir, 'index.json'), 'utf8'));
const queue = Object.values(index.entries)
  .filter(entry => entry.type === 'story')
  .map(({ id, tags }) => ({ id, width: tags.includes('blast-phone') ? 390 : 1440 }));
for (const id of launchStates) {
  if (!queue.some(story => story.id === id)) throw new Error('Missing required Launch story ' + id);
}
const count = queue.length;
const errors = [];
const menuStories = new Set(['components-accountmenu--story-account-menu', 'components-accountmenu--story-account-menu-phone']);
const origin = 'http://127.0.0.1';
const browser = await chromium.launch(process.env.CHROME_BIN
  ? { executablePath: process.env.CHROME_BIN }
  : { channel: 'chrome' });

// Fulfill from the built files only. Do not start a development server or call live APIs.
async function localAsset(route) {
  const url = new URL(route.request().url());
  const path = resolve(dir, '.' + decodeURIComponent(url.pathname));
  if (url.origin !== origin || !path.startsWith(resolve(dir) + sep)) return route.abort();
  return route.fulfill({ path }).catch(() => route.abort());
}

async function checkLaunchOverview(page) {
  const overview = page.locator('dl[aria-label="Launch overview"]');
  await overview.waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const error = await overview.evaluate(row => {
      const values = [...row.querySelectorAll('dd')];
      const unit = row.querySelector('dd .sr-only');
      if (!unit || unit.getBoundingClientRect().width > 1) return 'Currency label repeats beside its icon';
      const size = parseFloat(getComputedStyle(values[0]).fontSize);
      if (Math.round(size) !== (innerWidth < 360 ? 14 : innerWidth < 768 ? 15 : 18)) return 'Figure size differs from Launch';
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
  await page.goto(page.url() + '&globals=motion:Off', { waitUntil: 'domcontentloaded' });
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
  if (id === 'blocks-home-desktop-desktoptrending--story-desktop-trending-following-off') {
    const timeframe = page.getByRole('radiogroup', { name: 'Timeframe' });
    const following = page.getByRole('button', { name: 'Following', exact: true });
    const height = await timeframe.evaluate(node => node.offsetHeight);
    if (height !== 40 || await following.evaluate(node => node.offsetHeight) !== height) {
      throw new Error('Trending controls must match the 40px Home toolbar');
    }
    const divider = await page.getByRole('row').first().evaluate(row => getComputedStyle(row, '::after').content);
    if (divider !== 'none') throw new Error('The Trending header should meet the first row without a divider');
  }
  if (id === 'blocks-home-posts-postspanel--story-posts-panel-desktop') {
    const sort = page.getByRole('tablist', { name: 'Sort theses' });
    if (await sort.evaluate(node => node.offsetHeight) !== 40) throw new Error('Theses sorting must match the 40px Home toolbar');
  }
  if (id === 'blocks-home-desktop-desktoptabs--story-desktop-tabs-grid-filtered') return checkGridPress(page);
  if (id !== 'blocks-home-desktop-desktoptabs--story-desktop-tabs-held-order') return;
  const tabs = page.locator('button[aria-label="Tabs"][aria-expanded="true"]');
  await tabs.waitFor();
  const controls = page.locator('button[aria-label="Positions"][aria-pressed="true"], button[aria-label="Tabs"]');
  const faces = await controls.evaluateAll(async buttons => {
    await Promise.allSettled(buttons.flatMap(button => button.getAnimations().map(animation => animation.finished)));
    return buttons.map(button => {
      const style = getComputedStyle(button);
      return [style.backgroundColor, style.backgroundImage, style.boxShadow, style.transform, style.transitionDuration].join('|');
    });
  });
  if (faces.length !== 2 || faces[0] !== faces[1]) throw new Error('Open Tabs and selected Positions should have the same finish and motion');
  await page.keyboard.press('Escape');
  await tabs.waitFor({ state: 'detached' });
  await page.locator('button[aria-label="Positions"][aria-pressed="true"]').waitFor();
}

async function checkPortfolioHeader(page, id) {
  const phone = id === 'blocks-home-phone-phoneheader--story-phone-header-down';
  const desktop = id === 'blocks-home-desktop-desktopheader--story-desktop-header-portfolio-down';
  if (!phone && !desktop) return;
  await page.evaluate(() => document.fonts.ready);
  const controls = phone ? 'header [data-header-wallet], header .mp'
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
    if (!box || Math.abs(box.width - 240) > 3) throw new Error('Unexpected portfolio dimensions ' + JSON.stringify(box));
  } else {
    await checkPhoneWallet(page);
  }
}

async function checkPhoneWallet(page) {
  const wallet = page.locator('header [data-header-wallet]');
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
    const legible = await wallet.evaluate(button => {
      const label = button.querySelector('[data-ui-label] > span');
      const chevron = button.querySelector('[data-ui-chevron]');
      return label.clientWidth > 0 && label.scrollWidth <= label.clientWidth && chevron.clientWidth > 0
        && button.clientHeight === 44 && button.scrollWidth <= button.clientWidth
        && document.documentElement.scrollWidth <= window.innerWidth;
    });
    if (!legible) throw new Error('Clipped phone wallet or dropdown chevron at ' + width + 'px');
  }
}

async function checkGuestHeader(page, id) {
  if (id === 'blocks-home-desktop-desktopheader--story-desktop-home-frame-guest') {
    await page.locator('[data-header-sign-in]').waitFor();
    if (await page.locator('[data-header-preset]').count()) throw new Error('Guest header shows a preset');
  }
  if (id === 'blocks-home-phone-phoneheader--story-phone-header-signed-out') {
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

async function checkVestingChart(page, id) {
  if (!id.startsWith('blocks-vesting-vestingchart--')) return;
  await page.locator('.story-root [role="img"] canvas').first().waitFor({ state: 'visible' });
}

async function worker() {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(6000);
  page.setDefaultNavigationTimeout(30000);
  await page.route('**/*', localAsset);
  const target = page.locator('.story-root [data-kit] > *, .story-root [role=dialog]').first();
  while (queue.length) {
    const { id, width } = queue.shift();
    const current = count - queue.length;
    if (current % 50 === 0) console.log('Loading story ' + current + ' of ' + count);
    try {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(origin + '/iframe.html?viewMode=story&id=' + encodeURIComponent(id), {waitUntil:'domcontentloaded'});
      // The decorator by itself is insufficient. A dialog can have a mounted but empty portal.
      await target.waitFor({ state: 'attached', timeout: 20000 });
      await checkVestingChart(page, id);
      await checkMarketStory(page, id);
      await checkGuestHeader(page, id);
      await checkPortfolioHeader(page, id);
      await checkToolbarFeedback(page, id);
      await checkModalFocus(page, id);
      if (launchStates.has(id)) {
        await checkLaunchStory(page, id);
        await page.goto(page.url() + '&globals=theme:light', { waitUntil: 'domcontentloaded' });
        await page.locator('.story-root[data-theme="light"]').waitFor();
        await checkLaunchStory(page, id);
      }
      if (id === 'blocks-launch-launchoverview--story-launch-overview-separate-minimum' || id === 'blocks-launch-launchoverview--story-launch-overview-large') await checkLaunchOverview(page);
      if (menuStories.has(id)) {
        const menu = page.getByRole('menu');
        await menu.waitFor({ state: 'visible', timeout: 4000 });
        const bounds = await menu.boundingBox();
        if (!bounds || bounds.x < 0 || bounds.x + bounds.width > width + 1) throw new Error('Account menu outside viewport');
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'hidden', timeout: 3000 });
        await page.getByLabel('Account menu', {exact: true}).click({timeout: 3000});
        await menu.waitFor({ state: 'visible', timeout: 3000 });
      }
    } catch (error) {
      errors.push(id + ' ' + error.message.slice(0, 180));
    }
  }
}

try {
  if (!count) throw new Error('Empty Storybook index');
  await Promise.all(Array.from({ length: 2 }, worker));
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Mounted all ' + count + ' stories in Chromium.');
} finally {
  await browser.close();
}
