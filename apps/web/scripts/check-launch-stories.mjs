import assert from 'node:assert/strict';

export const launchStates = new Set(['empty', 'missing-fields', 'uploading', 'uploaded', 'upload-failed']
  .map(state => 'launch-identity--' + state));

// Phones, both sides of the identity layout and phone breakpoints, iPad portrait/landscape, and desktop.
export const launchViewports = [
  [320, 568], [360, 800], [375, 667], [390, 844], [412, 915], [430, 932],
  [646, 900], [647, 900], [760, 1024], [761, 1024], [768, 1024], [820, 1180], [834, 1194],
  [1024, 1366], [1024, 768], [1180, 820], [1194, 834], [1366, 1024],
  [1280, 720], [1322, 900], [1366, 768], [1440, 900], [1920, 1080],
];

// Focus and viewport are shared by all checks on this page. Each assertion must finish before the next change.
function inSequence(items, check) {
  return items.reduce((previous, item) => previous.then(() => check(item)), Promise.resolve());
}

export async function checkLaunchStory(page, id) {
  const logo = page.locator('[data-f="logo"]');
  await logo.waitFor();
  await page.evaluate(() => document.fonts.ready);
  if (id === 'launch-identity--empty') {
    await inSequence(['logo', 'name', 'symbol'], async path => {
      const field = page.locator(`[data-f="${path}"]`);
      await field.focus();
      await field.blur();
      assert.equal(await field.getAttribute('aria-invalid'), null, path + ' showed an error on blur');
    });
  }
  const expectedInvalid = id === 'launch-identity--missing-fields' ? 3 : Number(id === 'launch-identity--upload-failed');
  assert.equal(await page.locator('[data-f][aria-invalid="true"]').count(), expectedInvalid, id + ' invalid fields');
  assert.equal(await logo.getAttribute('aria-busy'), String(id === 'launch-identity--uploading'));
  assert.equal((await logo.getAttribute('data-empty')) !== null, !['launch-identity--uploading', 'launch-identity--uploaded'].includes(id));
  await inSequence(launchViewports, async ([width, height]) => {
    await page.setViewportSize({ width, height });
    const error = await logo.evaluate(tile => {
      const rect = node => node.getBoundingClientRect();
      const box = rect(tile);
      const column = rect(tile.parentElement);
      const content = tile.firstElementChild;
      const face = rect(content);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const form = tile.closest('form');
      const name = rect(form.querySelector('[data-f="name"]'));
      const ticker = rect(form.querySelector('[data-f="symbol"]'));
      if (box.width < 5.5 * rem - 1 || Math.abs(box.width - box.height) > 1 ||
          Math.abs(box.width - column.width) > 1 || Math.abs(box.left - column.left) > 1) {
        return `logo ${box.width}×${box.height} does not fill ${column.width}px column`;
      }
      if (['left', 'top', 'right', 'bottom'].some(edge => Math.abs(face[edge] - box[edge]) > 1) ||
          (tile.hasAttribute('data-empty') && (content.scrollHeight > content.clientHeight + 1 ||
            content.scrollWidth > content.clientWidth + 1))) return 'logo content exceeds its button';
      if (!name.width || !ticker.width || (name.right > ticker.left && name.bottom > ticker.top) ||
          Math.min(name.left, ticker.left) <= box.right || Math.max(name.right, ticker.right) > rect(form).right ||
          rect(form).right > innerWidth + 1 || rect(form).left < -1) return 'identity fields overlap or overflow';
      const error = form.querySelector('#cr-error-logo');
      if (error.textContent && (!rect(error).height || rect(error).top < box.bottom || rect(error).left < box.left - 1 ||
          rect(error).right > box.right + 1)) return 'logo error overlaps or escapes the column';
    });
    assert.ok(!error, `${id} ${width}×${height}: ${error}`);
  });
}
