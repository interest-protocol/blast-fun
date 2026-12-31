import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseCoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { grouped, holderGroups } from "./holder-groups.ts";
import type { PersonRow } from "./people.ts";

const body = JSON.parse(readFileSync(new URL("../../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/links.fixture.json", import.meta.url), "utf8"));
const address = (end: string) => "0x" + end.padStart(64, "0");
const person = (wallet: string) => ({ key: wallet, wallet }) as PersonRow;

test("only wallets that keep paying for each other are one owner, not one that was sent coins once", () => {
  const { groups } = holderGroups(parseCoinLinks(body.coin, body));
  assert.deepEqual(groups.map(group => [group.shareBps, group.wallets.map(wallet => wallet.address)]), [[2_040, [address("11"), address("33")]]]);
  assert.deepEqual(holderGroups(null), { groups: [], supply: 0n });
});

test("an owner stands where their first wallet does, and nobody is lost or shown twice", () => {
  const { groups } = holderGroups(parseCoinLinks(body.coin, body));
  const rows = [person(address("44")), person(address("33")), person(address("22")), person(address("11"))];
  const list = grouped(rows, groups, wallet => person(wallet.address));
  assert.deepEqual(list.map(row => row.wallet), [address("44"), address("33"), address("22")]);
  assert.deepEqual(list[1]!.group?.others.map(row => row.wallet), [address("11")]);
  assert.equal(grouped(rows, [], person as never), rows);
});
