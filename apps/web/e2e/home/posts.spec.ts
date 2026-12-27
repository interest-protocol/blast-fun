/**
 * Home's Theses tab (`HomePosts`) on the phone (390x844) and the desktop (1440x900): the stub's theses, then its trades:
 * load more, the new-trades pill, the call box's live market cap, the one-tap quick buy, rocket and share, the
 * desktop rail, and sign-in for a signed-out press. The feed's pages are the stub's own items, reshaped in the
 * page (`page.route`) where a spec needs a second page, a coin talked about twice or newer posts.
 *
 * Replies are not offered yet (no replies read or write exists): one spec checks the card shows no reply control.
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { Locator, Page } from "playwright-core";

import { WHY_MAX_CODE_POINTS } from "@blast/core/modules/social/whys/validate.ts";
import type { FeedItem } from "@blast/core/web/contracts/items.ts";
import { postPath } from "@blast/core/web/contracts/item-routes.ts";

import { COINS, eventually, openHome, stub, waitForDesktopToolbar, type Frame, type Home, type HomeOptions } from "../lib/home.ts";
import { STUB_URL } from "../lib/stub.ts";
import { poolOf } from "../stub/board.ts";

const FRAMES: readonly Frame[] = ["phone", "desktop"];
/** The stub's three posts, newest first: MOON (bonding), AUG's call (graduated), SNOW (graduating). */
const MOON_POST = "a:1003:1:0:0";
/** The posts' coins join the live stream only after the tab opens, so a spec waits for MOON's own pool before it moves it. */
const MOON_LIVE = `pool:${poolOf(COINS.MOON!)}` as const;
const AUG_POST = "a:1002:1:0:0";
const SNOW_POST = "a:1001:1:0:0";
/** The trades and their words, under people's theses. */
const TRADES = 'article[data-pid^="a:"]';

type FeedPage = { items: FeedItem[]; next_cursor: string | null; as_of: unknown };
/** Reshapes the stub's first page: `cursor` is the page asked for (null: the first). */
type Reshape = (page: FeedPage, cursor: string | null) => FeedPage | Promise<FeedPage>;

/** Answers the browser's feed reads from the stub's own page, reshaped. */
async function reshapeFeed(page: Page, reshape: Reshape) {
  await page.route(/\/api\/social\/feed(\?|$)/, async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    const answer = await fetch(`${STUB_URL}/api/social/feed?tab=for_you`);
    const first = (await answer.json()) as FeedPage;
    return route.fulfill({ json: await reshape(first, cursor), headers: { "cache-control": "no-store" } });
  });
}

/** Keep the generated posts behind the entire first page, which spans 75 minutes. */
const older = (items: readonly FeedItem[], base: number): FeedItem[] =>
  items.map((item, n) => ({ ...item, entry_id: `a:${base - n}:1:0:0`, occurred_at_ms: item.occurred_at_ms - 7_200_000 }));

type Posts = Home & { panel: Locator; post(id: string): Locator; ids(): Promise<string[]> };

/**
 * Home on the Posts tab, after the board's first read (the posts' coins take their live figures from it).
 * Skips while the screen still mounts the pre-kit `FeedList` (the screen owners mount `HomePosts`).
 */
async function openPosts(t: TestContext, frame: Frame, options: HomeOptions & { waitForLive?: boolean } = {}, reshape?: Reshape): Promise<Posts | null> {
  const home = await openHome(t, { frame, ...options });
  if (reshape) await reshapeFeed(home.page, reshape);
  await home.row("MOON").waitFor();
  // Both screens mount only the open tab: the posts' pools join the socket Launches opened, with no new
  // "fresh" status, so `live()` resolves only if the socket was fresh before the switch.
  if (options.waitForLive !== false) await home.live();
  if (frame === "desktop") await waitForDesktopToolbar(home.page);
  // On the local page server the first press on any tab takes up to 14 s while a signed-in page is still loading.
  await home.page.getByRole("tab", { name: "Theses", exact: true }).click({ timeout: 40_000 });
  const panel = home.page.getByRole("tabpanel", { name: "Theses" });
  const first = home.page.locator(TRADES).first();
  const shown = await first.waitFor({ timeout: 20_000 }).then(() => true, () => false);
  if (!shown) {
    if (options.waitForLive === false) assert.fail("Posts did not load from the feed");
    t.skip("HomePosts is not mounted on this screen yet (screen owners: see notes/posts.md)");
    return null;
  }
  const post = (id: string) => home.page.locator(`article[data-pid="${id}"]`);
  const ids = () => home.page.locator(TRADES).evaluateAll((els) => els.map((el) => el.getAttribute("data-pid") ?? ""));
  return { ...home, panel, post, ids };
}

const coinLink = (post: Locator) => post.getByRole("link").first();
const marketCap = (label: string | null) => /market cap \$([\d.]+[KMB]?)/i.exec(label ?? "")?.[1];

/** Scrolls a post in and rests the pointer on it. */
async function point(post: Locator) {
  await post.scrollIntoViewIfNeeded();
  await post.hover();
}

for (const frame of FRAMES) {
  test(`${frame}: people's theses come first, in the picked order, each with its live result`, async (t) => {
    const posts = await openPosts(t, frame, { signedIn: true });
    assert.ok(posts);
    const theses = posts.panel.locator('article[data-pid]:not([data-pid^="a:"])');
    const authors = () => theses.getByRole("heading", { level: 3 }).evaluateAll((all) => all.map((name) => name.textContent.split(",")[0]!.replace(/ (Verified|verified).*/, "")));
    const best = theses.first();
    assert.match((await best.innerText()).replace(/\s+/g, " "), /Mika.*still holds.*3\.4×.*\$MOON.*\$2\.\d+K.*\$9\.\d+K/i);
    assert.match((await theses.nth(2).innerText()).replace(/\s+/g, " "), /sold.*−62/);
    const [thesis, trade] = await Promise.all([best.boundingBox(), posts.post(MOON_POST).boundingBox()]);
    assert.ok(thesis!.y < trade!.y);
    await posts.panel.getByRole("heading", { name: "Latest trades" }).waitFor();
    assert.equal(await best.getByRole("button", { name: /^Quick buy/ }).count(), 1);

    // The coin moves, so does what the thesis made of it.
    await posts.live();
    await posts.live({ scope: MOON_LIVE });
    await stub.tick({ symbol: "MOON", capPct: 100 });
    await eventually(async () => /6\.8×/.test(await best.innerText()), "the live result");

    const rocket = best.getByRole("button", { name: /^Rocket, / });
    await rocket.click();
    await eventually(async () => (await rocket.getAttribute("aria-label")) === "Rocket, 42", "the like");

    const order = posts.page.getByRole("radiogroup", { name: "Theses" });
    await order.getByRole("radio", { name: "New" }).click();
    await eventually(async () => (await authors())[0]?.startsWith("Rho") === true, "the newest first");
    await order.getByRole("radio", { name: "Following" }).click();
    await eventually(async () => (await theses.count()) === 1, "the followed ones");
  });

  test(`${frame}: the latest trades stand under the theses, newest first, and no board signals`, async (t) => {
    const posts = await openPosts(t, frame);
    if (!posts) return;
    await eventually(async () => (await posts.ids()).length === 3, "three trades");
    assert.deepEqual(await posts.ids(), [MOON_POST, AUG_POST, SNOW_POST]);
    // No bonding-curve signal cards between them.
    assert.equal(await posts.panel.getByRole("article", { name: /bonding curve/ }).count(), 0);
    // Both frames draw the headline, then the post's words.
    assert.match((await posts.post(AUG_POST).innerText()).replace(/\s+/g, " "), /Called/);
  });

  test(`${frame}: scrolling to the end loads the next page under the list, with no shift above`, async (t) => {
    // A short first page can put the list's end in view immediately. Hold the next answer until
    // the first page is measured.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    t.after(release);
    const posts = await openPosts(t, frame, {}, async (page, cursor) => {
      if (cursor === null) return { ...page, next_cursor: "p2" };
      await held;
      return { ...page, items: older(page.items, 900), next_cursor: null };
    });
    if (!posts) return;
    await eventually(async () => (await posts.ids()).length === 3, "the first page");
    const top = await posts.post(MOON_POST).evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    release();
    await posts.page.locator(TRADES).last().scrollIntoViewIfNeeded();
    await posts.page.mouse.wheel(0, 4000);
    await eventually(async () => (await posts.ids()).length === 6, "the second page");
    assert.deepEqual((await posts.ids()).slice(3), ["a:900:1:0:0", "a:899:1:0:0", "a:898:1:0:0"]);
    const after = await posts.post(MOON_POST).evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    assert.equal(after, top, "the posts above did not move");
  });

  test(`${frame}: newer posts wait behind the pill, and a tap puts them on top`, async (t) => {
    let fresh = false;
    const posts = await openPosts(t, frame, {}, (page) => (fresh ? { ...page, items: [...older(page.items, 2000).slice(0, 2).map((item) => ({ ...item, occurred_at_ms: Date.now() })), ...page.items] } : page));
    if (!posts) return;
    await eventually(async () => (await posts.ids()).length === 3, "the first page");
    fresh = true;
    await posts.page.route(/\/api\/social\/feed\/new(\?|$)/, (route) => route.fulfill({ json: { count: 2, more: false, actors: [], as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 } } }));
    // The tab looks again when it becomes visible (its poll is 30 s apart).
    await posts.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const pill = posts.page.locator(".np");
    await pill.waitFor({ timeout: 15_000 });
    assert.match(await pill.innerText(), /2 new trades/);
    await pill.click();
    await eventually(async () => (await posts.ids()).length === 5, "the new posts");
    assert.deepEqual((await posts.ids()).slice(0, 2), ["a:2000:1:0:0", "a:1999:1:0:0"]);
    assert.equal(await posts.post("a:2000:1:0:0").evaluate((el) => el.classList.contains("k-new")), true);
    assert.equal(await pill.count(), 0, "the pill goes once tapped");
  });

  test(`${frame}: a post's coin ticks with the coin's trades`, async (t) => {
    const posts = await openPosts(t, frame);
    if (!posts) return;
    await posts.live();
    const link = coinLink(posts.post(MOON_POST));
    await eventually(async () => marketCap(await link.getAttribute("aria-label")) !== undefined, "MOON's market cap on its post");
    const before = marketCap(await link.getAttribute("aria-label"));
    await posts.live({ scope: MOON_LIVE });
    await stub.tick({ symbol: "MOON", capPct: 25, change: 41.5 });
    await eventually(async () => marketCap(await link.getAttribute("aria-label")) !== before, "MOON's market cap to move");
    assert.match((await link.getAttribute("aria-label")) ?? "", /\+41\.5%/);
  });

  test(`${frame}: quick buy on a post asks the wallet at once, with no dialog`, async (t) => {
    const posts = await openPosts(t, frame, { signedIn: true });
    if (!posts) return;
    await posts.live();
    const post = posts.post(AUG_POST);
    await point(post);
    const pill = post.getByRole("button", { name: /^Quick buy/ });
    const amount = (await pill.getAttribute("aria-label"))?.split(" ")[2];
    assert.ok(amount);
    assert.equal((await pill.innerText()).trim(), `Buy ${amount}`);
    assert.equal(await pill.locator("img").getAttribute("src"), "/blast-ui/coins/sui.svg");
    await pill.click();
    const request = await posts.wallet.next(15_000);
    assert.equal(request.kind, "signTransaction");
    assert.equal(posts.wallet.requests().length, 1, "one signing request");
    await posts.expectNoDialog();
    await posts.wallet.reject();
  });

  test(`${frame}: rocket counts the press, and share copies the post's link`, async (t) => {
    const posts = await openPosts(t, frame, { signedIn: true });
    if (!posts) return;
    const post = posts.post(MOON_POST);
    const rocket = post.getByRole("button", { name: /^Rocket, / });
    const count = Number(/(\d+)$/.exec((await rocket.getAttribute("aria-label")) ?? "")?.[1]);
    const put = posts.page.waitForRequest((request) => request.method() === "PUT" && request.url().includes(`/items/${encodeURIComponent(MOON_POST)}/reactions/rocket`));
    await rocket.click();
    await put;
    await eventually(async () => (await rocket.getAttribute("aria-pressed")) === "true", "the rocket pressed");
    assert.equal(await rocket.getAttribute("aria-label"), `Rocket, ${count + 1}`);

    await post.getByRole("button", { name: "Share" }).click();
    await post.getByRole("button", { name: "Link copied" }).waitFor();
    assert.ok((await posts.readClipboard()).endsWith(postPath(MOON_POST)), "the post's own link");
  });

  test(`${frame}: a signed-out rocket asks to sign in and sends nothing`, async (t) => {
    const posts = await openPosts(t, frame);
    if (!posts) return;
    let sent = 0;
    posts.page.on("request", (request) => {
      if (request.url().includes("/reactions/rocket")) sent += 1;
    });
    await posts.post(MOON_POST).getByRole("button", { name: /^Rocket, / }).click();
    // The shell's sign-in sheet mounts with a Privy session; the e2e app has none, so the gate falls back to the
    // sign-in page on both frames, as the header's Sign in (and the desktop rail's Swap) does.
    await posts.page.waitForURL(/\/sign-in/);
    await posts.page.getByRole("heading", { name: "Join Blast" }).waitFor();
    assert.equal(sent, 0);
  });

  test(`${frame}: replies are not offered until they have a backend`, async (t) => {
    const posts = await openPosts(t, frame);
    if (!posts) return;
    assert.equal(await posts.post(MOON_POST).getByRole("button", { name: /^Repl(y|ies), / }).count(), 0);
  });
}

/** The trades stand under the theses, and read on as the reader comes to their end. */
const toEnd = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

test("desktop: the rail aligns with the first thesis and lists the most traded coins, with their market cap", async (t) => {
  const posts = await openPosts(t, "desktop", { waitForLive: false });
  assert.ok(posts, "Posts must be mounted");
  const rail = posts.page.getByRole("complementary", { name: "Most traded coins" });
  await rail.getByRole("heading", { name: "Most traded" }).waitFor();
  const moon = rail.getByRole("link", { name: /, [\d,]+ trades? in \w+, / }).first();
  await moon.waitFor();
  const top = (locator: Locator) => locator.evaluate((node) => node.getBoundingClientRect().top);
  assert.equal(await top(rail.locator("section").first()), await top(posts.panel.getByRole("article").first()));
  // Each list's rows share one matte surface, as Home's lanes do: only the surface paints, never a row.
  const surfaces = await posts.panel.locator(".hp-feed .hp-list").count();
  assert.equal(surfaces, 2, "the theses sit on one surface, the trades under them on another");
  const rows = await posts.panel.locator(".hp-list .hp").evaluateAll((items) => items.map((item) => getComputedStyle(item).backgroundImage));
  assert.ok(rows.length && rows.every((image) => image === "none"), "rows sit flat on the surface");
  assert.match((await moon.getAttribute("aria-label")) ?? "", /market cap \$/);
});

test("desktop: Shift-click on a post opens the amount picker without signing", async (t) => {
  const posts = await openPosts(t, "desktop", { signedIn: true, waitForLive: false });
  assert.ok(posts);
  const pill = posts.post(AUG_POST).getByRole("button", { name: /^Quick buy/ });
  await pill.hover();
  await posts.page.getByText("Shift-click to set the amount", { exact: true }).filter({ visible: true }).waitFor();
  await pill.click({ modifiers: ["Shift"] });
  await posts.page.getByRole("dialog", { name: /Buy AUG/ }).waitFor();
  assert.equal(posts.wallet.requests().length, 0);
});

for (const frame of FRAMES) {
  test(`${frame}: the trades scroll through five pages of the same coin to the next one`, async t => {
    const cursors: string[] = [];
    const newest = Date.now();
    const posts = await openPosts(t, frame, { waitForLive: false }, (page, cursor) => {
      if (cursor) cursors.push(cursor);
      const offset = Number(cursor ?? 0);
      if (offset >= 100) return { ...page, items: page.items.slice(1).map((item, i) => ({ ...item, occurred_at_ms: newest - (100 + i) * 1000 })), next_cursor: null };
      const first = page.items[0]!;
      const items = Array.from({ length: 20 }, (_, i) => ({
        ...first, entry_id: `a:${2000 - offset - i}:1:0:0`, occurred_at_ms: newest - (offset + i) * 1000,
      }));
      return { ...page, items, next_cursor: String(offset + items.length) };
    });
    assert.ok(posts);
    await eventually(async () => {
      await toEnd(posts.page);
      return await posts.post(AUG_POST).count() === 1;
    }, "the coin after five pages of one");
    assert.deepEqual(cursors, ["20", "40", "60", "80", "100"]);
    assert.equal(await posts.page.getByRole("button", { name: "Load older trades" }).count(), 0);
    assert.equal(await posts.page.getByRole("button", { name: /40 trades$/ }).count(), 2);
    assert.equal((await posts.ids()).length, 5);
  });

  test(`${frame}: consecutive trades are one card across pages, and a press lists them in a window`, async (t) => {
    const cursors: string[] = [];
    const posts = await openPosts(t, frame, { waitForLive: false }, (page, cursor) => {
      if (cursor) cursors.push(cursor);
      const first = page.items.slice(0, 1);
      if (!cursor) return { ...page, items: first, next_cursor: "more-trades" };
      if (cursor === "more-trades") return { ...page, items: older(first, 950), next_cursor: "more-posts" };
      return { ...page, items: older(page.items.slice(1), 900), next_cursor: null };
    });
    assert.ok(posts);
    await eventually(async () => {
      await toEnd(posts.page);
      return (await posts.ids()).length === 3;
    }, "the pages past the run");
    assert.equal(await posts.page.getByRole("button", { name: "Load older trades" }).count(), 0);
    const cards = [MOON_POST, "a:900:1:0:0", "a:899:1:0:0"];
    const tops = () => posts.panel.locator(".hp").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
    const several = posts.page.getByRole("button", { name: /2 trades$/ });
    await several.scrollIntoViewIfNeeded();
    const before = await tops();
    await several.click();
    const trades = posts.page.getByRole("dialog", { name: "$MOON trades" });
    await trades.waitFor();
    assert.equal(await trades.getByRole("listitem").count(), 2);
    assert.equal(await trades.getByRole("button", { name: /^Quick buy/ }).count(), 1, "the coin's buy stands over its trades");
    assert.deepEqual([await posts.ids(), await tops()], [cards, before], "the feed under the window stays as it is");
    await posts.page.keyboard.press("Escape");
    await trades.waitFor({ state: "hidden" });
    assert.deepEqual(await posts.ids(), cards);
    assert.deepEqual(cursors, ["more-trades", "more-posts"]);

    const run = posts.post(MOON_POST);
    assert.equal(await run.getByRole("button", { name: /^Rocket/ }).count(), 0, "nobody wrote these trades");
    const page = await coinLink(run).getAttribute("href");
    const name = frame === "desktop" ? "moonrun" : null;
    const asked: string[] = [];
    await posts.page.route("**/api/launchpad/coin-names/*", (route) => {
      const key = route.request().url().split("/").at(-1)!;
      asked.push(key);
      return route.fulfill({ json: { sale: null, offer: null, name: name && { name, coin_key: key, ends_at_ms: Date.now() + 60_000 } } });
    });
    await run.getByRole("button", { name: "Share" }).click();
    await run.getByRole("button", { name: "Link copied" }).waitFor();
    assert.equal(new URL(await posts.readClipboard()).pathname, name ? `/coin/${name}` : page, "a run of trades is shared by its coin's link");
    assert.deepEqual(asked, [page!.split("/").at(-1)], "one read, on the press");
  });
}

test("phone: the trades skip an empty first page with a next cursor", async t => {
  const cursors: string[] = [];
  const posts = await openPosts(t, "phone", { waitForLive: false }, (page, cursor) => {
    if (!cursor) return { ...page, items: [], next_cursor: "older" };
    cursors.push(cursor);
    return { ...page, next_cursor: null };
  });
  assert.ok(posts);
  assert.deepEqual(cursors, ["older"]);
});

for (const frame of FRAMES) {
  test(`${frame}: every trade card is as tall as the next in the grid, and the longest words stay inside their card`, async (t) => {
    const posts = await openPosts(t, frame, { signedIn: true, waitForLive: false }, (page, cursor) => {
      if (cursor !== null) return { ...page, items: [], next_cursor: null };
      const [moon, aug, snow] = page.items as [FeedItem, FeedItem, FeedItem];
      const trade = (n: number, kind: FeedItem["kind"]): FeedItem => ({
        ...moon, kind, why: null, entry_id: `a:${1100 - n}:1:0:0`, occurred_at_ms: moon.occurred_at_ms + 60_000 - n,
        amounts: { quote: "1", quote_symbol: "USDC", quote_decimals: 6, tokens: "1", quote_refund: null, ...moon.amounts, usd: "112845400" },
      });
      const says = (item: FeedItem, text: string): FeedItem => ({ ...item, why: { why_id: crypto.randomUUID(), text } });
      const sentence = "The team ships every week and holders keep growing. ".repeat(6).slice(0, WHY_MAX_CODE_POINTS - 1) + ".";
      return { ...page, items: [trade(0, "trade_buy"), trade(1, "trade_sell"), says(aug, sentence), says(snow, "W".repeat(WHY_MAX_CODE_POINTS)), says(moon, "Early.")], next_cursor: null };
    });
    assert.ok(posts);
    if (frame === "desktop") {
      await posts.page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Grid" }).click();
      // The narrowest cards: the side column is there, and two cards just fit beside it.
      await posts.page.setViewportSize({ width: 1120, height: 900 });
    }
    await posts.post(AUG_POST).getByRole("button", { name: /^Sell/ }).waitFor();
    const cards = await posts.panel.locator(TRADES).evaluateAll((all) => all.map((card) => {
      const { width, height } = card.getBoundingClientRect();
      const { right } = card.querySelector(".hp-main")!.getBoundingClientRect();
      const long = [...card.querySelectorAll("span")].filter((part) => part.textContent.length > 200);
      const totals = [...card.querySelectorAll("[data-tone]")];
      const inside = [...long, ...totals].every((part) => part.scrollWidth <= part.clientWidth + 1 && part.getBoundingClientRect().right <= right + 1);
      return { width: Math.round(width), height: Math.round(height), long: long.length, inside };
    }));
    assert.equal(cards.length, 4);
    assert.equal(cards.filter(({ long }) => long > 0).length, 2, "both long theses are on the page");
    assert.ok(cards.every(({ inside }) => inside), `words past the edge of a card: ${JSON.stringify(cards)}`);
    if (frame === "phone") {
      assert.ok(cards.every(({ height }) => height < 320), `a long thesis is cut, not printed whole: ${JSON.stringify(cards)}`);
      return;
    }
    assert.ok(cards[0]!.width < 330, `${cards[0]!.width}px wide: two cards to a row`);
    assert.equal(new Set(cards.map(({ height }) => height)).size, 1, JSON.stringify(cards));
  });
}

for (const frame of FRAMES) {
  test(`${frame}: a post's own page stands still when Follow arrives, also with a long name`, async (t) => {
    const { page } = await openHome(t, { frame, signedIn: true, path: "/terms", reducedMotion: true });
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    t.after(() => release());
    await page.route("**/api/social/viewer-state", async (route) => { await held; await route.fallback(); });
    const asked = page.waitForRequest("**/api/social/viewer-state");
    await page.goto(postPath(AUG_POST));
    await asked;
    const post = page.locator("article", { hasText: "Called $AUG" }).filter({ visible: true }).first();
    const follow = post.locator("[data-follow-button]");
    const height = () => post.evaluate((card) => card.getBoundingClientRect().height);
    await eventually(async () => (await height()) > 0, "the post on screen");
    await post.locator("h3 a").first().evaluate((name) => { name.textContent = "Aleksandra Konstantinopoulou-Whitfield"; });
    const before = await height();
    assert.equal(await follow.count(), 0, "Follow is still on its way");
    release();
    await follow.waitFor();
    assert.equal(await height(), before);
    assert.match(await post.locator("h3").innerText(), /Whitfield/);
    const button = (await follow.boundingBox())!;
    for (const part of await post.locator("h3, h3 ~ span:not(:has(button)), h3 ~ * + p").all()) {
      const box = (await part.boundingBox())!;
      const apart = box.x + box.width <= button.x + 0.5 || box.y >= button.y + button.height || box.y + box.height <= button.y;
      assert.ok(apart, `Follow covers "${await part.innerText()}"`);
    }
  });
}
