import assert from "node:assert/strict";
import test from "node:test";
import { BLAST_DEPLOYMENTS, presaleDeployment } from "@interest-protocol/blast-sdk/deployments";
import { deserialize } from "@mysten/move-bytecode-template";
import { fromBase64 } from "@mysten/sui/utils";
import { bcs } from "@mysten/sui/bcs";

import { isCoinPackageWord } from "@blast/core/modules/social/create/reserved-coins.ts";
import { presaleCoinTemplate } from "@blast/server/modules/social/create/coin-template.ts";
import { launchMemeTemplate } from "@blast/server/modules/social/launch/meme-template.ts";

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

test("no coin can be built with a ticker that starts with a digit or is a word of its own package, and the forms know every such word", async () => {
  const deployment = presaleDeployment(BLAST_DEPLOYMENTS.mainnet!);
  const coin = { name: "Meridian", symbol: "MRDN", description: "", iconUrl: "", decimals: 9 };
  for (const symbol of ["100X", "NEW"]) await assert.rejects(presaleCoinTemplate.bytecode({ ...coin, symbol }, deployment), { name: "RangeError" }, symbol);
  const presale = await presaleCoinTemplate.bytecode(coin, deployment);
  const launch = await launchMemeTemplate.bytecode({
    ...coin, burnable: false, sellBurnBps: "0", creatorRecipient: { kind: "address", address: `0x${"c".repeat(64)}` },
    launchpadOriginalPackageId: deployment.originalPackageId, coreOriginalPackageId: deployment.core.originalPackageId,
  });
  // A presale's ticker is 2 to 10 letters or digits; a launch's may hold "_".
  for (const [bytes, ticker] of [[presale.modules[0]!, /^[a-z][a-z0-9]{1,9}$/], [launch, /^[a-z][a-z0-9_]{0,31}$/]] as const) {
    const words = (deserialize(fromBase64(bytes)).identifiers as string[]).filter((word) => ticker.test(word) && word !== "mrdn");
    assert.ok(words.includes("new"));
    assert.deepEqual(words.filter((word) => !isCoinPackageWord(word)), []);
  }
});
