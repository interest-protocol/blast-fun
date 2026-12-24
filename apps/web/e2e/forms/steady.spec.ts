import assert from "node:assert/strict";
import test from "node:test";
import type { Locator } from "playwright-core";

import { openHome } from "../lib/home.ts";
import { pressHolds, pressStays, still, walkFields, type FieldCase } from "../lib/steady.ts";

const SIZES = [{ width: 320, height: 680 }, { width: 390, height: 844 }, { width: 1440, height: 900 }] as const;
const WALLET = `0x${"1".repeat(64)}`;
const OTHER = `0x${"2".repeat(64)}`;
/** As long as a recipient's name can be. */
const LONG = "Strategic partners 1";

const address = (path: string, value: string): FieldCase => [`${path}.address`, value, ["", "0x12", `0x${"0".repeat(64)}`]];
const vesting = (path: string): readonly FieldCase[] => [
  [`${path}.cliff`, "1", [["60", `${path}.vest`]]],
  [`${path}.duration`, "12", [["", `${path}.vest`], ["99999", `${path}.vest`]]],
];

async function openFolds(root: Locator): Promise<void> {
  const closed = root.locator("h2 button[aria-expanded=false]:visible");
  while (await closed.count()) {
    await closed.first().click();
    await still(root.page());
  }
}

for (const viewport of SIZES) {
  const frame = viewport.width < 760 ? "phone" : "desktop";

  test(`${viewport.width}: nothing on Create a presale moves when a field turns wrong`, { timeout: 600_000 }, async (t) => {
    const { page } = await openHome(t, { frame, path: "/create", reducedMotion: true });
    await page.setViewportSize(viewport);
    const form = page.locator("#cr");
    const go = (name: string) => form.getByRole("button", { name, exact: true }).click();
    // Asking for the review with nothing filled in shows every error from here on.
    await go("Continue to raise");
    await go("Continue to details");
    await go("Continue to review");
    await form.locator('[data-err="name"]').getByText("Add a name").waitFor();

    await walkFields(form, [
      ["name", "Meridian", ["", "Sui"]],
      ["symbol", "MRDN", ["", "M", "SUI"]],
      ["supply", "1000000000", ["", "99999999999999"]],
    ]);
    for (const name of ["Burn only", "Fixed", "6", "9"]) await pressStays(form, name, form.getByRole("radio", { name, exact: true }));

    await go("Continue to raise");
    await openFolds(form);
    for (const id of ["split", "rsplit", "fees"]) await form.locator(`#cr-${id}`).getByRole("button", { name: "Add recipient" }).click();
    await form.locator("#cr-split").getByRole("button", { name: "Add recipient" }).click();
    for (const name of [/^Token split: Vesting/, /^Raise split: Vesting/, /^Presale buyers vesting/, /^Lift limits/]) await form.getByRole("switch", { name }).first().click();
    await form.getByRole("radiogroup", { name: "Who can join once limits lift" }).getByRole("radio", { name: "Anyone" }).click();
    const soon = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
    await walkFields(form, [
      ["target", "10000", ["", "999999999999"]],
      ["start_ms", soon, ["2024-01-01T00:00", "2099-01-01T00:00"]],
      ["max_wallets", "5000", ["", "9999999"]],
      ["wallet_cap", "500", [""]],
      ["min_commitment", "10", ["", "600"]],
      ["lift_max_wallets", "10000", ["", "10", "9999999"]],
      ["lift_min", "5", [""]],
      ["buyer_vesting.cliff", "1", [["60", "buyer_vesting.vest"]]],
      ["buyer_vesting.duration", "12", [["", "buyer_vesting.vest"], ["99999", "buyer_vesting.vest"]]],
      ["buyers_bps", "50", ["", ["90", null]]],
      ["pool_bps", "39", [""]],
      ["token_recipients.0.label", LONG, []],
      address("token_recipients.0", WALLET),
      ["token_recipients.0.bps", "5", [""]],
      ...vesting("token_recipients.0"),
      ["token_recipients.1.label", LONG, []],
      ["token_recipients.1.address", OTHER, ["", WALLET]],
      ["token_recipients.1.bps", "5", [""]],
      ["raise_recipients.0.label", LONG, []],
      address("raise_recipients.0", WALLET),
      ["raise_recipients.0.bps", "10", ["", ["99.9", "rsplit_total"]]],
      ...vesting("raise_recipients.0"),
      ["holders_bps", "30", [["", "fee_total"], ["99", "fee_total"]]],
      ["fee_recipients.0.bps", "60", [["1", "fee_total"]]],
      ["fee_recipients.1.label", LONG, []],
      address("fee_recipients.1", WALLET),
      ["fee_recipients.1.bps", "10", [""]],
    ]);
    const choice = (group: string, name: string) => form.getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name, exact: true });
    for (const [group, name] of [["Launch timing", "At target"], ["Launch timing", "At scheduled end"], ["Launch window", "14 days"], ["Launch window", "30 days"]] as const) await pressStays(form, name, choice(group, name));
    // These choose which fields there are, so only what stands above them must stay.
    for (const [group, name] of [["Who can join once limits lift", "Same wallets"], ["Who can join once limits lift", "Anyone"], ["Who can join", "Allowlist"], ["Who can join", "Anyone"]] as const) await pressHolds(form, name, choice(group, name));

    await go("Continue to details");
    await openFolds(form);
    await walkFields(form, [
      ["tagline", "Onchain FX for stablecoins on Sui", [["x".repeat(120), null]]],
      ["site", "meridian.finance", ["nope"]],
      ["x_handle", "meridian", ["not a handle!"]],
      ["telegram", "meridianfx", ["x"]],
      ["docs_url", "docs.meridian.finance", ["nope"]],
      ["audit_url", "meridian.finance/audit.pdf", ["nope"]],
    ]);
  });

  test(`${viewport.width}: nothing on Launch a coin moves when a field turns wrong`, { timeout: 600_000 }, async (t) => {
    const { page, wallet } = await openHome(t, { frame, path: "/launch", signedIn: true, reducedMotion: true });
    await page.setViewportSize(viewport);
    const form = page.locator("[data-launch-page]");
    const open = (name: RegExp) => form.getByRole("button", { name }).click();
    // Launch with nothing filled in opens nothing: it shows every error from here on.
    await form.locator("[data-launch]").click();
    await form.locator('[data-err="name"]').getByText("Add a name").waitFor();
    await logoMovesNothing(form);

    await walkFields(form, [
      ["name", "Northern Lights", [""]],
      ["symbol", "GLOW", ["", "1GLOW"]],
      // More than the wallet holds is said on the button.
      ["first_buy", "1", [["", null], ["99999999", null]]],
    ]);

    await open(/^Description/);
    await open(/^Creator fees/);
    await form.getByRole("button", { name: "Add fee wallet" }).click();
    await walkFields(form, [
      ["name", "Northern Lights", []],
      ["symbol", "GLOW", []],
      ["first_buy", "1", []],
      ["description", "Northern skies", []],
      ["tagline", "Look up", []],
      ["site", "glow.example.org", ["nope"]],
      ["x_handle", "northern", ["not a handle!"]],
      ["telegram", "northern", ["x"]],
      ["docs_url", "docs.example.org", ["nope"]],
      ["audit_url", "example.org/audit.pdf", ["nope"]],
      ["creator_fee_recipient", WALLET, ["0x12"]],
      ["creator_fee_bps", "50", [["90", "fee_total"], ["", "fee_total"]]],
      ["holders_fee_bps", "20", [["", "fee_total"]]],
      ["auto_lp_fee_bps", "10", [["", "fee_total"]]],
      ["burn_fee_bps", "10", [["", "fee_total"]]],
      ["fee_recipients.0.label", LONG, []],
      ["fee_recipients.0.address", OTHER, ["", "0x12"]],
      ["fee_recipients.0.bps", "10", [""]],
    ]);
    await open(/^Description/);
    await open(/^Creator fees/);

    await open(/^Advanced/);
    const top: readonly FieldCase[] = [["name", "Northern Lights", []], ["symbol", "GLOW", []], ["first_buy", "1", []]];
    await walkFields(form, [...top, ["virtual_quote", "300", [""]], ["graduation_target", "1000", [""]]]);
    await form.getByRole("tab", { name: "Supply" }).click();
    await form.getByRole("button", { name: "Add team wallet" }).click();
    await walkFields(form, [
      ...top,
      ["curve_bps", "70", ["", ["95", null]]],
      ["pool_bps", "20", [""]],
      ["sell_burn_bps", "1", ["80"]],
      ["recipients.0.label", LONG, []],
      ["recipients.0.address", WALLET, ["", "0x12"]],
      ["recipients.0.bps", "5", [""]],
    ]);
    assert.deepEqual(wallet.requests(), []);
  });
}

/** The logo's own note says it is missing until there is one; uploading it moves neither the names beside it nor the rows under it. */
async function logoMovesNothing(form: Locator): Promise<void> {
  const row = () => form.locator('[data-f="name"], [data-f="quote_type"], [data-f="first_buy"]').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().y + scrollY)));
  const before = await row();
  await form.locator('input[type="file"][accept*="gif"]').first().setInputFiles("public/blast-ui/coins/v1-wheels.jpg");
  await form.getByRole("button", { name: /^Replace logo/ }).waitFor();
  await still(form.page());
  assert.deepEqual(await row(), before, "a logo moves the fields beside it");
}
