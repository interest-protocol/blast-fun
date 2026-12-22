import assert from "node:assert/strict";
import test from "node:test";
import type { MetadataRoute } from "next";

import * as robotsModule from "./robots";
import { sitemapEntries } from "#web/lib/sitemap-entries.ts";

const robots = robotsModule.default;

const paths = (entries: MetadataRoute.Sitemap) => entries.map((entry) => new URL(entry.url).pathname);

test("the sitemap lists Home, the listed coins, sales and profiles, and the legal pages; never a noindex page", () => {
  assert.deepEqual(paths(sitemapEntries()), ["/", "/privacy", "/terms"]);
  const coinType = "0x2::sui::SUI";
  const presaleId = `0x${"a".repeat(64)}`;
  assert.deepEqual(
    paths(sitemapEntries({ coinTypes: [coinType, coinType], presaleIds: [presaleId], callsigns: ["nova_koala"] })),
    ["/", `/coin/${encodeURIComponent(coinType)}`, `/presale/${presaleId}`, "/@nova_koala", "/privacy", "/terms"],
  );
});

test("the sitemap and robots.txt read the site origin the same way; robots.txt is CDN-cached for an hour", async () => {
  assert.equal(robotsModule.revalidate, 3600);
  const entries = sitemapEntries();
  const origin = new URL(entries[0]!.url).origin;
  const rules = robots();
  assert.equal(rules.sitemap, `${origin}/sitemap.xml`);
  assert.equal(rules.host, origin);
  for (const entry of entries) assert.equal(new URL(entry.url).origin, origin);
});
