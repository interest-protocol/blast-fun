import assert from "node:assert/strict";
import test from "node:test";

import { shortAddress } from "@blast/core/web/format.ts";
import { socialMeResponseSchema } from "@blast/core/modules/social/contracts/me.ts";
import type { Locator, Page, Request, Route } from "playwright-core";

import { PROFILE_PNL } from "../../test/fixtures/social/profile/pnl-fixtures.ts";
import { openHome, VIEWER } from "../lib/home.ts";
import { STUB_URL } from "../lib/stub.ts";
import { viewerAccount } from "../stub/social.ts";
import { ALTERNATE_ADDRESS, ALTERNATE_COOKIE, ALTERNATE_NAME, ALTERNATE_TOKEN, HEADER_AVATAR, PRIVY_HOLD } from "../stub/header-account.ts";

type Box = { x: number; y: number; width: number; height: number };
type Frame = {
  header: Box | null;
  account: Box | null;
  bell: Box | null;
  navigation: Box[];
  tabs: Box | null;
  launch: Box | null;
  balance: Box | null;
  balanceFormat: string;
  wallet: Box | null;
  profile: Box | null;
  photo: string | null;
  signIn: boolean;
  state: string | null;
  viewport: number;
  content: number;
};

async function assertMenuIdentity(menu: Locator, callsign: string) {
  await menu.getByText("@" + callsign, { exact: true }).waitFor();
  const id = await menu.getAttribute("aria-describedby");
  assert.ok(id);
  assert.ok((await menu.locator(`[id="${id}"]`).innerText()).includes("@" + callsign));
  await menu.getByText(VIEWER.displayName, { exact: true }).waitFor();
  await menu.locator(`img[src="${HEADER_AVATAR}"]`).waitFor();
}

function recordHeader() {
  const frames: Frame[] = [];
  Object.defineProperty(window, "__headerFrames", { configurable: true, value: frames });
  const visible = (selectors: string) => Array.from(document.querySelectorAll(selectors)).find((node) => {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  const box = (selectors: string) => {
    const area = visible(selectors)?.getBoundingClientRect();
    return area ? { x: area.x, y: area.y, width: area.width, height: area.height } : null;
  };
  function sample() {
    const launch = box('[data-header-launch], a.tab-ln, [data-shell-tabbar] a[href="/launch"]');
    const signIn = Array.from(document.querySelectorAll("header button, header a"))
      .some((node) => node.textContent?.trim() === "Sign in" && node.getBoundingClientRect().width > 0);
    if (launch || signIn || frames.length > 0) {
      frames.push({
        launch,
        header: box("header.bar"),
        account: box("[data-header-account]"),
        bell: box('header [aria-label^="Signals"]'),
        navigation: Array.from(document.querySelectorAll("[data-shell-rail] :is(a, button), [data-shell-tabbar] :is(a, button)"),
          control => control.getBoundingClientRect().toJSON()).filter(rect => rect.width && rect.height),
        tabs: box('[role="tablist"][aria-label="Home lists"]'),
        balance: box("[data-header-balance]"),
        balanceFormat: visible("[data-header-balance]")?.textContent?.replace(/\d/g, "#") ?? "",
        // The phone bar has a single portfolio slot in the account group. A visitor has "Sign in" there.
        wallet: box('[data-shell-topbar] [data-header-account] > span > [aria-hidden="true"]')
          ?? box('[data-shell-topbar] [data-header-account]:not([data-header-account^="guest"]) > :last-child')
          ?? box("[data-header-wallet]"),
        profile: box("[data-header-profile]"),
        photo: visible("[data-header-profile] img")?.getAttribute("src") ?? null,
        signIn,
        state: visible("[data-header-account]")?.getAttribute("data-header-account") ?? null,
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
      });
    }
    requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
}

async function framesOf(page: Page): Promise<Frame[]> {
  return page.evaluate(() => Reflect.get(window, "__headerFrames") ?? []);
}

function assertBox(actual: Box | null, expected: Box | null, description: string) {
  assert.ok(actual && expected, `${description}: both boxes must exist`);
  for (const key of ["x", "y", "width", "height"] as const) {
    assert.ok(Math.abs(actual[key] - expected[key]) <= 1, `${description} ${key}: ${actual[key]} vs ${expected[key]}`);
  }
}

/** A phone's Sign in and Retry are drawn 32px tall in the 44px portfolio's place: same width, same middle, and no third height. */
function assertSlot(actual: Box | null, expected: Box | null, description: string) {
  assert.ok(actual && expected, `${description}: both boxes must exist`);
  assert.ok([32, 44].some((height) => Math.abs(actual.height - height) < 1), `${description}: ${actual.height}px tall`);
  assertBox({ ...actual, y: actual.y + actual.height / 2, height: 0 }, { ...expected, y: expected.y + expected.height / 2, height: 0 }, description);
}

function assertHomeControls(frames: Frame[], settled: Frame, desktop: boolean) {
  assert.equal(settled.navigation.length, desktop ? 7 : 5);
  assert.ok(frames.some(frame => frame.tabs));
  for (const frame of frames) {
    assertBox(frame.header, settled.header, "Home header");
    assertBox(frame.account, settled.account, "Account group");
    if (desktop) assertBox(frame.bell, settled.bell, "Signals");
    // The tabs arrive with the board, after the shell can already be visible.
    if (frame.tabs) assertBox(frame.tabs, settled.tabs, "Home lists");
    assert.equal(frame.navigation.length, settled.navigation.length);
    frame.navigation.forEach((box, i) => assertBox(box, settled.navigation[i]!, `Navigation control ${i + 1}`));
  }
}

// A wider amount grows to the left. The edge beside the address must stay fixed.
function assertBalanceAnchor(actual: Box | null, expected: Box | null) {
  assert.ok(actual && expected);
  assert.equal(actual.y, expected.y);
  assert.equal(actual.height, expected.height);
  assert.equal(actual.x + actual.width, expected.x + expected.width);
}

function assertStable(frames: Frame[], settled: Frame, { signedInReload = false } = {}) {
  assert.ok(frames.length > 1, "captured intermediate frames");
  const balances = new Map<string, Box>();
  for (const frame of frames) {
    assertBox(frame.launch, settled.launch, `Launch (${frame.state})`);
    assert.ok(frame.content <= frame.viewport + 1, "the viewport does not overflow");
    if (frame.state === "loading" || frame.state === "signed-in") {
      if (settled.balance) {
        assertBalanceAnchor(frame.balance, settled.balance);
        assert.ok(frame.balance);
        const previous = balances.get(frame.balanceFormat);
        if (previous) assertBox(frame.balance, previous, "Same balance format");
        else balances.set(frame.balanceFormat, frame.balance);
      }
      assertBox(frame.wallet, settled.wallet, `Wallet (${frame.state})`);
      assertBox(frame.profile, settled.profile, `Profile (${frame.state})`);
    }
    if (signedInReload) assert.equal(frame.signIn, false, "Sign in flashed during a signed-in reload");
  }
}

for (const frame of ["desktop", "phone"] as const) {
  test(frame + ": Home keeps Launch visible while its streamed board is still hidden", async (t) => {
    const { page, context } = await openHome(t, { frame });
    await context.addInitScript(() => {
      const supported = CSS.supports.bind(CSS);
      CSS.supports = (feature: string, value?: string) =>
        value === undefined ? feature !== "selector(:has(*))" && supported(feature) : supported(feature, value);
    });
    await page.reload({ waitUntil: "load" });
    await page.locator('[data-home-board="ready"]').waitFor({ state: "attached" });
    const boardSelector = frame === "desktop" ? "[data-desktop-home]" : "[data-phone-home]";
    // On a computer Launch stands in the header, which never streams.
    const launchSelector = frame === "desktop" ? "header.bar [data-header-launch]" : boardSelector + " [data-header-launch]";
    const boardLaunch = page.locator(launchSelector);
    await boardLaunch.waitFor();
    const settled = await boardLaunch.boundingBox();
    const accountBox = await page.locator("[data-header-account]:visible").boundingBox();
    const states = await page.evaluate(async ({ boardSelector: selector, launchSelector }) => {
      const board = document.querySelector(selector);
      const launch = document.querySelector(launchSelector);
      if (!board || !launch) throw new Error("Missing the Home board or its Launch control");
      const sample = async (target: Element, placeholder: Node, stage: () => void) => {
        stage();
        try {
          await new Promise<void>((resolve) => queueMicrotask(resolve));
          const visible = (query: string) => Array.from(document.querySelectorAll(query))
            .filter((element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible");
          const boxes = visible("[data-header-launch]").map((element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x, y, width, height };
          });
          return { boxes, accounts: visible("[data-header-account]").map(el => el.getBoundingClientRect().toJSON()), legacyReady: Boolean(document.querySelector('[data-home-board="ready"]')) };
        } finally {
          placeholder.parentNode?.replaceChild(target, placeholder);
        }
      };
      const payload = document.createElement("div");
      payload.hidden = true;
      const hidden = await sample(board, payload, () => {
        board.before(payload);
        payload.append(board);
      });
      if (selector === "[data-desktop-home]") return { hidden };
      const placeholder = document.createComment("The rest of the board is still streaming");
      const partial = await sample(launch, placeholder, () => launch.replaceWith(placeholder));
      return { hidden, partial };
    }, { boardSelector, launchSelector });
    for (const [phase, state] of Object.entries(states)) {
      assert.ok(state);
      assert.equal(state.legacyReady, false, "the older-browser handoff keeps the fallback");
      assert.equal(state.accounts.length, 1, "only one account group is visible");
      if (frame === "phone") assertSlot(state.accounts[0], accountBox, "Phone portfolio while Home streams");
      assert.equal(state.boxes.length, 1, "only one Launch is visible");
      assertBox(state.boxes[0], settled, "Launch while Home streams (" + phase + ")");
    }
  });
}

const signedIn = '[data-header-account="signed-in"]:visible';
const loading = '[data-header-account="loading"]:visible';
const signIn = '[data-header-sign-in]:visible';
const account = 'button[data-header-profile]:visible';
const profilePhoto = (page: Page) => page.locator(`[data-header-profile]:visible img[src="${HEADER_AVATAR}"]`).first();

async function escapeTo(page: Page, opener: Locator) {
  await page.keyboard.press("Escape");
  await opener.and(page.locator(":focus-visible")).waitFor();
}

async function nextPaint(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function settledFrame(page: Page) {
  await page.locator(signedIn).waitFor({ timeout: 30_000 });
  await nextPaint(page);
  const settled = (await framesOf(page)).at(-1);
  assert.ok(settled);
  return settled;
}

function assertSignedInSlots(frame: "desktop" | "phone", settled: Frame) {
  const { launch, wallet, profile } = settled;
  assert.ok(launch && wallet && profile);
  if (frame === "phone") {
    for (const control of [launch, wallet, profile]) {
      assert.ok(control.width >= 44 && control.height >= 44, "the phone controls retain their touch targets");
    }
    return;
  }
  // The trading dock keeps Launch below the workspace on all routes.
  assert.equal(launch.height, 36);
  assert.ok(launch.width >= 96);
  assert.ok(launch.y > wallet.y + wallet.height);
  const { balance } = settled;
  assert.ok(balance);
  for (const control of [balance, wallet]) {
    assert.equal(control.height, 36);
    assert.equal(control.y, wallet.y);
  }
  assert.equal(wallet.x - balance.x - balance.width, 8);
  assertBox(profile, wallet, "One desktop account button");
}

async function holdRequest(page: Page, path: string, method: string) {
  const waiting = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  let held = false;
  const pause = async (route: Route) => {
    if (held || route.request().method() !== method) return route.fallback();
    held = true;
    waiting.resolve();
    await finish.promise;
    await route.fallback();
  };
  await page.route(path, pause);
  return {
    waiting: () => assertRequest(waiting.promise, method, path),
    allow: async () => {
      finish.resolve();
      await page.unroute(path, pause);
    },
  };
}

async function assertRequest(request: Promise<void>, method: string, path: string) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([request, new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error(`No ${method} ${path} request`)), 15_000);
    })]);
  } finally {
    clearTimeout(timeout);
  }
}

for (const frame of ["desktop", "phone"] as const) {
  for (const path of ["/", "/launch"]) {
    test(`${frame} ${path}: the header holds its slots through wallet session reloads`, async (t) => {
      const { context, page } = await openHome(t, { frame, path, signedIn: true, reducedMotion: true });
      await context.addInitScript(recordHeader);
      await page.evaluate(recordHeader);
      const settled = await settledFrame(page);
      assertSignedInSlots(frame, settled);

      const cdp = await context.newCDPSession(page);
      try {
        for (const bypassCache of [false, true]) {
          const me = await holdRequest(page, "**/api/social/me", "GET");
          try {
            if (bypassCache) {
              await cdp.send("Network.enable");
              await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
              await cdp.send("Network.emulateNetworkConditions", {
                offline: false, latency: 110, downloadThroughput: 750_000, uploadThroughput: 250_000,
              });
            }
            await cdp.send("Page.reload", { ignoreCache: bypassCache });
            await page.locator(loading).waitFor();
            await me.waiting();
            if (process.env.E2E_HEADER_SIGN_IN === "1") {
              await profilePhoto(page).waitFor();
              assert.equal(await page.locator(signIn).count(), 0, "the verified profile paints before the browser account read");
              const trigger = page.locator(account);
              if (frame === "phone") assert.equal(await trigger.isDisabled(), true);
              else assert.equal(await trigger.count(), 0);
            }
            await nextPaint(page);
          } finally {
            await me.allow();
          }
          await settledFrame(page);
          const frames = await framesOf(page);
          assert.ok(frames.some((sample) => sample.state === "loading"));
          assertStable(frames, settled, { signedInReload: true });
          if (path === "/") assertHomeControls(frames, settled, frame === "desktop");
        }
      } finally {
        await cdp.detach();
      }
    });
  }
}

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame} Home: first sign-in keeps the header stable and paints the profile with the verified wallet`, {
    skip: process.env.E2E_HEADER_SIGN_IN !== "1",
  }, async (t) => {
    const hasCard = frame === "phone";
    const { context, page, wallet } = await openHome(t, { frame, reducedMotion: true });
    const guest = page.locator(signIn);
    await guest.waitFor();
    assert.equal((await context.cookies()).some((cookie) => cookie.name === "__Host-blast_wallet"), false);
    await page.evaluate(recordHeader);
    await nextPaint(page);
    const original = (await framesOf(page)).at(-1);
    assert.ok(original?.signIn && !original.wallet, "starts as a visitor with no active wallet");

    await guest.click();
    const sheet = page.getByRole("dialog", { name: "Join Blast" });
    wallet.autoApprovePersonalMessages = false;
    await sheet.getByRole("button", { name: /Sign in with E2E Wallet/i }).press("Enter");
    assert.equal((await wallet.next()).kind, "signPersonalMessage");

    const portrait = new URL("/e2e-profile-photo.png", page.url());
    portrait.protocol = "https:";
    const releasePhoto = Promise.withResolvers<void>();
    await page.route(portrait.href, async (route) => {
      await releasePhoto.promise;
      await route.fulfill({ contentType: "image/png", body: Buffer.from(HEADER_AVATAR.split(",")[1]!, "base64") });
    });
    await page.route("**/api/social/me", (route) => route.fulfill({
      json: { account: {
        ...viewerAccount(),
        ...(hasCard ? {} : { callsign: "new_trader", onboarding: { shown: false, completed: false } }),
        avatar_url: portrait.href,
      } },
    }), { times: 1 });
    const me = await holdRequest(page, "**/api/social/me", "GET");
    try {
      await wallet.approve();
      await me.waiting();
      await page.locator('[data-header-account="guest-pending"]:visible').waitFor();
      assert.equal(await guest.isEnabled(), false);
      if (frame === "phone") {
        const bounds = await guest.boundingBox();
        assert.ok(bounds);
        const appearance = () => guest.evaluate((control) => {
          const { backgroundColor, opacity, transform } = getComputedStyle(control);
          return { backgroundColor, opacity, transform };
        });
        const rest = await appearance();
        await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
        await page.mouse.down();
        try {
          await nextPaint(page);
          assert.ok(await guest.evaluate((control) => control.matches(":active")), "Sign in receives the press while pending");
          assert.deepEqual(await appearance(), rest, "the pending Sign in control does not respond to a press");
        } finally {
          await page.mouse.up();
        }
      }
      assert.equal(await page.locator("[data-header-profile]:visible img").count(), 0, "private identity is absent while the read is pending");
      await nextPaint(page);
    } finally {
      await me.allow();
    }

    const profile = page.locator(account);
    const face = hasCard ? profile.locator("[data-card-edition]") : profile;
    const photo = face.locator(`img[src="${portrait.href}"]`);
    const settled = await settledFrame(page);
    try {
      await photo.and(page.locator("[data-photo-pending]")).waitFor();
      await photo.locator("xpath=preceding-sibling::span[@aria-hidden]").waitFor();
      assert.equal(await photo.evaluate((image: HTMLImageElement) => image.naturalWidth), 0);
    } finally {
      releasePhoto.resolve();
    }
    await photo.and(page.locator(":not([data-photo-pending])")).waitFor();
    assert.ok(await photo.evaluate((image: HTMLImageElement) => image.naturalWidth > 0));
    await nextPaint(page);
    const frames = await framesOf(page);
    assertBox(settled.launch, original.launch, "Launch after first sign-in");
    assertStable(frames, settled);
    const first = frames.find((sample) => sample.state === "signed-in");
    assert.ok(first?.wallet && first.profile, "both signed-in controls appear together");
    assert.equal(first.signIn, false);
    assert.equal(first.photo, portrait.href, "the first signed-in frame uses the verified photograph source");
    assert.ok(frames.every((sample) => sample.state !== "guest-pending" || sample.signIn));
  });
}

test("Launch: an account read failure leaves the header aligned and retryable", async (t) => {
  const { context, page } = await openHome(t, { frame: "desktop", path: "/launch", signedIn: true, reducedMotion: true });
  await context.addInitScript(recordHeader);
  await page.evaluate(recordHeader);
  const settled = await settledFrame(page);
  await page.route("**/api/social/me", (route) => route.fulfill({
    status: 503,
    json: { error: { code: "service_unavailable" } },
  }), { times: 1 });
  await page.reload({ waitUntil: "domcontentloaded" });
  const retry = page.getByRole("button", { name: "Try again: your account" });
  await retry.waitFor();
  await page.locator('[data-header-wallet][role="status"][data-diagnostic*="Code: service_unavailable"]').filter({ hasText: "Account couldn’t load" }).waitFor();
  await nextPaint(page);
  assertStable(await framesOf(page), settled, { signedInReload: true });
  await retry.click();
  await page.getByRole("button", { name: /^Account, active wallet:/ }).waitFor();
  await nextPaint(page);
  assertStable(await framesOf(page), settled, { signedInReload: true });
});

test("Signals: Retry and the phone portfolio share one slot", async (t) => {
  const { page } = await openHome(t, { frame: "phone", path: "/notifications", signedIn: true, reducedMotion: true });
  const portfolio = page.getByRole("button", { name: /^Portfolio/ }).filter({ visible: true }).first();
  await portfolio.waitFor();
  const settled = await portfolio.boundingBox();
  await page.route("**/api/social/me", (route) => route.fulfill({
    status: 503,
    json: { error: { code: "service_unavailable" } },
  }), { times: 1 });
  await page.reload({ waitUntil: "domcontentloaded" });
  const retry = page.getByRole("button", { name: "Try again: your account" });
  await retry.waitFor();
  assertSlot(await retry.boundingBox(), settled, "Retry account");
  await retry.click();
  await portfolio.waitFor();
  assertBox(await portfolio.boundingBox(), settled, "Portfolio after retry");
});

test("Home: keyboard menus restore focus and a long wallet label stays in its slot", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", path: "/", signedIn: true, reducedMotion: true });
  await page.evaluate(recordHeader);
  const settled = await settledFrame(page);
  const rail = page.locator("[data-shell-rail]:visible");
  const railBox = await rail.boundingBox();
  assert.equal(railBox?.width, 64);
  const offCentre = await rail.locator(":is(a, button):has(> svg:only-child)").evaluateAll((controls) => controls.map((control) => {
    const box = control.getBoundingClientRect();
    const icon = control.querySelector("svg")!.getBoundingClientRect();
    return Math.abs(icon.x + icon.width / 2 - box.x - box.width / 2);
  }));
  assert.ok(offCentre.length >= 4 && Math.max(...offCentre) < 0.5, `rail icons sit ${offCentre.join(", ")} px off the middle of their buttons`);
  const launch = page.locator("[data-header-launch]:visible");
  const home = rail.getByRole("link", { name: "Home", exact: true });
  await home.hover();
  await nextPaint(page);
  assertBox(await rail.boundingBox(), railBox, "Rail on hover");
  await launch.hover();
  await nextPaint(page);
  assertBox(await launch.boundingBox(), settled.launch, "Launch on hover");
  await page.keyboard.press("Tab");
  await home.focus();
  await nextPaint(page);
  assertBox(await rail.boundingBox(), railBox, "Rail on keyboard focus");
  await launch.focus();
  assertBox(await launch.boundingBox(), settled.launch, "Launch on keyboard focus");

  const wallet = page.locator("button[data-header-wallet]:visible");
  await wallet.and(page.locator(account)).waitFor();
  assert.equal(await wallet.and(page.locator(account)).count(), 1);
  await wallet.press("Enter");
  const menu = page.getByRole("menu", { name: "Account", exact: true });
  await menu.getByRole("menuitemradio", { checked: true }).and(page.locator(":focus")).waitFor();
  assert.equal(await menu.getByRole("menuitem", { name: /^Switch wallet/ }).count(), 0);
  await page.keyboard.press("ArrowDown");
  await menu.getByRole("menuitem", { name: /^Copy .* address/ }).and(page.locator(":focus")).waitFor();
  await escapeTo(page, wallet);
  await wallet.locator("[data-ui-leading]").click();
  await menu.getByRole("menuitemradio", { checked: true }).waitFor();
  await escapeTo(page, wallet);

  const label = wallet.locator("[data-ui-label] > span").first();
  assert.ok(await label.evaluate((node) => node.scrollWidth <= node.clientWidth), "the shortened wallet address fits");
  await label.evaluate((node) => { node.textContent = "longwalletlabel".repeat(12) + ".sui"; });
  assertBox(await wallet.boundingBox(), settled.wallet, "Wallet with an unbroken label");
  assert.ok(await label.evaluate((node) => node.scrollWidth > node.clientWidth));
});

function combinedSummary(url: URL) {
  return url.pathname === "/api/social/me/portfolio" && url.searchParams.get("view") === "summary" && !url.searchParams.has("wallet");
}

test("Launch keeps the selected wallet when switching to the phone header", async (t) => {
  const { page } = await openHome(t, { frame: "desktop", signedIn: true });
  let summaries = 0;
  page.on("request", (request) => {
    if (combinedSummary(new URL(request.url()))) summaries += 1;
  });
  await page.goto("/launch", { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.locator("button[data-header-wallet]:visible").waitFor({ timeout: 30_000 });
  assert.equal(summaries, 0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("[data-header-launch]:visible > span.tab-ln-c").waitFor({ timeout: 30_000 });
  const bar = page.locator("header[data-shell-topbar]:visible");
  await page.locator("[data-shell-strip] [data-home-live-trade]").waitFor();
  await bar.getByRole("button", { name: /^Portfolio/ }).waitFor();
  assert.equal(await bar.locator("[data-header-wallet]").count(), 0, "wallet switching lives in Profile, as on Home");
  assert.equal(summaries, 0, "the phone frame also reads only the selected wallet");
});

for (const frame of ["desktop", "phone"] as const) {
  test(frame + ": Home: the account menu opens the verified profile and returns without a reload", async (t) => {
    const home = await openHome(t, { frame, signedIn: true });
    const { page } = home;
    const link = page.locator(`a[href="/@${VIEWER.callsign}"][aria-label^="Your profile,"]:visible`).filter({ hasText: "@" + VIEWER.callsign });
    assert.equal(await link.count(), 0, "the closed menu keeps the profile link off the board");
    await home.row("MOON").waitFor();
    if (frame === "phone") {
      // A small scroll keeps the destination in the viewport, but under the sticky bar.
      await page.evaluate(() => window.scrollTo({ top: 48, behavior: "instant" }));
      assert.ok(await page.evaluate(() => window.scrollY > 0), "the board starts scrolled");
    }
    await page.locator(account + ":enabled").waitFor({ timeout: 30_000 });
    const tile = page.locator("[data-header-launch]:visible > span.tab-ln-c");
    const launchBox = frame === "phone" ? await tile.boundingBox() : null;
    const faceBox = frame === "phone" ? await page.locator(account + " > span:first-child").boundingBox() : null;
    const documents: string[] = [];
    let combinedSummaries = 0;
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents.push(request.url());
      if (combinedSummary(new URL(request.url()))) combinedSummaries += 1;
    });
    const pnlReads: string[] = [];
    const walletPnl = "/api/social/me/pnl?markets=live&wallet=" + VIEWER.address;
    const portfolioPnl = "/api/social/me/pnl?markets=live&card=portfolio";
    const multipleWallets = viewerAccount().wallets.length > 1;
    const warmPnl = multipleWallets ? portfolioPnl : walletPnl;
    await page.route((url) => url.pathname === "/api/social/me/pnl", async (route) => {
      const url = new URL(route.request().url());
      pnlReads.push(url.pathname + url.search);
      const scope = url.searchParams.has("card") ? { card: "portfolio" } : { wallet: VIEWER.address };
      await route.fulfill({ json: { ...PROFILE_PNL, ...scope } });
    });
    // Hold the destination so a request started only on profile mount cannot pass.
    const release = Promise.withResolvers<void>();
    await page.route((url) => url.pathname === `/@${VIEWER.callsign}`, async (route) => {
      await release.promise;
      await route.continue();
    });
    try {
      const positions = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === "/api/social/me/presales" && url.searchParams.get("view") === "positions";
      }, { timeout: 30_000 });
      const [response] = await Promise.all([positions, page.locator(account).click({ timeout: 30_000 })]);
      assert.equal(response.status(), 200, "the menu starts the owner's profile read before navigation");
      assert.deepEqual(pnlReads, [], "opening a menu alone does not fetch private PnL");
      await Promise.all([page.waitForRequest((request) => request.url().endsWith(warmPnl)), link.click()]);
    } finally {
      release.resolve();
    }
    await page.getByRole("button", { name: "Edit profile" }).waitFor({ timeout: 30_000 });
    assert.equal(new URL(page.url()).pathname, `/@${VIEWER.callsign}`);
    await page.getByText("Realized −$130.00", { exact: true }).first().waitFor({ timeout: 30_000 });
    assert.deepEqual(pnlReads, multipleWallets ? [portfolioPnl, walletPnl] : [walletPnl], "Profile reuses the warm read and verifies the selected wallet once");
    if (frame === "phone") {
      const header = await page.locator("[data-shell-topbar]:visible").boundingBox();
      const title = await page.getByRole("heading", { level: 1, name: VIEWER.displayName }).boundingBox();
      assert.ok(header && title && title.y >= header.y + header.height, "Profile title clears the sticky header");
      assertBox(await tile.boundingBox(), launchBox, "Launch tile on Profile");
      assertBox(await page.locator(account + " > span:first-child").boundingBox(), faceBox, "Account face on Profile");
    }
    await page.getByRole("link", { name: "Home", exact: true }).click();
    await home.row("MOON").waitFor();
    assert.equal(new URL(page.url()).pathname, "/");
    assert.deepEqual(documents, [], "neither journey requests a new document");
    assert.equal(combinedSummaries, 0, "Profile and Home share the selected wallet on both layouts");
  });
}

async function signOutFromPhoneSettings(page: Page) {
  const returnTo = page.url();
  await page.getByRole("button", { name: /^Your profile/ }).tap({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Settings", exact: true }).tap();
  const logOut = page.getByRole("button", { name: /^Log out @/ });
  await logOut.click();
  await logOut.waitFor({ state: "hidden" });
  await page.goto(returnTo, { waitUntil: "domcontentloaded" });
}

for (const { path, frame } of [
  { path: "/", frame: "desktop" },
  { path: "/launch", frame: "desktop" },
  { path: "/launch", frame: "phone" },
  { path: "/", frame: "phone" },
] as const) {
  test(`${frame} ${path}: the header holds its position for wallet sign-out and sign-in`, { skip: process.env.E2E_HEADER_SIGN_IN !== "1" }, async (t) => {
    // Mobile signs out through Settings. Its header still owns sign-in.
    const canLogOutHere = frame === "desktop";
    const { context, page, wallet } = await openHome(t, { frame, path, signedIn: true, reducedMotion: true });
    await context.addInitScript(recordHeader);
    await page.evaluate(recordHeader);
    const original = await settledFrame(page);
    if (canLogOutHere) {
      const logOut = async () => {
        await page.locator(account).click();
        await page.getByRole("menuitem", { name: "Log out" }).click();
      };
      const sessionPath = "**/api/social/sign-in/session";
      if (path === "/launch" && frame === "desktop") {
        await page.route(sessionPath, (route) => route.fulfill({ status: 500, json: { error: { code: "service_unavailable" } } }), { times: 1 });
        await logOut();
        await page.getByText(/Sign-out did not finish/i).waitFor();
        await settledFrame(page);
      }
      const logout = await holdRequest(page, sessionPath, "DELETE");
      try {
        await logOut();
        await logout.waiting();
        await page.locator(loading).waitFor();
        assert.equal(await profilePhoto(page).count(), 0, "the profile preview clears as sign-out begins");
        await nextPaint(page);
      } finally {
        await logout.allow();
      }
    } else {
      await signOutFromPhoneSettings(page);
    }
    await page.locator(signIn).waitFor();
    assert.equal(await page.locator("[data-header-wallet]:visible").count(), 0, "the signed-out header has no fake wallet");

    await page.locator(signIn).click();
    const sheet = page.getByRole("dialog", { name: "Join Blast" });
    wallet.autoApprovePersonalMessages = false;
    await sheet.getByRole("button", { name: /Sign in with E2E Wallet/i }).press("Enter");
    assert.equal((await wallet.next()).kind, "signPersonalMessage");
    const proof = await holdRequest(page, "**/api/social/sign-in/session", "POST");
    const me = await holdRequest(page, "**/api/social/me", "GET");
    try {
      await wallet.approve();
      await proof.waiting();
      await page.locator(signIn).waitFor();
      await nextPaint(page);
    } finally {
      await proof.allow();
    }
    try {
      await me.waiting();
      await page.locator('[data-header-account="guest-pending"]:visible').waitFor();
      await page.locator(signIn).waitFor();
      await nextPaint(page);
    } finally {
      await me.allow();
    }
    await settledFrame(page);
    const frames = await framesOf(page);
    assert.ok(frames.some((sample) => sample.state === "guest" && sample.signIn));
    assertStable(frames, original);
  });
}

test("phone Home: the profile menu opens wallet sign-in after signing out", {
  skip: process.env.E2E_HEADER_SIGN_IN !== "1",
}, async (t) => {
  const { page } = await openHome(t, { frame: "phone", signedIn: true, reducedMotion: true });
  await signOutFromPhoneSettings(page);
  const homeUrl = page.url();
  await page.getByRole("navigation", { name: "Main", exact: true })
    .getByRole("button", { name: "Profile menu", exact: true }).tap();
  await page.getByRole("menuitem", { name: "Sign in", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Join Blast" });
  await sheet.getByRole("button", { name: /Sign in with E2E Wallet/i }).waitFor();
  assert.equal(await page.getByRole("menu", { name: "Profile menu" }).count(), 0);
  assert.equal(page.url(), homeUrl);
});

for (const frame of ["desktop", "phone"] as const) {
  for (const path of ["/", "/launch"]) {
    test(`${frame} ${path}: cancel a pending wallet sign-in without changing the guest header`, { skip: process.env.E2E_HEADER_SIGN_IN !== "1" }, async (t) => {
      const { context, page, wallet } = await openHome(t, { frame, path, reducedMotion: true });
      await page.evaluate(recordHeader);
      const guest = page.locator(signIn);
      await guest.waitFor();
      await nextPaint(page);
      const settled = (await framesOf(page)).at(-1);
      assert.ok(settled?.signIn);
      await guest.click();
      const sheet = page.getByRole("dialog", { name: "Join Blast" });
      wallet.autoApprovePersonalMessages = false;
      await sheet.getByRole("button", { name: /Sign in with E2E Wallet/i }).press("Enter");
      assert.equal((await wallet.next()).kind, "signPersonalMessage");
      await nextPaint(page);
      if (frame === "desktop") await page.keyboard.press("Escape");
      else await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await sheet.waitFor({ state: "hidden" });
      await wallet.reject();
      await guest.waitFor();
      assert.equal((await context.cookies()).some((cookie) => cookie.name === "__Host-blast_wallet"), false);
      await nextPaint(page);
      const frames = (await framesOf(page)).filter((sample) => sample.state === "guest");
      assert.ok(frames.every((sample) => sample.signIn && !sample.wallet));
      assertStable(frames, settled);
    });
  }
}

const token = `Bearer ${ALTERNATE_TOKEN}`;
/** "$563\n+<1%" as [563, "+<1%"]. */
const figures = (label: string) => [Number(/\$([\d,]+)/.exec(label)?.[1]?.replaceAll(",", "")), label.slice(label.search(/[+−]/))] as const;

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame} Home: the balance that came with the page shows before the sign-in service starts, and nothing moves`, {
    skip: process.env.E2E_HEADER_SIGN_IN !== "1",
  }, async (t) => {
    const { context, page } = await openHome(t, {
      frame, reducedMotion: true, cookies: { "privy-token": ALTERNATE_TOKEN, [ALTERNATE_COOKIE]: "1", [PRIVY_HOLD]: "1" },
    });
    await context.addInitScript(recordHeader);
    page.setDefaultTimeout(30_000);
    const summaries: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/social/me/portfolio" && url.searchParams.get("view") === "summary") summaries.push(url.search);
    });
    await page.reload({ waitUntil: "commit" });
    await page.locator(loading).waitFor();
    const balance = page.locator("header:visible").getByRole("button", { name: /^Portfolio \$/ });
    await balance.waitFor();
    const served = await balance.innerText();
    const box = await balance.boundingBox();
    const drawer = page.locator("#pf-sheet, #wl-sheet");
    await balance.click();
    await nextPaint(page);
    assert.equal(await drawer.count(), 0, "nothing to open until the account is confirmed");
    assert.equal(await page.locator(loading).count(), 1);

    await page.evaluate((name) => window.dispatchEvent(new Event(name)), PRIVY_HOLD);
    await drawer.waitFor();
    await page.waitForFunction(() => document.activeElement?.closest("#pf-sheet, #wl-sheet") != null);
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    const settled = await settledFrame(page);
    // The open wallet prices each coin from the board, which the stub rounds: the last dollar may differ.
    const [before, after] = [figures(served), figures(await balance.innerText())];
    assert.ok(Math.abs(after[0] - before[0]) <= 1, `${served} became ${after[0]}`);
    assert.equal(after[1], before[1]);
    assertBox(await balance.boundingBox(), box, "Balance");
    assertStable(await framesOf(page), settled, { signedInReload: true });
    assert.deepEqual(summaries, [], "the page's own read is not asked for again");
  });
}

for (const count of [2, 4]) {
  test(`desktop: a hard refresh waits for the active wallet and reveals ${count} wallets without reopening Account`, {
    skip: process.env.E2E_HEADER_SIGN_IN !== "1",
  }, async (t) => {
    const { page, context } = await openHome(t, {
      frame: "desktop", signedIn: true, reducedMotion: true,
      cookies: { "privy-session": "e2e", [ALTERNATE_COOKIE]: "1", blast_active_account: "wallet" },
    });
    const owner = viewerAccount();
    const extra = ["c", "d"].slice(0, count - 2).map(digit => ({
      address: "0x" + digit.repeat(64), kind: "slush", linked_at_ms: Date.now(),
    }));
    const identity = await holdRequest(page, "**/api/social/me/wallet?identity=1", "GET");
    const checking = Promise.withResolvers<void>();
    const complete = Promise.withResolvers<void>();
    await page.route("**/api/social/me", async route => {
      if ((await route.request().allHeaders()).authorization === token) {
        checking.resolve();
        await complete.promise;
      }
      await route.fulfill({ json: { account: { ...owner, wallets: [...owner.wallets, ...extra] } } });
    });
    const cdp = await context.newCDPSession(page);
    try {
      await cdp.send("Page.reload", { ignoreCache: true });
      await Promise.all([identity.waiting(), assertRequest(checking.promise, "GET", "linked account")]);
      await page.locator(signedIn).waitFor();
      const slot = page.locator('[data-header-wallet="loading"]:visible');
      const trigger = page.locator(account);
      const menu = page.getByRole("menu", { name: "Account" });
      await slot.click();
      assert.equal(await trigger.count(), 0);
      assert.equal(await menu.count(), 0);
      const box = await slot.boundingBox();
      await identity.allow();
      await trigger.press("Enter");
      assertBox(await trigger.boundingBox(), box, "Account trigger");
      const pending = menu.getByRole("status", { name: "Checking linked wallet" });
      await pending.waitFor();
      const active = menu.getByRole("menuitemradio", { checked: true }).and(page.locator(":focus"));
      await active.waitFor();
      assert.equal(await menu.getByRole("menuitemradio").count(), 1);
      const popup = await menu.elementHandle();
      const link = menu.getByRole("menuitem", { name: "Link a Sui wallet" });
      const position = await link.boundingBox();
      complete.resolve();
      await menu.getByRole("menuitemradio").nth(count - 1).waitFor();
      assert.equal(await pending.count(), 0);
      assert.ok(await popup?.evaluate(el => el.isConnected), "the original popup stays mounted");
      assert.equal(await active.count(), 1);
      if (count === 2) assertBox(await link.boundingBox(), position, "Link a Sui wallet");
      else await menu.getByRole("menuitem", { name: /^Switch wallet/, expanded: true }).waitFor();
      await escapeTo(page, trigger);
      if (count === 4) {
        await menu.waitFor({ state: "hidden" });
        await trigger.press("Enter");
        await menu.getByRole("menuitem", { name: /^Switch wallet/, expanded: false }).waitFor();
      }
    } finally {
      complete.resolve();
      await identity.allow();
      await cdp.detach();
    }
  });
}

async function alternateBalances(route: Route) {
  const url = new URL(route.request().url());
  if (url.searchParams.get("wallet") !== ALTERNATE_ADDRESS) return route.fallback();
  const response = await fetch(new URL(url.pathname + url.search, STUB_URL), {
    headers: { cookie: `__Host-blast_wallet=${VIEWER.sessionToken}` },
  });
  const data = await response.json();
  data.balances.sui = { atoms: "500000000", usd: "1.60" };
  data.balances.usdc = { atoms: "0", usd: "0.00" };
  return route.fulfill({ status: response.status, json: data });
}

for (const frame of ["desktop", "phone"] as const) {
  for (const path of ["/", "/launch"]) {
    test(`${frame} ${path}: switch wallets in both directions and retain the selection after failure`, { skip: process.env.E2E_HEADER_SIGN_IN !== "1" }, async (t) => {
      const { page, context, wallet } = await openHome(t, {
        frame, path, signedIn: true, reducedMotion: true,
        cookies: { "privy-session": "e2e", [ALTERNATE_COOKIE]: "1", blast_active_account: "wallet" },
      });
      await page.route("**/api/social/me/portfolio?*", alternateBalances);
      const directAddress = wallet.address;
      const direct = viewerAccount();
      const alternate = socialMeResponseSchema.parse({ account: direct });
      let holdAccount: Promise<void> | undefined;
      await page.route("**/api/social/me", async (route) => {
        await holdAccount;
        if ((await route.request().allHeaders()).authorization !== token) return route.fallback();
        await route.fulfill({ json: alternate });
      });
      const identity = "**/api/social/me/wallet?identity=1";
      const OK = { address: ALTERNATE_ADDRESS, signer: "privy", fee: "sponsored", coins: null, as_of_ms: Date.now() };
      await page.route(identity, async (route) => {
        if ((await route.request().allHeaders()).authorization !== token) return route.fallback();
        await route.fulfill({ json: OK });
      });
      await context.addInitScript(recordHeader);
      await page.evaluate(recordHeader);
      const initial = await settledFrame(page);
      const walletTrigger = page.locator("button[data-header-wallet]:visible");
      const profile = page.locator(account);
      async function openChoices() {
        await walletTrigger.waitFor({ timeout: 30_000 });
        await walletTrigger.click();
      }
      async function verifySelection(target: "privy" | "wallet") {
        const callsign = VIEWER.callsign;
        const address = target === "privy" ? ALTERNATE_ADDRESS : directAddress;
        await walletTrigger.and(page.locator(`[title="${address}"]`)).waitFor();
        if (target === "privy") {
          await walletTrigger.and(page.getByRole("button", { name: frame === "desktop" ? `Account, active wallet: ${ALTERNATE_NAME}` : `Wallets, active: ${ALTERNATE_NAME}` })).waitFor();
          await nextPaint(page);
          assertStable(await framesOf(page), initial, { signedInReload: true });
        }
        await profile.click();
        await assertMenuIdentity(page.getByRole("menu"), callsign);
        await page.locator(`a[href="/@${callsign}"]:visible`).first().waitFor();
        await page.keyboard.press("Escape");
      }
      async function switchWallet(target: "privy" | "wallet", result: "fail" | "mismatch" | "success") {
        await openChoices();
        const previousLabel = await walletTrigger.getAttribute("aria-label");
        const before = await settledFrame(page);
        const waiting = Promise.withResolvers<void>();
        const release = Promise.withResolvers<void>();
        let checks = 0;
        const resumeAccount = Promise.withResolvers<void>();
        const address = target === "privy" ? ALTERNATE_ADDRESS : directAddress;
        let summaries = 0;
        const targetSummary = (request: Request) => {
          const url = new URL(request.url());
          return url.pathname === "/api/social/me/portfolio" && url.searchParams.get("view") === "summary"
            && url.searchParams.get("wallet") === address;
        };
        const record = (request: Request) => { if (targetSummary(request)) summaries++; };
        page.on("request", record);
        const pause = async (route: Route) => {
          const bearer = (await route.request().allHeaders()).authorization;
          if ((bearer === token) !== (target === "privy")) return route.fallback();
          if (++checks > 1) return route.fallback();
          waiting.resolve();
          await release.promise;
          if (result === "mismatch") return route.fulfill({ json: { ...OK, address: directAddress } });
          if (result === "fail") {
            return route.fulfill({ status: 503, json: { error: { code: "service_unavailable" } } });
          }
          return route.fallback();
        };
        if (result === "success" && path === "/") holdAccount = resumeAccount.promise;
        const documentStart = await page.evaluate(() => performance.timeOrigin);
        const accountRead = result === "success"
          ? page.waitForResponse((response) => new URL(response.url()).pathname === "/api/social/me") : undefined;
        const summary = path === "/" ? page.waitForRequest(targetSummary, { timeout: 15_000 }) : undefined;
        async function finishSwitch() {
          release.resolve();
          if (holdAccount) {
            await nextPaint(page);
            assert.equal(await walletTrigger.count(), 0, "no controls while the account is unresolved");
            resumeAccount.resolve();
          }
          await accountRead;
          await settledFrame(page);
          assertStable(await framesOf(page), initial, { signedInReload: true });
          await verifySelection(target);
          if (frame === "desktop" && path === "/") {
            const balances = target === "privy" ? /SUI balance less than one, USDC balance 0/ : /SUI balance 140, USDC balance 25/;
            await page.getByRole("button", { name: balances }).waitFor();
          }
          assert.equal(checks, 1, "verified identity reused by the new viewer");
          if (summary) assert.equal(summaries, 1, "the verified header shares the early read");
          assert.equal(await page.evaluate(() => performance.timeOrigin), documentStart, "switch kept the same document");
        }
        async function clickAndCheckPreview() {
          const row = page.getByRole("menuitemradio").and(page.locator(`[title="${address}"]`));
          if (summary && result === "success" && target === "wallet") {
            if (frame === "desktop") await row.hover();
            else await row.focus();
            await summary;
            assert.equal(checks, 0, "intent only warms the summary");
          }
          await row.click();
          await assertRequest(waiting.promise, "GET", target);
          await nextPaint(page);
          const pendingWallet = page.locator('[data-header-wallet="loading"]:visible');
          assertBox(await pendingWallet.boundingBox(), before.wallet, "Wallet verifying");
          assert.equal(await pendingWallet.getAttribute("data-switch-address"), address);
          assert.ok((await pendingWallet.textContent())?.includes(shortAddress(address)));
          if (process.env.E2E_WALLET_BENCH === "1" && path === "/" && result === "success") {
            await page.screenshot({ path: `${process.env.E2E_STATE_DIR}/${frame}-${target}.png` });
          }
        }
        await page.route(identity, pause);
        try {
          if (frame === "phone") {
            assertBox(await walletTrigger.boundingBox(), initial.wallet, "Wallet with picker open");
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
          }
          await clickAndCheckPreview();
          assert.equal(await walletTrigger.count(), 0, "the previous wallet cannot be opened");
          assertBox(await page.locator("[data-header-profile]:visible").boundingBox(), before.profile, "Profile verifying");
          assert.equal(await page.locator(signIn).count(), 0);
          await page.getByLabel("Switching wallets", { exact: true }).or(page.getByText("Switching wallets", { exact: true })).first().waitFor({ state: "attached" });
          assertStable(await framesOf(page), initial, { signedInReload: true });
          if (frame === "desktop") {
            const money = page.locator("[data-header-money]");
            assert.equal(await money.locator("button, a, [tabindex]").count(), 0);
            assertBalanceAnchor(await money.locator('[data-header-balance="loading"]').boundingBox(), before.balance);
            await page.locator("body").press("p");
            assert.equal(await page.locator("#pf-sheet, #wal-sheet").count(), 0);
          }
          if (summary) {
            const request = await summary;
            assert.equal((await request.allHeaders()).authorization, target === "privy" ? token : undefined);
            assert.equal(summaries, 1, "one target read while identity is still held");
          }
          if (result !== "success") {
            release.resolve();
            await page.getByText(/Could not switch wallets\. Try again\./).first().waitFor();
            assert.equal(await walletTrigger.getAttribute("aria-label"), previousLabel);
            if (summary) assert.equal(summaries, 1, "a rejected choice does not retry the read");
            assertStable(await framesOf(page), initial, { signedInReload: true });
            await page.keyboard.press("Escape");
          } else {
            await finishSwitch();
          }
        } finally {
          release.resolve();
          resumeAccount.resolve();
          holdAccount = undefined;
          page.off("request", record);
          await page.unroute(identity, pause);
        }
      }
      await switchWallet("privy", "fail");
      if (frame === "desktop" && path === "/") await switchWallet("privy", "mismatch");
      await switchWallet("privy", "success");
      await switchWallet("wallet", "success");
    });
  }
}

// Run against the same stub and viewport before and after a switch change. Never use a real wallet.
test("benchmark wallet switching on Home", { skip: process.env.E2E_WALLET_BENCH !== "1" || process.env.E2E_HEADER_SIGN_IN !== "1" }, async (t) => {
  const { page, wallet } = await openHome(t, {
    frame: "desktop", path: "/", signedIn: true, reducedMotion: true,
    cookies: { "privy-session": "e2e", [ALTERNATE_COOKIE]: "1", blast_active_account: "wallet" },
  });
  const direct = viewerAccount();
  const alternate = socialMeResponseSchema.parse({ account: direct });
  const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const trigger = page.locator("button[data-header-wallet]:visible");
  await trigger.waitFor({ timeout: 60_000 });
  await page.route("**/api/social/me", async (route) => {
    await delay(300);
    if ((await route.request().allHeaders()).authorization !== token) return route.fallback();
    await route.fulfill({ json: alternate });
  });
  let identities = 0;
  let summaries = 0;
  await page.route("**/api/social/me/wallet?identity=1", async (route) => {
    identities++;
    await delay(350);
    if ((await route.request().allHeaders()).authorization !== token) return route.fallback();
    await route.fulfill({ json: { address: ALTERNATE_ADDRESS, signer: "privy", fee: "sponsored", coins: null, as_of_ms: Date.now() } });
  });
  await page.route("**/api/social/me/portfolio?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("view") === "summary" && params.has("wallet")) {
      summaries++;
      await delay(650);
    }
    await route.fallback();
  });
  for (let i = 0; i < 10; i++) {
    await trigger.click();
    const address = i % 2 ? wallet.address : ALTERNATE_ADDRESS;
    const row = page.getByRole("menuitemradio").and(page.locator(`[title="${address}"]`));
    await row.waitFor();
    identities = 0;
    summaries = 0;
    if (i % 4 < 2) {
      await row.hover();
      await delay(450);
    }
    await row.evaluate((node, target) => {
      node.addEventListener("click", () => {
        const start = performance.now();
        const sample = () => {
          const slot = document.querySelector<HTMLElement>("[data-header-money] [data-header-wallet]");
          const ready = slot?.tagName === "BUTTON" && slot.title === target;
          if (!performance.getEntriesByName("target").length && (slot?.dataset.switchAddress === target || ready)) {
            performance.measure("target", { start });
          }
          if (ready) performance.measure("usable", { start });
          else requestAnimationFrame(sample);
        };
        performance.clearMeasures("target");
        performance.clearMeasures("usable");
        requestAnimationFrame(sample);
      }, { once: true, capture: true });
    }, address);
    await row.click();
    await trigger.and(page.locator(`[title="${address}"]`)).waitFor({ timeout: 15_000 });
    await nextPaint(page);
    const times = await page.evaluate(() => ["target", "usable"].map((key) => Math.round(performance.getEntriesByName(key)[0]?.duration ?? -1)));
    assert.ok(times.every((ms) => ms >= 0));
    console.log("switch-sample", JSON.stringify({ i, hover: i % 4 < 2, times, identities, summaries }));
  }
  assert.equal(wallet.requests().length, 0);
});

for (const frame of ["desktop", "phone"] as const) {
  for (const selected of ["privy", "wallet"] as const) {
    test(`${frame}: ${selected} excludes a foreign wallet login`, { skip: process.env.E2E_HEADER_SIGN_IN !== "1" }, async (t) => {
      const { page, context, wallet } = await openHome(t, { frame, signedIn: true, reducedMotion: true,
        cookies: { "privy-session": "e2e", [ALTERNATE_COOKIE]: "1", blast_active_account: "wallet" } });
      await page.route("**/api/social/me/portfolio?*", alternateBalances);
      const direct = viewerAccount();
      await page.route("**/api/social/me", async route => {
        if ((await route.request().allHeaders()).authorization !== token) return route.fallback();
        await route.fulfill({ json: { account: { ...direct, account_id: "00000000-0000-4000-8000-000000000022",
          callsign: "other_trader", wallets: direct.wallets.filter(row => row.kind === "embedded") } } });
      });
      await page.route("**/api/social/me/wallet?identity=1", async route => {
        if ((await route.request().allHeaders()).authorization !== token) return route.fallback();
        await route.fulfill({ json: { address: ALTERNATE_ADDRESS, signer: "privy", fee: "sponsored", coins: null, as_of_ms: Date.now() } });
      });
      await context.addCookies([{ name: "blast_active_account", value: selected, url: page.url() }]);
      const checked = page.waitForResponse(async response => selected === "privy"
        ? response.request().method() === "DELETE" && response.url().endsWith("/api/social/sign-in/session") && response.ok()
        : new URL(response.url()).pathname === "/api/social/me" && (await response.request().allHeaders()).authorization === token,
      { timeout: 45_000 });
      await page.reload();
      await checked;
      if (selected === "privy") assert.equal((await context.cookies()).some(cookie => cookie.name === "__Host-blast_wallet"), false);
      await page.locator("button[data-header-wallet]:visible").click({ timeout: 30_000 });
      const rows = page.getByRole("menuitemradio");
      await rows.first().waitFor();
      assert.equal(await rows.count(), 1);
      assert.equal(await rows.first().getAttribute("title"), selected === "privy" ? ALTERNATE_ADDRESS : VIEWER.address);
      await page.getByRole("menuitem", { name: "Link a Sui wallet" }).click();
      await page.getByRole("dialog").getByText("Link a Sui wallet", { exact: true }).waitFor();
      const pick = page.getByRole("dialog").getByRole("button", { name: VIEWER.walletName });
      await pick.waitFor({ timeout: 30_000 });
      if (selected === "privy") {
        await page.route("**/api/social/me/wallets/challenge", route => route.fulfill({
          status: 409, json: { error: { code: "wallet_taken", message: "Already linked" } },
        }));
        const challenge = page.waitForRequest("**/api/social/me/wallets/challenge");
        await pick.click();
        assert.equal((await (await challenge).allHeaders()).authorization, token);
        await page.getByText(/That wallet belongs to another Blast account/).first().waitFor();
      }
      assert.equal(wallet.requests().length, 0);
    });
  }
}

for (const frame of ["desktop", "phone"] as const) {
  test(`${frame}: linked wallet identity and copy before the X signer loads`, { skip: process.env.E2E_HEADER_SIGN_IN !== "1" }, async (t) => {
    const { page, wallet } = await openHome(t, {
      frame, signedIn: true, reducedMotion: true,
      cookies: { "privy-session": "e2e", [ALTERNATE_COOKIE]: "1", blast_active_account: "wallet", blast_e2e_missing_signer: "1" },
    });
    const owner = { ...viewerAccount(), verified: true, x_handle: "pilot_x" };
    await page.route("**/api/social/me", route => route.fulfill({ json: { account: owner } }));
    await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 });
    const trigger = page.locator("button[data-header-wallet]:visible");
    await trigger.click({ timeout: 30_000 });
    const menu = page.getByRole("menu", { name: frame === "desktop" ? "Account" : "Wallets" });
    await assertMenuIdentity(menu, owner.callsign);
    assert.doesNotMatch(await menu.innerText(), /fixture_x/);
    const x = menu.getByRole("menuitemradio").filter({ hasText: "@pilot_x" });
    await x.getByText(shortAddress(ALTERNATE_ADDRESS), { exact: true }).waitFor();
    assert.equal(await x.getAttribute("aria-checked"), "false");
    const active = menu.getByRole("menuitemradio", { checked: true });
    assert.equal(await active.getAttribute("title"), wallet.address);
    await menu.getByRole("menuitem", { name: "Copy @pilot_x address" }).click();
    await menu.getByRole("menuitem", { name: "Copied" }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), ALTERNATE_ADDRESS);
    assert.equal(await active.getAttribute("title"), wallet.address);
    // A copyable address does not authorize a switch after the account changes.
    await page.route("**/api/social/me", route => route.fulfill({ json: {
      account: { ...owner, account_id: "00000000-0000-4000-8000-000000000022" },
    } }));
    await x.click();
    await page.getByText(/Could not switch wallets/).first().waitFor();
    await trigger.and(page.locator(`[title="${wallet.address}"]`)).waitFor();
    assert.equal(wallet.requests().length, 0);
  });
}

for (const count of [3, 4]) {
  test(`desktop: account menu with ${count} wallets`, { skip: process.env.E2E_HEADER_SIGN_IN !== "1" }, async (t) => {
    const { page } = await openHome(t, {
      frame: "desktop", signedIn: true, reducedMotion: true,
      cookies: { "privy-session": "e2e", [ALTERNATE_COOKIE]: "1", blast_active_account: "wallet" },
    });
    const owner = viewerAccount();
    const extra = ["c", "d"].slice(0, count - 2).map(digit => ({
      address: "0x" + digit.repeat(64), kind: "slush", linked_at_ms: Date.now(),
    }));
    await page.route("**/api/social/me", route => route.fulfill({ json: {
      account: { ...owner, wallets: [...owner.wallets, ...extra] },
    } }));
    await page.reload({ waitUntil: "domcontentloaded" });
    const button = page.locator("button[data-header-wallet]:visible");
    await button.press("Enter", { timeout: 30_000 });
    const menu = page.getByRole("menu", { name: "Account" });
    const disclosure = menu.getByRole("menuitem", { name: /^Switch wallet/ });
    const rows = menu.getByRole("menuitemradio");
    if (count === 4) {
      await disclosure.and(page.locator(":focus")).waitFor();
      assert.equal(await rows.count(), 0);
      assert.doesNotMatch(await disclosure.innerText(), /\(4\)/);
      await disclosure.press("Enter");
    } else {
      await menu.getByRole("menuitemradio", { checked: true }).and(page.locator(":focus")).waitFor();
      assert.equal(await disclosure.count(), 0);
    }
    await rows.nth(count - 1).waitFor();
    assert.equal(await rows.count(), count);
    const last = await rows.last().boundingBox();
    const link = await menu.getByRole("menuitem", { name: "Link a Sui wallet" }).boundingBox();
    assert.ok(last && link && Math.abs(link.y - last.y - last.height) <= 1, "Link sits directly below the last wallet");
    assert.ok(last.height >= 44 && link.height >= 44, "the compact rows keep full touch targets");
    if (count === 4) {
      await disclosure.press("Enter");
      await rows.first().waitFor({ state: "hidden" });
    }
    await menu.getByRole("menuitem", { name: "Profile" }).waitFor();
    await escapeTo(page, button);
  });
}
