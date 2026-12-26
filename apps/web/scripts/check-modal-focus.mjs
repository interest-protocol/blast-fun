import assert from 'node:assert/strict';

export async function checkModalFocus(page, id) {
  if (id === 'phone-profile-menu') {
    const menu = page.getByRole('menu', { name: 'Profile menu' });
    await menu.waitFor();
    const trigger = page.locator('[data-header-profile]');
    assert.equal(await trigger.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
    assert.equal(await menu.evaluate(el => getComputedStyle(el).animationPlayState), 'running');
    assert.match(await page.locator('.k-scrim').evaluate(el => getComputedStyle(el).backdropFilter), /saturate/);
    const plain = await menu.locator('.m-pm-i > svg').evaluateAll(nodes => nodes.every(el => getComputedStyle(el).color === getComputedStyle(el.parentElement).color));
    assert.ok(plain, 'Every menu icon takes the color of its word');
    await atRest(menu);
    const sheet = await menu.evaluate(el => {
      const { left, right, bottom } = el.getBoundingClientRect();
      return { left, right: innerWidth - right, bottom: Math.round(innerHeight - bottom), scrolls: el.scrollHeight > el.clientHeight };
    });
    assert.deepEqual(sheet, { left: 8, right: 8, bottom: 8, scrolls: false }, 'Profile is a sheet across the bottom that fits without scrolling');
    const home = page.locator('[data-shell-tabbar] [aria-label="Home"]');
    const covered = await home.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return !el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    assert.ok(covered, 'The sheet covers the tab bar');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    await page.locator('[data-header-profile]:focus').waitFor();
    assert.equal(await page.locator('[data-modal-background]').count(), 0);
    await trigger.click();
    await atRest(menu);
    // In one step in the page, so a slow runner cannot miss the short way out.
    await menu.evaluate(async (el, button) => {
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      while (!el.inert) await new Promise(requestAnimationFrame);
      button.click();
    }, await trigger.elementHandle());
    await atRest(menu);
    assert.ok(await menu.evaluate(el => el.contains(document.activeElement)), 'Reopening on the way out puts focus back in the menu');
  }
  if (id === 'phone-profile-menu-full' || id === 'phone-profile-menu-guest') {
    const menu = page.getByRole('menu', { name: 'Profile menu' });
    const { width, height } = page.viewportSize();
    for (const size of [320, 390, 430]) {
      await page.setViewportSize({ width: size, height });
      await atRest(menu);
      assert.deepEqual(await menu.evaluate(profileMenuShape), { small: [], faint: [], cut: [], uneven: [], statusGap: 2, columns: 3, hole: false }, `Profile menu at ${size}px`);
    }
    await page.setViewportSize({ width, height });
  }
  if (id === 'phone-profile-menu-full') {
    const menu = page.getByRole('menu', { name: 'Profile menu' });
    const wallets = menu.getByRole('menuitem', { name: /^Switch wallet/ });
    await wallets.waitFor();
    assert.match(await wallets.innerText(), /0x7a3f…7a3f/, 'The wallet row names the wallet in use');
    await atRest(menu);
    const fits = await menu.evaluate(el => el.scrollHeight <= el.clientHeight && [...el.querySelectorAll('.t')].every(name => name.scrollWidth <= name.clientWidth));
    assert.ok(fits, 'Every row shows whole without scrolling');
    const before = (await wallets.boundingBox()).y;
    await wallets.click();
    await menu.getByRole('menuitem', { name: /^Copy .+ address$/ }).first().waitFor();
    assert.ok(Math.abs((await wallets.boundingBox()).y - before) < 1, 'Opening the wallets leaves its row where it was tapped');
    await wallets.click();
    assert.ok(Math.abs((await wallets.boundingBox()).y - before) < 1, 'Folding the wallets leaves its row there too');
  }
  if (id === 'sheet-stack') {
    await page.getByRole('button', { name: 'Filter activity' }).click();
    await page.getByRole('button', { name: 'Filter by price' }).click();
    // Stacked sheets share the first one's scrim, so count the sheets.
    const dialogs = page.getByRole('dialog', { includeHidden: true });
    await dialogs.nth(1).waitFor();
    assert.equal(await page.locator('[data-modal-background] [role="dialog"]').count(), 1);
    await page.keyboard.press('Escape');
    await dialogs.nth(1).waitFor({ state: 'detached' });
    assert.equal(await dialogs.count(), 1);
    assert.equal(await page.locator('[data-modal-background] [role="dialog"]').count(), 0);
    assert.equal(await page.locator('[data-example][data-modal-background]').count(), 1);
    await page.keyboard.press('Escape');
    await dialogs.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-modal-background]').count(), 0);
  }
  if (id !== 'desktop-home-frame') return;
  const trigger = page.locator('[data-header-balance="ready"]');
  await trigger.click();
  await page.locator('#pf-sheet').waitFor();
  await page.locator('[data-modal-background] [data-home-live-trade]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('[data-home-live-trade]').isVisible(), false);
  assert.match(await page.locator('.k-scrim').evaluate(el => getComputedStyle(el).backdropFilter), /saturate/);
  const state = await page.evaluate(() => {
    // The shine as it runs with a gold ring on screen.
    document.querySelector('#lr-gold').setAttribute('data-shining', '');
    const pageLoop = document.querySelector('#lr-gold stop');
    const panel = document.querySelector('#pf-sheet');
    return [getComputedStyle(pageLoop).animationPlayState, getComputedStyle(panel).animationPlayState];
  });
  assert.deepEqual(state, ['paused', 'running']);
  const arrival = await page.evaluateHandle(() => {
    const row = document.createElement('span');
    row.className = 'k-new';
    row.style.animationDelay = '1s';
    document.querySelector('[data-example]').append(row);
    return row.getAnimations()[0];
  });
  assert.equal(await arrival.evaluate(animation => animation.playState), 'paused');
  await page.keyboard.press('Escape');
  await page.locator('#pf-sheet').waitFor({ state: 'detached' });
  assert.equal(await page.locator('[data-modal-background]').count(), 0);
  assert.equal(await arrival.evaluate(animation => animation.playState), 'finished');
  assert.equal(await page.locator('[data-home-live-trade]').isVisible(), true);
  assert.equal(await trigger.evaluate(el => document.activeElement === el), true);
}

/** The sheet slides up from below: measure it once it stands on the bottom edge. */
async function atRest(sheet) {
  await sheet.page().waitForFunction(el => Math.abs(innerHeight - el.getBoundingClientRect().bottom - 8) < 0.5, await sheet.elementHandle());
}

/** What a one-second read of the tiles and the strip rests on. Runs in the page. */
function profileMenuShape(menu) {
  const box = el => el.getBoundingClientRect();
  const word = item => item.querySelector('.t');
  const name = item => item.textContent;
  const items = [...menu.querySelectorAll('[role="menuitem"]')].filter(item => box(item).height > 0);
  const status = items.find(item => item.getAttribute('aria-label')?.startsWith('Service status'));
  const strip = [...status.parentElement.children];
  const tiles = [...strip[0].parentElement.previousElementSibling.children];
  const middle = el => (box(el).left + box(el).right) / 2;
  return {
    small: items.filter(item => box(item).width < 44 || box(item).height < 44).map(name),
    faint: [...tiles, ...strip].filter(item => parseFloat(getComputedStyle(word(item)).fontSize) < 13).map(name),
    cut: [...tiles, ...strip].filter(item => box(word(item)).width > box(item).width).map(name),
    // A mark beside a word must not move the word out of line with its neighbours.
    uneven: [...tiles, ...strip].filter(item => Math.abs(middle(word(item)) - middle(item)) > 0.5).map(name)
      .concat(strip.filter(item => Math.abs(box(word(item)).top - box(word(strip[0])).top) > 0.5).map(name)),
    statusGap: Math.round(box(word(status).nextElementSibling).left - box(word(status)).right),
    columns: new Set(tiles.map(item => Math.round(box(item).left))).size,
    hole: Math.abs(box(menu).right - box(tiles.at(-1)).right - (box(tiles[0]).left - box(menu).left)) > 1,
  };
}
