import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";
import { QueryProvider } from "#web/lib/query/provider.tsx";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import type { SocialPresaleDetail } from "@blast/core/modules/social/contracts/presales.ts";

import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { SaleFacts } from "./SaleFacts";
import { SaleView } from "./SaleView";

/** What a presale fixes: rows behind Details while it raises, the coin's Terms tab once it trades. */

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const draw = (node: React.ReactNode) => renderToStaticMarkup(
  <QueryProvider client={createTestQueryClient()}><SocialViewerProvider callsign="kaimoreno" signedIn>{node}</SocialViewerProvider></QueryProvider>,
);
const render = (detail: SocialPresaleDetail) => draw(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />);

/** A list's rows, "label: value". */
const rowsOf = (html: string) => [...html.matchAll(/<div><dt>(?:<svg[^]*?<\/svg>)?([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd><\/div>/g)].map(([, label, value]) => `${label}: ${text(value).trim()}`);
const facts = (detail: SocialPresaleDetail, now = FIXTURE_NOW) => rowsOf(draw(<SaleFacts detail={detail} now={now} />));
const fact = (detail: SocialPresaleDetail, label: string) => facts(detail).find((row) => row.startsWith(`${label}: `))?.slice(label.length + 2) ?? null;

const mrdn = fixtureDetail("mrdn");
const withTerms = (over: Partial<NonNullable<SocialPresaleDetail["terms"]>>): SocialPresaleDetail => ({ ...mrdn, terms: { ...mrdn.terms!, ...over } });
const phase = (detail: SocialPresaleDetail, value: SocialPresaleDetail["presale"]["phase"]): SocialPresaleDetail => ({ ...detail, presale: { ...detail.presale, phase: value } });

test("Details says what the first screen leaves out, one figure a row", () => {
  const detail = withTerms({ buyer_vesting: null, trading_fee_ppm: 2_500, holder_fee_bps: 5_000, launch_window_ms: 86_400_000, burnable: false, hard_cap: false });
  assert.deepEqual(facts(detail).slice(0, -3), [
    "Name: Meridian", "Opened: 2 Oct ’26", "Closes: 4 Oct ’26", "Launches by: 5 Oct ’26", "Who can join: Anyone", "Per wallet: 10 USDC to 25,000 USDC",
    "Above target: Shared out, rest refunded", "Your money: Locked until launch", "Your coins: At launch", "Team lock: 12 mo, 3-mo cliff",
    "Trades on: Cetus", "Pool liquidity: Locked forever", "Trading fee: 0.25%", "Holders get: 50% of the fees", "Supply: Fixed",
  ]);
  assert.deepEqual(facts(detail).slice(-3).map((row) => row.split(":")[0]), ["Coin address", "Creator wallet", "Audit"]);
});

test("what could not be read has no row and promises nothing", () => {
  const unread = facts({ ...mrdn, presale: { ...mrdn.presale, hard_cap: null }, terms: null }).map((row) => row.split(":")[0]);
  for (const label of ["Launches by", "Above target", "Stops at target", "Your coins", "Pool liquidity", "Trading fee", "Holders get", "Supply"]) assert.ok(!unread.includes(label), label);
  assert.equal(fact(withTerms({ hard_cap: null }), "Stops at target"), null);
});

test("a sale that ended below its target promises no launch in its Details, settled or not", () => {
  const short = { ...withTerms({ launch_window_ms: 86_400_000 }), presale: { ...mrdn.presale, end_ms: FIXTURE_NOW } };
  const labels = facts(short).map((row) => row.split(":")[0]);
  for (const label of ["Launches by", "Your coins", "Pool liquidity"]) assert.ok(!labels.includes(label), label);
});

test("the holders' part of the fees is cut, never rounded up", () => {
  assert.equal(fact(withTerms({ holder_fee_bps: 4_296 }), "Holders get"), "42.9% of the fees");
});

test("a cancelled sale's Details have no launch, no lock and no target rule", () => {
  assert.deepEqual(facts(phase(withTerms({ buyer_vesting: null, launch_window_ms: 1 }), "cancelled")).map((row) => row.split(":")[0]), ["Name", "Opened", "Closed", "Who can join", "Per wallet", "Coin address", "Creator wallet", "Audit"]);
});

test("a cap that starts later says from when, and what happens to money past the target before then", () => {
  const over = { raised_atoms: (BigInt(mrdn.presale.target_atoms) + 1n).toString(), hard_cap: true };
  const from = mrdn.presale.start_ms + 60_000;
  // The list's own cap lifts with it where no phase is open to everyone: the sale says for itself when its cap begins.
  for (const terms of [{ public_buy: { from_ms: mrdn.presale.start_ms, min_atoms: "1", hard_cap_from_ms: from } }, { hard_cap_from_ms: from }]) {
    const detail = withTerms({ hard_cap: true, ...terms });
    assert.match(fact(detail, "Stops at target")!, /^From /);
    assert.equal(fact(detail, "Above target before then"), "Shared out, rest refunded");
    assert.equal(fact({ ...detail, presale: { ...detail.presale, ...over } }, "Above target"), "Shared out, rest refunded");
  }
  assert.equal(fact(withTerms({ hard_cap: true }), "Stops at target"), "Yes");
});

test("a list sale says how many are on its list, then that anyone may join", () => {
  const opens = FIXTURE_NOW + 1_000;
  const list: SocialPresaleDetail = { ...withTerms({ eligibility: { kind: "allowlisted", wallets: 10_001 }, public_buy: { from_ms: opens, min_atoms: "10000000", hard_cap_from_ms: null } }),
    presale: { ...mrdn.presale, allowlisted: true, min_commitment_atoms: null, min_commitment_usd: null, wallet_cap_atoms: null, wallet_cap_usd: null } };
  const who = (now: number) => facts(list, now).filter((row) => /^(Who can join|Open to everyone|Per wallet)/.test(row));
  assert.deepEqual(who(FIXTURE_NOW), ["Who can join: Allowlist, 10,001 wallets", "Open to everyone: 3 Oct ’26", "Per wallet: Its own limit"]);
  assert.deepEqual(who(opens), ["Who can join: Anyone", "Open to everyone: Since 3 Oct ’26", "Per wallet: From 10 USDC"]);
});

test("the team's lock names the exact schedule, in minutes too, or says it is not confirmed", () => {
  const lock = (team_vesting: SocialPresaleDetail["team_vesting"]) => fact({ ...mrdn, team_vesting }, "Team lock");
  assert.equal(lock({ start_ms: FIXTURE_NOW, cliff_end_ms: FIXTURE_NOW + 60_000, end_ms: FIXTURE_NOW + 300_000 }), "5 min, 1-min cliff");
  assert.equal(lock({ ...mrdn.team_vesting!, cliff_end_ms: mrdn.team_vesting!.start_ms }), "12 mo");
  const { supply } = mrdn.terms!;
  const unset = withTerms({ supply: { ...supply, recipients: supply.recipients.map((recipient) => ({ ...recipient, vesting: null })) } });
  assert.equal(fact({ ...unset, team_vesting: null }, "Team lock"), "Not confirmed yet");
});

test("a buyer's own lock is a length from their claim", () => {
  const coins = (cliff_ms: string, duration_ms: string) => fact(withTerms({ buyer_vesting: { cliff_ms, duration_ms } }), "Your coins");
  assert.equal(coins("86400000", "604800000"), "1 d to 1 wk after you claim");
  assert.equal(coins("0", "604800000"), "over 1 wk after you claim");
});

test("the scheduled time stands in for an unread opening, and an unknown one is not a date", () => {
  const opened = (opened_ms: number | null, start_ms = Date.UTC(2026, 8, 20)) => fact({ ...mrdn, presale: { ...mrdn.presale, opened_ms, start_ms } }, "Opened");
  assert.deepEqual([opened(Date.UTC(2026, 8, 21)), opened(null), opened(null, 0)], ["21 Sept ’26", "20 Sept ’26", "Not open yet"]);
});

test("a launched coin's Rules say the raise's rules in the same words as the sale did", () => {
  const { presale } = fixtureDetail("kstl");
  const fixed = { wallet_cap_atoms: presale.min_commitment_atoms, wallet_cap_usd: presale.min_commitment_usd };
  for (const over of [{}, fixed]) {
    const detail = fixtureDetail("kstl");
    const sale = { ...detail, presale: { ...detail.presale, ...over } };
    const html = render(phase(sale, "trading"));
    const card = html.slice(html.search(/<h2 id="rules-/));
    const rules = rowsOf(card.slice(0, card.indexOf("</section>")));
    const before = facts(phase(sale, "open"));
    for (const label of ["Who can join", "Per wallet", "Above target"]) {
      const row = rules.find((each) => each.startsWith(label));
      assert.ok(row && before.includes(row), `${label}: ${row}`);
    }
  }
});

test("a launched coin keeps its own cards", () => {
  const coin = render({ ...fixtureDetail("kstl"), vesting: null, team_vesting: null });
  assert.match(text(coin), /Tokenomics .*Total supply 1B KSTL .*45% Buyers Presale buyers 45%.*Where the money goes.*Rules/);
  assert.doesNotMatch(coin, /trading-vesting/);
});

test("buyer totals are visible outside trading history, including completed releases and unavailable terms", () => {
  const base = fixtureDetail("kstl");
  const buyer_vesting = { schedules: 251, total: "900000000000000001", claimed: "250000000000000001", remaining: "650000000000000000" };
  const html = render({ ...base, buyer_vesting, terms: { ...base.terms!, buyer_vesting: { cliff_ms: "0", duration_ms: "604800000" } } });
  const section = html.search(/>Buyer vesting<\/h2>/);
  assert.ok(section > html.indexOf('id="coin-details"') && html.includes('id="coin-details"'));
  assert.equal(html.match(/>Buyer vesting<\/h2>/g)?.length, 1);
  assert.match(text(html), /Schedules 251 In vesting ≈ 900.00M KSTL Released ≈ 250.00M KSTL Still to come ≈ 650.00M KSTL/);
  const unavailable = text(render({ ...base, buyer_vesting, terms: null }));
  assert.match(unavailable, /buyer schedule is unavailable/);
  assert.match(unavailable, /Released ≈ 250.00M KSTL/);
  const disabled = text(render({ ...base, terms: { ...base.terms!, buyer_vesting: null } }));
  assert.doesNotMatch(disabled, /No buyer vesting/);
  assert.doesNotMatch(disabled, /Schedules 0|Released 0/);
});
