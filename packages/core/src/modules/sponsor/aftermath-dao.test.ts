import assert from "node:assert/strict";
import test from "node:test";

import { AFTERMATH_AMM_PACKAGES, AFTERMATH_DAO, AFTERMATH_DAO_PACKAGES, AFTERMATH_DAO_SWAP_CALL } from "./aftermath-dao.ts";
import { SPONSOR_SWAP_CALLS } from "./swap-calls.ts";

test("the reviewed Aftermath versions stay listed, the current one last", () => {
  assert.deepEqual([...AFTERMATH_DAO_PACKAGES], [
    "0x5ad6890968efcf3d20899e0cec735214f1067b96e77e77d86408989998468bb2",
    "0x0fb6a41e8bfc63d729b059e05ebc3f5720646a4af381a8a104d2de25064ed8c6",
  ]);
  assert.deepEqual([...AFTERMATH_AMM_PACKAGES], [
    "0xf948935b111990c2b604900c9b2eeb8f24dcf9868a45d1ea1653a5f282c10e29",
    "0xe52057ba34734150ec14b6be4c7710a2ddf46dae5a962333617cf5cba8f8b9cf",
  ]);
  assert.equal(AFTERMATH_DAO.package, AFTERMATH_DAO_PACKAGES.at(-1));
  assert.equal(AFTERMATH_DAO.ammPackage, AFTERMATH_AMM_PACKAGES.at(-1));
});

test("the DAO-fee swap pins every shared object but the pool, from Aftermath's mainnet objects", () => {
  assert.deepEqual(
    AFTERMATH_DAO_SWAP_CALL.sharedObjects.map(({ objectId }) => objectId),
    [null, AFTERMATH_DAO.version, AFTERMATH_DAO.registry, AFTERMATH_DAO.vault, AFTERMATH_DAO.treasury, AFTERMATH_DAO.insuranceFund, AFTERMATH_DAO.referralVault],
  );
});

test("Aftermath's protocol objects match the Cetus aggregator's own aftermath::swap pins", () => {
  const aggregator = SPONSOR_SWAP_CALLS.find((call) => call.target === "aftermath::swap");
  assert.ok(aggregator);
  assert.deepEqual(
    aggregator.sharedObjects.filter(({ position }) => position >= 2).map(({ objectId }) => objectId),
    [AFTERMATH_DAO.registry, AFTERMATH_DAO.vault, AFTERMATH_DAO.treasury, AFTERMATH_DAO.insuranceFund, AFTERMATH_DAO.referralVault],
  );
});
