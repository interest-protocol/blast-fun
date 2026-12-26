import assert from "node:assert/strict";
import test from "node:test";
import { BLAST_DEPLOYMENTS, presaleDeployment } from "@interest-protocol/blast-sdk/deployments";
import { buildMemePackageBytecode } from "@interest-protocol/blast-sdk/launchpad/template";
import { buildPresaleCoinPackageBytecode } from "@interest-protocol/blast-sdk/presale";
import { deserialize } from "@mysten/move-bytecode-template";
import { fromBase64 } from "@mysten/sui/utils";
import { bcs } from "@mysten/sui/bcs";

import { COIN_PACKAGE_WORDS } from "@blast/core/modules/social/create/reserved-coins.ts";
import { presaleCoinTemplate } from "@blast/server/modules/social/create/coin-template.ts";

for (const decimals of [6, 9]) {
  test(`the ${decimals}-decimal presale coin publishes the processed logo with a sealed treasury`, async () => {
    const deployment = presaleDeployment(BLAST_DEPLOYMENTS.mainnet!);
    const iconUrl = "https://assets.public.blob.vercel-storage.com/logos/processed.webp";
    const packageData = await presaleCoinTemplate.bytecode(
      {
        name: "Meridian",
        symbol: "MRDN",
        description: "A small coin",
        iconUrl,
        decimals,
      },
      deployment,
    );
    const coinModule = deserialize(fromBase64(packageData.modules[0]!));
    assert.ok(coinModule.identifiers.includes("mrdn"));
    assert.ok(coinModule.identifiers.includes("MRDN"));
    assert.deepEqual(coinModule.constant_pool[3].data, [
      ...bcs.string().serialize(iconUrl).toBytes(),
    ]);
    assert.deepEqual(coinModule.constant_pool[4].data, [decimals]);
    assert.ok(coinModule.identifiers.includes("sealed_treasury_cap"));
    assert.equal(packageData.dependencies.at(-2), deployment.core.packageId);
    assert.equal(packageData.dependencies.at(-1), deployment.packageId);
  });
}

test("a ticker is refused exactly when its own coin package cannot be built with it", async () => {
  const deployment = presaleDeployment(BLAST_DEPLOYMENTS.mainnet!);
  const coin = { name: "Meridian", description: "", iconUrl: "", decimals: 9 };
  const packages = [
    // A presale's ticker is 2 to 10 letters or digits; a launch's may hold "_".
    { kind: "presale", ticker: /^[a-z][a-z0-9]{1,9}$/, build: (symbol: string) => buildPresaleCoinPackageBytecode({ ...coin, symbol, metadataCapRecipient: null }, deployment) },
    { kind: "launch", ticker: /^[a-z][a-z0-9_]{0,31}$/, build: (symbol: string) => buildMemePackageBytecode({
      ...coin, symbol, burnable: false, sellBurnBps: 0n, creatorRecipient: { kind: "address", address: `0x${"c".repeat(64)}` },
    }, deployment) },
  ] as const;
  const every = new Set(Object.values(COIN_PACKAGE_WORDS).flatMap((words) => [...words]));
  for (const { kind, ticker, build } of packages) {
    const identifiers = deserialize(await build("MRDN")).identifiers as string[];
    assert.deepEqual(identifiers.filter((word) => /^[A-Z][A-Z0-9_]*$/.test(word)), ["MRDN"], "the ticker is its only name in capitals");
    // Every word of either package, and the names the SDK's two templates have before the ticker replaces them.
    const refused: string[] = [];
    for (const word of new Set([...every, ...identifiers.map((name) => name.toLowerCase()), "meme", "presale_coin"])) {
      if (!ticker.test(word)) continue;
      await build(word.toUpperCase()).catch((error: Error) => { assert.equal(error.name, "RangeError", word); refused.push(word); });
    }
    assert.deepEqual(refused.sort(), [...COIN_PACKAGE_WORDS[kind]], kind);
    await assert.rejects(build("100X"), { name: "RangeError" });
  }
});
