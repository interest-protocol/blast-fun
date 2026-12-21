import assert from "node:assert/strict";
import test from "node:test";

import { openHome } from "../lib/home.ts";

test("feedback keeps a draft across dismissal, retries once with the same ID and resets after Done", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop", reducedMotion: true });
  await row("MOON").waitFor();
  const attempts: Array<{ id: string; kind: string; message: string }> = [];
  const first = Promise.withResolvers<void>();
  await page.route("**/api/feedback", async (route) => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) {
      await first.promise;
      return route.fulfill({ status: 429, json: {} });
    }
    return route.fulfill({ status: 204 });
  });

  const trigger = page.getByRole("button", { name: "More", exact: true });
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  const message = dialog.getByRole("textbox", { name: "Message" });
  const send = dialog.getByRole("button", { name: "Send", exact: true });
  await trigger.press("Enter");
  await page.getByRole("menuitem", { name: "Send feedback" }).press("Enter");
  await dialog.getByRole("radio", { name: "Feature request", checked: true }).press("ArrowRight");
  await dialog.getByRole("radio", { name: "Feedback", checked: true }).waitFor();
  await message.fill("   ");
  await send.click();
  assert.equal(await message.evaluate((field: HTMLTextAreaElement) => field.validity.valid), false);
  assert.equal(attempts.length, 0);
  await message.fill("  Clearer shortcuts  ");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await trigger.and(page.locator(":focus")).waitFor();
  await trigger.press("Enter");
  await page.getByRole("menuitem", { name: "Send feedback" }).press("Enter");
  assert.equal(await message.inputValue(), "  Clearer shortcuts  ");

  try {
    await send.click();
    await dialog.locator('[aria-busy="true"]').first().waitFor();
    assert.equal(await message.isEditable(), false);
    assert.equal(await dialog.getByRole("radio", { checked: true }).isEnabled(), false);
  } finally {
    first.resolve();
  }
  await dialog.getByRole("alert").getByText(/Wait a moment and try again/).waitFor();
  await send.click();
  const done = page.getByRole("button", { name: "Done", exact: true });
  await done.and(page.locator(":focus")).waitFor();
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.ok(attempts[0]?.id);
  assert.equal(attempts[0].kind, "feedback");
  assert.equal(attempts[0].message, "Clearer shortcuts");
  await done.click();
  await done.waitFor({ state: "detached" });
  await trigger.click();
  await page.getByRole("menuitem", { name: "Send feedback" }).click();
  assert.equal(await message.inputValue(), "");
  await dialog.getByRole("radio", { name: "Feature request", checked: true }).waitFor();
});

test("feedback owns shortcuts and stays accessible above the phone keyboard", async (t) => {
  const { page, row } = await openHome(t, { frame: "desktop" });
  await row("MOON").waitFor();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Send feedback" }).click();
  const dialog = page.getByRole("dialog", { name: "Send feedback" });
  await dialog.getByRole("button", { name: "Close" }).press("/");
  const message = dialog.getByRole("textbox", { name: "Message" });
  await message.fill("Keep my draft");
  assert.equal(await page.locator('[role="dialog"][data-open]').count(), 1);
  await message.selectText();
  const selection = () => message.evaluate((field: HTMLTextAreaElement) => ({
    focused: field === document.activeElement,
    text: field.value.slice(field.selectionStart, field.selectionEnd),
  }));
  await page.setViewportSize({ width: 320, height: 640 });
  await dialog.and(page.locator(".k-sheet")).waitFor();
  assert.equal(await message.inputValue(), "Keep my draft");
  assert.deepEqual(await selection(), { focused: true, text: "Keep my draft" });
  // Simulate a keyboard that leaves the layout viewport at 640px.
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "height", { value: 300, configurable: true });
    viewport.dispatchEvent(new Event("resize"));
  });
  const send = dialog.getByRole("button", { name: "Send", exact: true });
  await send.scrollIntoViewIfNeeded();
  const bounds = await send.boundingBox();
  assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= 300);
  assert.equal(await dialog.evaluate((node) => node.scrollWidth - node.clientWidth), 0);

  await page.setViewportSize({ width: 844, height: 390 });
  await dialog.and(page.locator(".k-dialog")).waitFor();
  await send.scrollIntoViewIfNeeded();
  const landscape = await send.boundingBox();
  assert.ok(landscape && landscape.y >= 0 && landscape.y + landscape.height <= 300);
  assert.deepEqual(await selection(), { focused: true, text: "Keep my draft" });

  await dialog.getByRole("button", { name: "Close" }).focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.and(page.locator(".k-sheet:focus-within")).waitFor();
});
