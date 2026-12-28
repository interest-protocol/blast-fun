import assert from "node:assert/strict";
import test from "node:test";

import { createSocialAlerts } from "./alerts.ts";
import { PACKAGE_UPGRADES_EVERY_MS, watchPackageUpgrades } from "./package-upgrades.ts";

const address = (digit: string) => `0x${digit.repeat(64)}`;

test("a newer version is named every five minutes, and a silent node hides only its own package", async () => {
  const published: Record<string, readonly string[] | null> = { [address("a")]: [address("9"), address("a")], [address("b")]: [address("b"), address("c")], [address("d")]: null };
  const asked: string[] = [];
  const upgrades = watchPackageUpgrades({
    packages: Object.keys(published).map((id, index) => ({ name: `Exchange ${index}`, package: id })),
    versions: async (id) => {
      asked.push(id);
      const ids = published[id];
      if (!ids) throw new Error("unavailable");
      return ids.map((packageId, index) => ({ packageId, version: BigInt(index + 1) }));
    },
  });

  const newer = [{ name: "Exchange 1", listed: address("b"), newest: address("c"), version: "2" }];
  assert.deepEqual(await upgrades(0), newer);
  assert.deepEqual(await upgrades(PACKAGE_UPGRADES_EVERY_MS - 1), []);
  assert.equal(asked.length, 3);
  assert.deepEqual(await upgrades(PACKAGE_UPGRADES_EVERY_MS), newer);
});

test("the team's channel says whose contract it is and where the new version is", async () => {
  let body = "";
  const alerts = createSocialAlerts({
    webhookUrl: "https://discord.com/api/webhooks/1/x",
    log: () => undefined,
    fetcher: async (_url, init) => {
      body = String(init?.body);
      return new Response(null, { status: 204 });
    },
  });
  await alerts.raise(`package_upgraded:${address("c")}`, { name: "Popular", listed: address("b"), version: "2" });
  assert.match(body, /Popular published a new contract version/);
  assert.ok(body.includes(address("b")) && body.includes(address("c")));
});
