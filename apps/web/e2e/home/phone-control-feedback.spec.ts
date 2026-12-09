import assert from "node:assert/strict";
import { test } from "node:test";

import type { Locator, Page } from "playwright-core";
import { openHome } from "../lib/home.ts";

async function controls(page: Page) {
  const stages = page.getByRole("radiogroup", { name: "Launch stage" });
  await stages.getByRole("radio", { name: "Graduating" }).click();
  await stages.getByRole("radio", { name: "Graduating", checked: true }).waitFor();

  return [
    { control: page.getByRole("link", { name: "Notifications" }), overlay: true },
    { control: page.getByRole("button", { name: "Sign in", exact: true }), overlay: false },
    { control: stages.getByRole("radio", { name: "New", exact: true }), overlay: false },
  ];
}

function appearance(control: Locator, overlay: boolean) {
  return control.evaluate(async (element, overlay) => {
    const transitions = element.getAnimations({ subtree: true }).filter((animation) => animation instanceof CSSTransition);
    await Promise.allSettled(transitions.map((animation) => animation.finished));
    const style = getComputedStyle(element);
    const surface = overlay ? getComputedStyle(element, "::before") : style;
    return {
      fill: surface.backgroundColor,
      surfaceOpacity: surface.opacity,
      opacity: style.opacity,
      transform: style.transform,
    };
  }, overlay);
}

test("phone layout: pointer hover tints the full Notifications, Sign in, and New controls", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", path: "about:blank" });
  page.setDefaultTimeout(30_000);
  await page.setViewportSize({ width: 407, height: 844 });
  await page.goto("/");

  for (const { control, overlay } of await controls(page)) {
    await page.mouse.move(0, 0);
    const rest = await appearance(control, overlay);
    const bounds = await control.boundingBox();
    assert.ok(bounds);
    if (overlay) {
      assert.ok(bounds.width >= 44 && bounds.height >= 44, "the Notifications surface is the tap target");
    }
    await control.hover({ position: { x: 2, y: bounds.height / 2 } });
    const hover = await appearance(control, overlay);
    assert.notDeepEqual(hover, rest);
    assert.equal(hover.transform, "none");
  }

  assert.equal(await page.getByRole("radio", { name: "Graduating", checked: true }).count(), 1);
});

test("phone: touch down tints each control without shifting it or leaving hover behind", async (t) => {
  const { context, page } = await openHome(t, { frame: "phone", reducedMotion: true });
  const touch = await context.newCDPSession(page);

  for (const { control, overlay } of await controls(page)) {
    const rest = await appearance(control, overlay);
    const bounds = await control.boundingBox();
    assert.ok(bounds);
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }],
    });
    try {
      const pressed = await appearance(control, overlay);
      assert.notDeepEqual(pressed, rest);
      assert.equal(pressed.transform, "none");
      assert.equal(pressed.opacity, rest.opacity);
    } finally {
      await touch.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    }
    assert.deepEqual(await appearance(control, overlay), rest);
  }
});
