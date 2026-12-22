import assert from 'node:assert/strict';

async function checkType(page, selector, size, weight) {
  const values = await page.locator(selector).first().evaluate(node => {
    const style = getComputedStyle(node);
    return [style.fontSize, style.fontWeight];
  });
  assert.ok(Math.abs(parseFloat(values[0]) - size) < 0.01, selector + ' font size changed');
  assert.equal(values[1], String(weight), selector + ' font weight changed');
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

async function checkPopup(row, popup) {
  await popup.waitFor({ state: 'visible' });
  const [quote, box] = await Promise.all([row.locator('.lr-end').boundingBox(), popup.boundingBox()]);
  assert.ok(box.y + box.height <= quote.y || box.y >= quote.y + quote.height, 'Trade popup overlaps quote');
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
  // Last New row forces the menu to flip above it at a short viewport height.
  await page.setViewportSize({ width: 1440, height: 720 });
  const row = page.locator('.k-qb').nth(8);
  assert.equal((await row.boundingBox()).height, 72);
  await row.hover();
  await checkDock(row, 72);
  const buttons = row.locator('.lr-qbo button');
  assert.equal(await buttons.count(), 2);
  const [buy, sell] = await buttons.all();
  const [a, b] = await Promise.all([buy.boundingBox(), sell.boundingBox()]);
  assert.ok(a.y === b.y && a.x + a.width <= b.x, 'Buy and Sell must be side by side');
  await buy.hover();
  await checkPopup(row, page.locator('[data-side][aria-hidden=true]').filter({hasText:'Buy 2 SUI in one tap'}));
  await page.mouse.move(1, 1);
  await buy.focus();
  await checkDock(row, 72);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await checkPopup(row, page.getByRole('menu'));
  assert.equal(await sell.getAttribute('aria-expanded'), 'true');
  await checkDock(row, 72);
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'hidden' });
  assert.equal(await sell.getAttribute('aria-expanded'), 'false');
}

async function checkPhoneWidth(page, width) {
  const row = page.locator('.m-qbw').first();
  await page.setViewportSize({ width, height: 844 });
  const [bounds, action, fits, rem, cap] = await Promise.all([
    row.boundingBox(), row.locator('.m-qb').boundingBox(),
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)),
    row.locator('.lr-mc').evaluate(node => parseFloat(getComputedStyle(node).fontSize)),
  ]);
  assert.ok(Math.abs(rem - Math.max(16, 16 * width / 390)) < 0.01, 'Phone root scale');
  assert.ok(Math.abs(bounds.height - rem * 4) < 0.1, 'Phone row height');
  assert.ok(action.height >= 44);
  assert.ok(fits, 'Phone overflow');
  assert.ok(Math.abs(cap - (width < 360 ? 12 : 15) * rem / 16) < 0.01, 'Phone cap scale');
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

async function checkUntradedRow(page) {
  await page.evaluate(() => document.fonts.ready);
  const row = page.locator('.lr2');
  await row.getByRole('button', { name: /First buy/ }).waitFor();
  // Check real hit targets, including the invisible extension of the shortcut below.
  const intercepted = await row.evaluate(node => {
    const controls = [...node.querySelectorAll('.lr2-l1 :is(button, a), [data-press] button')];
    return controls.filter(control => {
      const { left, right, bottom, width } = control.getBoundingClientRect();
      return width && [left + 4, left + width / 2, right - 4].some(x =>
        !control.contains(document.elementFromPoint(x, bottom - 1)));
    }).map(control => control.getAttribute('aria-label'));
  });
  assert.deepEqual(intercepted, [], 'Each control must receive presses along its lower edge');
}

async function checkGraduatedRows(page) {
  await page.evaluate(() => document.fonts.ready);
  const lane = page.locator('.lane-col');
  const joey = lane.locator('[data-t="JOEY"]');
  for (const width of [401, 349, 372, 512]) {
    await lane.evaluate((node, size) => { node.parentElement.style.width = size + 'px'; }, width);
    const rows = await lane.locator('.lr2').evaluateAll(nodes => nodes.map(row => {
      const top = row.getBoundingClientRect().top;
      const offset = selector => Math.round(row.querySelector(selector).getBoundingClientRect().top - top);
      return [row.offsetHeight, offset('.lr2-l1 > b'), offset('[data-part="holders"]'), offset('[data-part="volume"]')];
    }));
    assert.equal(rows.length, 4);
    for (const geometry of rows) {
      assert.deepEqual(geometry, [72, 17, 38, 38], width + 'px: ticker, holders and volume must align');
    }
    const chart = await joey.locator('.lr-spark').boundingBox();
    assert.equal(chart.width, width === 512 ? 64 : width === 401 ? 40 : 32, 'Chart width at ' + width);
    if (width === 401) {
      await joey.getByRole('link', {name:'JOEY on Telegram'}).waitFor();
      await joey.hover();
      await checkDock(joey, 72);
    }
    if (width === 349) {
      const more = lane.getByRole('button', {name:'Links for Wheels'});
      await more.press('Enter');
      const popup = page.getByRole('dialog', {name:'Links for Wheels'});
      await popup.waitFor();
      assert.deepEqual(await popup.getByRole('link').evaluateAll(links => links.map(a => a.getAttribute('href'))),
        ['#x', '#web', '#telegram']);
      await page.keyboard.press('Escape');
      await popup.waitFor({state:'hidden'});
      assert.ok(await more.evaluate(el => el === document.activeElement));
    }
  }
  // MANIFEST and its three links fit only if the chart yields its spare width.
  await lane.evaluate(node => { node.parentElement.style.width = '442px'; });
  const linked = lane.locator('[data-t="MANIFEST"]');
  await linked.getByRole('link', {name:'MANIFEST on Telegram'}).waitFor();
  assert.ok((await linked.locator('.lr-spark').boundingBox()).width < 64);
  assert.ok(await linked.locator('.lr2-l1 > b').evaluate(el => el.scrollWidth <= el.clientWidth));
}

async function checkLongRows(page) {
  await page.evaluate(() => document.fonts.ready);
  const rows = await page.locator('.k-qb').all();
  assert.ok(rows.length > 1);
  const long = page.locator('[data-t="UNSTOPPABLEMEMECOIN"]');
  assert.ok(await long.getByRole('button', { name: /Links for/ }).isVisible(), 'Fold links before shortening the symbol');
  for (const row of rows) {
    assert.equal((await row.boundingBox()).height, 72);
    await row.hover();
    await checkDock(row, 72);
  }
}

async function checkViewSwitch(page) {
  const view = page.getByRole('radiogroup', { name: 'View' });
  const list = view.getByRole('radio', { name: 'List', exact: true });
  const grid = view.getByRole('radio', { name: 'Grid', exact: true });
  await list.waitFor();
  assert.equal(await view.getAttribute('aria-keyshortcuts'), 'G');
  assert.equal(await list.innerText(), '');
  assert.equal(await grid.innerText(), '');
  assert.equal(await view.evaluate(node => getComputedStyle(node).backgroundImage), 'none');
  const thumb = view.locator('.k-thumb');
  const [sheen, shadow] = await thumb.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.backgroundImage, style.boxShadow];
  });
  assert.match(sheen, /linear-gradient/);
  assert.match(shadow, /inset/);
  assert.match(shadow, /px(?:,|$)/, 'The selected view casts an outer shadow');
  await grid.click();
  await view.getByRole('radio', { name: 'Grid', checked: true }).waitFor();
  await grid.press('ArrowLeft');
  await view.getByRole('radio', { name: 'List', checked: true }).waitFor();
}

async function checkBondSummary(page) {
  const remaining = page.locator('[data-blast-ui] b').filter({ hasText: 'ONE left' });
  await remaining.waitFor();
  await page.evaluate(() => document.fonts.ready);
  async function checkAt(width) {
    await page.setViewportSize({ width, height: 720 });
    const fits = await remaining.evaluate(node => {
      const line = parseFloat(getComputedStyle(node).lineHeight);
      return node.getBoundingClientRect().height < line * 1.5 && node.scrollWidth <= node.clientWidth;
    });
    assert.ok(fits, 'Remaining quote split or overflowed at ' + width + 'px');
  }
  // Resize the same rendered story in sequence.
  await checkAt(320);
  await checkAt(375);
  await checkAt(390);
  await checkAt(430);
}

async function checkNestedAction(page, parent, link) {
  const row = page.locator(parent).first();
  const surface = parent === '.k-qb' ? row.locator('.lr2') : row;
  const paint = async node => {
    const transitions = node.getAnimations().filter(a => a instanceof CSSTransition);
    await Promise.allSettled(transitions.map(a => a.finished));
    const style = getComputedStyle(node);
    return style.backgroundColor + ' ' + style.boxShadow;
  };
  await page.mouse.move(1, 1);
  const rest = await surface.evaluate(paint);
  await row.locator(link).first().hover();
  await page.waitForFunction(([node, expected]) => {
    const style = getComputedStyle(node);
    return style.backgroundColor + ' ' + style.boxShadow !== expected;
  }, [await surface.elementHandle(), rest]);
  const buy = row.locator('.k-qbuy').first();
  await buy.hover();
  assert.equal(await surface.evaluate(paint), rest, parent + ' also lights up under Buy');
  assert.ok(await buy.evaluate(node => node.matches(':hover')), 'Buy disappeared under the pointer');
}

/** The header waits with "—", shows a price, names the last trade, then waits for the viewer's own: the page never moves. */
async function checkPriceRow(page) {
  const play = name => page.getByRole('button', { name, exact: true }).evaluate(button => button.click());
  const price = page.locator('[data-bonding-coin] strong').first();
  const measure = () => page.evaluate(() => ({
    row: document.querySelector('[data-bonding-coin] strong').closest('div[class*="marketPriceRow"]').getBoundingClientRect().height,
    anchor: document.querySelector('[data-price-row-anchor]').getBoundingClientRect().top + scrollY,
    scroll: scrollY,
  }));
  const checkAt = async (width, shown) => {
    const at = width + 'px, ' + shown;
    await page.setViewportSize({ width, height: 800 });
    await page.reload({ waitUntil: 'load' });
    await page.locator('html[data-blast-motion]').waitFor({ state: 'attached', timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => scrollTo({ top: document.querySelector('[data-price-row-anchor]').getBoundingClientRect().top + scrollY - 200, behavior: 'instant' }));
    await price.filter({ hasText: '—' }).waitFor();
    const waiting = await measure();
    assert.ok(waiting.row > 16 && waiting.scroll > 0, 'The reader is below a visible price at ' + at);
    await play(shown);
    await price.filter({ hasNotText: '—' }).waitFor();
    assert.deepEqual(await measure(), waiting, 'The first price moves the page at ' + at);
    await play('Last trade');
    await page.locator('[data-chart-last-trade="headline"]:not([data-idle])').waitFor({ state: 'attached' });
    assert.deepEqual(await measure(), waiting, 'The last trade moves the page at ' + at);
    await play('Your trade');
    await price.filter({ hasText: '—' }).waitFor();
    assert.deepEqual(await measure(), waiting, 'Your trade moves the page at ' + at);
    const held = page.locator('[data-bonding-coin] strong[aria-hidden="true"]').first();
    assert.equal(await held.evaluate(node => getComputedStyle(node).visibility), 'hidden', 'The held price is unseen');
  };
  // A wide price wraps the row's currency control; a short one or "—" does not.
  await checkAt(1440, 'Wide price');
  await checkAt(1024, 'Small price');
  await checkAt(1024, 'Wide price');
  await checkAt(390, 'Small price');
  await checkAt(390, 'Wide price');
  await checkAt(320, 'Wide price');
}

/** A failed font download keeps the right computed family, so ask the browser which face drew the words. */
async function checkDrawnFaces(page) {
  const session = await page.context().newCDPSession(page);
  await session.send('DOM.enable');
  await session.send('CSS.enable');
  const checkFace = async (root, selector, family) => {
    const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
    assert.ok(fonts.length && fonts.every(font => font.isCustomFont && family.test(font.familyName)), selector + ' drawn in ' + JSON.stringify(fonts));
  };
  const checkAt = async width => {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready);
    const { root } = await session.send('DOM.getDocument');
    await checkFace(root, '[data-page-head] h1', /Bricolage Grotesque/);
    await checkFace(root, '[data-page-head] button', /^Geist$/);
  };
  await checkAt(1440);
  await checkAt(390);
  await session.detach();
}

async function checkPodium(page) {
  const play = page.getByRole('button', { name: /podium animation/ });
  const sound = page.getByRole('button', { name: /music and fireworks/ });
  for (const [target, other] of [[play, sound], [sound, play]]) {
    await target.hover();
    const [size, radius, inset] = await target.evaluate(node => {
      const face = getComputedStyle(node, '::before');
      return [node.offsetWidth, face.borderRadius, face.top];
    });
    assert.deepEqual([size, radius, inset], [44, '50%', '4px']);
    await page.waitForFunction(([a, b]) =>
      getComputedStyle(a, '::before').opacity === '1' &&
      getComputedStyle(b, '::before').opacity === '0',
    [await target.elementHandle(), await other.elementHandle()]);
  }
  const checkStandings = async width => {
    await page.setViewportSize({ width, height: 900 });
    const columns = await page.locator('[data-place]').evaluateAll(nodes =>
      nodes.filter(node => Number(node.dataset.place) >= 4).map(row => [
        row.children[1].getBoundingClientRect().left,
        Math.round(row.children[1].querySelector('b').getBoundingClientRect().top - row.getBoundingClientRect().top),
        row.querySelector('strong').getBoundingClientRect().right,
        row.querySelector('button').getBoundingClientRect().left,
      ]));
    assert.ok(columns.length >= 3, 'Compare named and unnamed traders');
    for (const column of columns) assert.deepEqual(column, columns[0], 'Misaligned standings');
  };
  // Each measurement uses the same page after resizing.
  await checkStandings(320);
  await checkStandings(360);
  await checkStandings(1440);
}

async function checkPortfolioDrawer(page, expected) {
  const drawer = page.locator('#pf-sheet');
  const buys = drawer.locator('.pf-a .k-qbuy');
  await buys.first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await buys.first().innerText(), expected);
  const fits = await buys.evaluateAll(buttons => buttons.every(button => {
    const box = button.getBoundingClientRect();
    const bolt = button.querySelector('svg').getBoundingClientRect();
    const text = button.querySelector('[data-form] > span');
    const label = text.getBoundingClientRect();
    return label.height <= parseFloat(getComputedStyle(text).lineHeight) + 1
      && bolt.left >= box.left + 4 && label.right <= box.right - 4
      && button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight;
  }));
  assert.ok(fits, 'Portfolio Buy must contain the bolt, amount and currency on one padded line');
  const move = drawer.locator('.k-delta').first();
  assert.ok(await move.evaluate(change => {
    const total = change.previousElementSibling.getBoundingClientRect();
    const delta = change.getBoundingClientRect();
    return total.right < delta.left && delta.top < total.bottom && total.top < delta.bottom;
  }), 'Portfolio total and 24h change should share a line');
}

const checks = new Map([
  ['leaderboard-podium', checkPodium],
  ['coin-price-row', checkPriceRow],
  ['page-actions', checkDrawnFaces],
  ['desktop-coin-row-moon', page => checkNestedAction(page, '.k-qb', '.lr2-lnk')],
  ['desktop-coin-card-grid', page => checkNestedAction(page, '.gc', '.gc-a')],
  ['desktop-trending-board', page => checkNestedAction(page, '.tr-r', '.tr-a')],
  ['coin-bond-remaining', checkBondSummary],
  ['desktop-tabs', checkViewSwitch],
  ['foundations-home', page => page.locator('[data-blast-ui] tbody tr').nth(8).waitFor()],
  ['markets-home-snapshot', checkSnapshot],
  ['markets-untraded-row', checkUntradedRow],
  ['markets-graduated-rows', checkGraduatedRows],
  ['markets-home', page => checkHomeThemes(page, 'markets-home')],
  ['markets-home-phone', page => checkHomeThemes(page, 'markets-home-phone')],
]);

export async function checkMarketStory(page, id) {
  if (id.endsWith('desktop-portfolio-unpriced')) return checkPortfolioDrawer(page, 'Buy 0.01 SUI');
  if (id.endsWith('desktop-portfolio-long-preset')) return checkPortfolioDrawer(page, 'Buy 999999999.999999 USDC');
  if (id.startsWith('desktop-coin-row-worst')) return checkLongRows(page);
  return checks.get(id)?.(page);
}

async function checkHomeThemes(page, id) {
  const url = new URL(page.url());
  for (const theme of ['dark', 'light']) {
    if (theme === 'light') {
      url.searchParams.set('theme', 'light');
      url.searchParams.set('motion', 'Off');
      await page.setViewportSize({ width: id === 'markets-home' ? 1440 : 390, height: 900 });
      await page.goto(url.href, {waitUntil:'domcontentloaded', timeout: 15000});
      await page.locator('html[data-blast-motion="Off"]').waitFor({ state: 'attached', timeout: 20000 });
    }
    await page.locator('[data-blast-ui][data-theme="' + theme + '"] [data-kit] .lr-mc').first().waitFor({ timeout: 12000 });
    await page.evaluate(() => document.fonts.ready);
    if (id === 'markets-home') await checkHome(page);
    else await checkPhone(page);
  }
}
