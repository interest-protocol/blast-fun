import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import { fromBase64 } from "@mysten/sui/utils";

import { evaluateAppTrade } from "@blast/core/modules/sponsor/app-contracts.ts";
import { evaluateWithdrawPolicy } from "@blast/core/modules/sponsor/policy.ts";
import { AFTERMATH_FEE_AMOUNT, buildSuiSamples } from "../../../../test/fixtures/modules/social/app-samples/build.ts";

const FOLDER = new URL("../app-orders/samples/", import.meta.url);
const samples = await buildSuiSamples();

if (process.env.APP_SAMPLES_WRITE === "1") {
  mkdirSync(FOLDER, { recursive: true });
  for (const [name, sample] of Object.entries(samples)) writeFileSync(new URL(`${name}.json`, FOLDER), `${JSON.stringify(sample, null, 2)}\n`);
}

const allowed = (file: string, bytes: string) => {
  const { kind, sender } = bcs.TransactionData.parse(fromBase64(bytes)).V1!;
  return file === "sui-withdraw-coin" ? evaluateWithdrawPolicy({ kind, sender }).allowed : evaluateAppTrade({ kind, sender, contractsVersion: 1 }).allowed;
};

for (const [file, sample] of Object.entries(samples)) {
  test(`${file}: the saved file is what the server builds now, and our own check agrees with it`, () => {
    // Regenerate with APP_SAMPLES_WRITE=1 and give the app project the new files.
    assert.deepEqual(JSON.parse(readFileSync(new URL(`${file}.json`, FOLDER), "utf8")), sample);
    if (file === "sui-withdraw-usdc") return;
    for (const { name, to_approve } of sample.good) assert.equal(allowed(file, to_approve.bytes), true, name);
    // Amounts, the coin and the fee payer are the phone's to check: it holds the screen and the person's price limit.
    const ours = new Set(file === "sui-withdraw-coin" ? ["program"] : ["program", "recipient", "blast_fee", "extra"]);
    for (const { name, check, to_approve } of sample.refuse) if (ours.has(check) && name !== AFTERMATH_FEE_AMOUNT) assert.equal(allowed(file, to_approve.bytes), false, name);
    assert.equal(new Set([...sample.good, ...sample.refuse].map(({ to_approve }) => to_approve.digest)).size, sample.good.length + sample.refuse.length);
  });
}
