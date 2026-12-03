/**
 * Swap on V2 Home. The phone board has no swap design, so the phone tab bar's Swap opens the existing swap
 * sheet (`run("openTrade")`). The desktop V2 Swap dialog (`social/app-home/swap`) opens from the dock, the
 * rail and key S once the desktop screen mounts `<SwapHost />`; those cases wait for that wiring and for the
 * stub's trade routes (quote, build, execute), which the stub does not serve yet.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { openHome } from "../lib/home.ts";

const swapTab = (page: import("playwright-core").Page) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Swap" });

test("phone: the tab bar's Swap opens the swap sheet on V2 Home", async (t) => {
  const home = await openHome(t, { frame: "phone", signedIn: true });
  await home.row("MOON").waitFor();
  await home.expectNoDialog();

  await swapTab(home.page).click();
  const sheet = home.page.getByRole("dialog").filter({ visible: true }).first();
  await sheet.waitFor({ timeout: 15_000 });
  assert.match(await sheet.innerText(), /SUI/, "the sheet opens on the plain SUI swap");
});

const WAITING = "waits for the desktop screen to mount <SwapHost /> and for the stub's trade routes";
test("desktop: Swap opens from the dock and from key S", { todo: WAITING });
test("desktop: each side picks from Recent, Yours, Trending and search", { todo: WAITING });
test("desktop: flip swaps the coins; the quote follows the amount", { todo: WAITING });
test("desktop: the signing request carries the right coins and amount; success and reject", { todo: WAITING });
test("desktop: signed out, Swap opens sign-in", { todo: WAITING });
