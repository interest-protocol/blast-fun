import assert from 'node:assert/strict';

async function checkType(page, selector, size, weight) {
  const values = await page.locator(selector).first().evaluate(node => {
    const style = getComputedStyle(node);
    return [style.fontSize, style.fontWeight];
  });
  assert.deepEqual(values, [size + 'px', String(weight)], selector + ' typography changed');
}

async function checkDock(row, height) {
  const dock = row.locator('.lr-qbo');
  await dock.page().waitForFunction(node => getComputedStyle(node).opacity === '1', await dock.elementHandle(), { timeout: 2000 });
  const [quote, actions, bounds] = await Promise.all([
    row.locator('.lr-end').boundingBox(), dock.boundingBox(), row.boundingBox(),
  ]);
  assert.equal(bounds.height, height, 'Trade actions changed row height');
  assert.ok(quote.y + quote.height <= actions.y + 1, 'Actions covered the quote');
  assert.ok(await row.evaluate(node => node.scrollWidth <= node.clientWidth), 'Row overflow');
}

async function checkHome(page) {
  await page.mouse.move(1, 1);
  assert.deepEqual(await page.locator('.lane-h').allTextContents(), ['New', 'Bonding', 'Graduated']);
  await checkType(page, '.lane-h', 18, 640);
  await checkType(page, '.lr-mc', 18, 550);
  await checkType(page, '.lr2-l1 > b', 16, 635);
  const fades = await page.locator('.lane-hd[data-stage]').evaluateAll(nodes =>
    nodes.map(node => {
      const style = getComputedStyle(node, '::before');
      return style.boxShadow === 'none' && style.backgroundImage.includes('linear-gradient');
    }));
  assert.deepEqual(fades, [true, true, true], 'Lane header has lost the fade or gained a divider');
  const row = page.locator('.k-qb').first();
  assert.equal((await row.boundingBox()).height, 72);
  await row.hover();
  await checkDock(row, 72);
  const buttons = row.locator('.lr-qbo button');
  assert.equal(await buttons.count(), 2);
  const [buy, sell] = await buttons.all();
  const [a, b] = await Promise.all([buy.boundingBox(), sell.boundingBox()]);
  assert.ok(a.y === b.y && a.x + a.width <= b.x, 'Buy and Sell must be side by side');
  await page.mouse.move(1, 1);
  await buy.focus();
  await checkDock(row, 72);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.getByRole('menu').waitFor({ state: 'visible' });
  assert.equal(await sell.getAttribute('aria-expanded'), 'true');
  await checkDock(row, 72);
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'hidden' });
  assert.equal(await sell.getAttribute('aria-expanded'), 'false');
}

async function checkPhoneWidth(page, width) {
  const row = page.locator('.m-qbw').first();
  await page.setViewportSize({ width, height: 844 });
  const [bounds, action, fits] = await Promise.all([
    row.boundingBox(), row.locator('.m-qb').boundingBox(),
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ]);
  assert.equal(bounds.height, 64);
  assert.ok(action.height >= 44);
  assert.ok(fits, 'Phone overflow');
  await checkType(page, '.lr-mc', width < 360 ? 12 : 15, 565);
}

async function selectLane(page, name) {
  const lane = page.getByRole('radio', { name, exact: true });
  await lane.click();
  assert.equal(await lane.getAttribute('aria-checked'), 'true');
}

async function checkPhone(page) {
  // Resize and navigate in sequence. Each step uses the same phone screen.
  await checkPhoneWidth(page, 390);
  await checkType(page, '.lr-tk', 14, 635);
  await checkPhoneWidth(page, 320);
  await checkPhoneWidth(page, 430);
  await selectLane(page, 'Bonding');
  await selectLane(page, 'Graduated');
  await selectLane(page, 'New');
}

async function checkSnapshot(page) {
  const rows = page.locator('.k-qb');
  assert.equal(await rows.count(), 27);
  const jj = rows.first();
  await page.evaluate(() => document.fonts.ready);
  await jj.hover();
  await checkDock(jj, 72);
  const content = await jj.innerText();
  for (const text of ['1 holder', 'Vol $31', '$1.3K', '−0.4%']) {
    assert.ok(content.includes(text), 'JJ missing ' + text);
  }
}

async function checkLongRows(page) {
  await page.evaluate(() => document.fonts.ready);
  const rows = await page.locator('.k-qb').all();
  assert.ok(rows.length > 1);
  for (const row of rows) {
    const { height } = await row.boundingBox();
    await row.hover();
    await checkDock(row, height);
  }
}

export async function checkMarketStory(page, id) {
  if (id === 'foundations--home') {
    await page.locator('.story-root tbody tr').nth(8).waitFor();
  }
  if (id === 'markets--home-snapshot') return checkSnapshot(page);
  if (id === 'blocks-home-desktop-desktopcoinrow--story-desktop-coin-row-worst') return checkLongRows(page);
  if (id !== 'markets--home' && id !== 'markets--home-phone') return;
  const url = new URL(page.url());
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') {
      url.searchParams.set('globals', 'theme:light;motion:Off');
      await page.setViewportSize({ width: id === 'markets--home' ? 1440 : 390, height: 900 });
      await page.goto(url.href, {waitUntil:'domcontentloaded', timeout: 15000});
    }
    await page.locator('.story-root[data-theme="' + theme + '"] [data-kit] .lr-mc').first().waitFor({ timeout: 12000 });
    await page.evaluate(() => document.fonts.ready);
    if (id === 'markets--home') await checkHome(page);
    else await checkPhone(page);
  }
}
