import test from "node:test";
import { COINS, openHome } from "../lib/home.ts";

const path = `/coin/${encodeURIComponent(COINS.MOON!.coinType)}`;
// The built site takes the visitor's address only from the header its host writes.
const headers = { "x-vercel-forwarded-for": "203.0.113.7" };
for (const round of [1, 2, 3]) for (const wait of [null, 50, 150, 300, 450, 600, 800, 1000, 1500, 3000]) {
  test(`${wait} ms, round ${round}`, async (t) => {
    const { page } = await openHome(t, { frame: "phone", path: "about:blank", signedIn: true });
    await page.context().setExtraHTTPHeaders(headers);
    const said: string[] = [];
    page.on("console", (message) => { if (message.type() === "error" && !/style-src|ERR_BLOCKED|Failed to load resource/.test(message.text())) said.push(message.text().slice(0, 160)); });
    page.on("requestfailed", (request) => { if (/\/_next\/static/.test(request.url())) said.push("file"); });
    const answer = page.waitForResponse((response) => response.url().includes("/coin/"), { timeout: 60_000 }).then((response) => response.status(), () => 0);
    await page.goto(path, { waitUntil: "commit", timeout: 60_000 });
    const words = () => page.evaluate(() => document.body?.innerText.length ?? 0).catch(() => -1);
    const broken = () => page.getByText(/Coin couldn't load|This page could not load/).count().catch(() => -1);
    if (wait !== null) {
      await page.waitForTimeout(wait);
      await page.context().setOffline(true);
      await page.waitForTimeout(4_000);
      await page.context().setOffline(false);
    }
    await page.waitForTimeout(10_000);
    const lost = await broken();
    const back = await words();
    let pressed = "";
    if (lost > 0) {
      await page.getByRole("button", { name: "Try again" }).first().click({ timeout: 5_000 }).catch((error: Error) => { pressed = `not pressed: ${error.message.slice(0, 80)}`; });
      await page.waitForTimeout(12_000);
      pressed ||= `after Try again: letters ${await words()} lost=${await broken()}`;
    }
    const files = said.filter((what) => what === "file").length;
    console.log(`DROP wait=${wait} status=${await answer} letters=${back} lost=${lost} files=${files} ${pressed} ${JSON.stringify([...new Set(said)].filter((what) => what !== "file")).slice(0, 500)}`);
  });
}
