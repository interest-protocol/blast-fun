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
  const quote = await row.locator('.lr-end').boundingBox();
  const actions = await dock.boundingBox();
  assert.equal((await row.boundingBox()).height, height, 'Trade actions changed row height');
  assert.ok(quote.y + quote.height <= actions.y + 1, 'Actions covered the quote');
  assert.ok(await row.evaluate(node => node.scrollWidth <= node.clientWidth), 'Row overflow');
}

async function checkHome(page) {
  await page.mouse.move(1, 1);
  assert.deepEqual(await page.locator('.lane-h').allTextContents(), ['New', 'Bonding', 'Graduated']);
  await checkType(page, '.lane-h', 18, 640);
  await checkType(page, '.lr-mc', 18, 550);
  await checkType(page, '.lr2-l1 > b', 16, 635);
  for (const header of await page.locator('.lane-hd[data-stage]').all()) {
    const fade = await header.evaluate(node => {
      const style = getComputedStyle(node, '::before');
      return style.boxShadow === 'none' && style.backgroundImage.includes('linear-gradient');
    });
    assert.ok(fade, 'Lane header has lost the fade or gained a divider');
  }
  const row = page.locator('.k-qb').first();
  assert.equal((await row.boundingBox()).height, 72);
  await row.hover();
  await checkDock(row, 72);
  const buttons = row.locator('.lr-qbo button');
  assert.equal(await buttons.count(), 2);
  const [buy, sell] = await buttons.all();
  const a = await buy.boundingBox();
  const b = await sell.boundingBox();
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

async function checkPhone(page) {
  const row = page.locator('.m-qbw').first();
  for (const width of [390, 320, 430]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal((await row.boundingBox()).height, 64);
    assert.ok((await row.locator('.m-qb').boundingBox()).height >= 44);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Phone overflow');
    await checkType(page, '.lr-mc', width < 360 ? 12 : 15, 565);
  }
  await checkType(page, '.lr-tk', 14, 635);
  for (const name of ['Bonding', 'Graduated', 'New']) {
    const lane = page.getByRole('radio', { name, exact: true });
    await lane.click();
    assert.equal(await lane.getAttribute('aria-checked'), 'true');
  }
}

async function checkSnapshot(page) {
  const rows = page.locator('.k-qb');
  assert.equal(await rows.count(), 27);
  const jj = rows.first();
  await page.evaluate(() => document.fonts.ready);
  await jj.hover();
  await checkDock(jj, 72);
  for (const text of ['1 holder', 'Vol $31', '$1.3K', '−0.4%']) {
    assert.ok((await jj.innerText()).includes(text), 'JJ missing ' + text);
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
