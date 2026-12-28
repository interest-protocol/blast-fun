import test from "node:test";
import { COINS, openHome } from "../lib/home.ts";

const path = `/coin/${encodeURIComponent(COINS.MOON!.coinType)}`;
for (const round of [1, 2]) for (const speed of ["fast", "slow"]) for (const wait of [0, 300, 700, 1500, 3000, 6000, 12000]) {
  test(`${speed}, ${wait} ms, round ${round}`, async (t) => {
    const { page } = await openHome(t, { frame: "phone", path: "about:blank", signedIn: true });
    const said: string[] = [];
    const began = performance.now();
    const note = (what: string) => said.push(`${Math.round(performance.now() - began)} ${what.slice(0, 260)}`);
    page.on("pageerror", (error) => note(`pageerror ${error.name}: ${error.message}`));
    page.on("console", (message) => { if (message.type() === "error" && !/style-src|ERR_BLOCKED|Failed to load resource/.test(message.text())) note(`console ${message.text()}`); });
    page.on("requestfailed", (request) => { if (/\/_next\/static/.test(request.url())) note(`file ${request.url().split("/").at(-1)} ${request.failure()?.errorText}`); });
    if (speed === "slow") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 });
    }
    await page.goto(path, { waitUntil: "commit", timeout: 60_000 });
    await page.waitForTimeout(wait);
    const words = () => page.evaluate(() => document.body?.innerText.length ?? 0).catch(() => -1);
    const before = await words();
    note("offline");
    await page.context().setOffline(true);
    await page.waitForTimeout(4_000);
    const during = await words();
    await page.context().setOffline(false);
    note("online");
    await page.waitForTimeout(12_000);
    const lost = await page.getByText(/Coin couldn't load|This page could not load/).count().catch(() => -1);
    const missing = await page.getByText(/ did not load/).allInnerTexts().catch(() => []);
    console.log(`DROP ${speed} ${wait} letters ${before} ${during} ${await words()} lost=${lost} parts=${JSON.stringify(missing)} ${JSON.stringify([...new Set(said)]).slice(0, 1500)}`);
  });
}
