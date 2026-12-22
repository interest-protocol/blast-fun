import assert from 'node:assert/strict';

export async function checkModalFocus(page, id) {
  if (id === 'phone-profile-menu') {
    const menu = page.getByRole('menu', { name: 'Profile menu' });
    await menu.waitFor();
    const trigger = page.locator('[data-header-profile]');
    assert.equal(await trigger.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
    assert.equal(await menu.evaluate(el => getComputedStyle(el).animationPlayState), 'running');
    assert.match(await page.locator('.m-pm-scrim').evaluate(el => getComputedStyle(el).backdropFilter), /saturate/);
    const face = trigger.locator(':scope > span').first();
    assert.equal(await face.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
    const accent = await face.evaluate(el => getComputedStyle(el).outlineColor);
    const icons = await menu.locator('[role="menuitem"] > svg').evaluateAll(nodes => nodes.map(el => getComputedStyle(el).color));
    assert.deepEqual(icons, Array(await menu.getByRole('menuitem').count()).fill(accent), 'Each phone menu icon should match the Profile ring');
    const onTop = await trigger.evaluate(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    assert.ok(onTop, 'The backdrop covers the active Profile tab');
    const home = page.locator('[data-shell-tabbar] [aria-label="Home"]');
    assert.equal(await home.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
    const launch = page.locator('[data-shell-tabbar] [data-header-launch]');
    assert.deepEqual(await launch.evaluate(el => {
      const { filter, opacity } = getComputedStyle(el);
      return [filter, opacity];
    }), ['none', '1'], 'Opening Profile should keep the bar in full color');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    assert.equal(await face.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
    assert.equal(await home.evaluate(el => getComputedStyle(el).pointerEvents), 'auto');
    assert.equal(await page.locator('[data-modal-background]').count(), 0);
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
