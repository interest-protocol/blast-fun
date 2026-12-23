import assert from "node:assert/strict";
import { readFileSync } from "#web/test/css-design-px.ts";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";
import { QueryProvider } from "#web/lib/query/provider.tsx";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import type { SocialPresaleDetail } from "@blast/core/modules/social/contracts/presales.ts";

import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { SaleView } from "./SaleView";

/**
 * R3-90 as the Sale board draws it: one grid of pairs — Tokenomics beside
 * Where the money goes, Rules beside Terms — then Buyer vesting when buyers
 * have a schedule; one column at ≤760 px.
 */

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const render = (detail: SocialPresaleDetail, client = createTestQueryClient()) => renderToStaticMarkup(
  <QueryProvider client={client}>
    <SocialViewerProvider callsign="kaimoreno" signedIn>
      <SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />
    </SocialViewerProvider>
  </QueryProvider>,
);

/** The terms grid's markup: from its opening tag to the end of the page's sections. */
function grid(html: string): string {
  const start = html.search(/<div class="[^"]*\bsale-grid\b[^"]*">/);
  assert.ok(start >= 0, "the page draws one terms grid");
  return html.slice(start);
}

/** Each card of the grid (up to the About card that follows it): its heading and its rows (label → value). */
function cards(html: string) {
  const markup = grid(html);
  const end = markup.search(/<h2 id="about-/);
  return (end < 0 ? markup : markup.slice(0, end)).split(/<section /).slice(1).map((part) => ({
    title: part.match(/<h2 id="[^"]+">([^<]+)<\/h2>/)?.[1],
    rows: [...part.matchAll(/<div><dt>([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd><\/div>/g)].map(([, label, value]) => `${label}: ${text(value).trim()}`),
  })).filter(({ title }) => title);
}

/** The Terms card's rows. */
function termsRows(html: string): string[] {
  const card = html.slice(html.search(/<h2 id="terms-/));
  return [...card.slice(0, card.indexOf("</section>")).matchAll(/<div><dt>([^<]+)<\/dt><dd[^>]*>([\s\S]*?)<\/dd><\/div>/g)].map(([, label, value]) => `${label}: ${text(value).trim()}`);
}

test("R3-90-AC-1 (the Sale board): Tokenomics beside Where the money goes, Rules beside Terms, then Buyer vesting while its schedule is unread", () => {
  const html = render(fixtureDetail("mrdn"));
  assert.equal(html.match(/<div class="[^"]*\bsale-grid\b[^"]*">/g)?.length, 1);
  assert.deepEqual(cards(html).map(({ title }) => title), ["Tokenomics", "Where the money goes", "Rules", "Terms", "Buyer vesting"]);
  const words = text(grid(html));
  assert.match(words, /Tokenomics Presale buyers 45% 450M MRDN Liquidity pool Locked forever 30% 300M MRDN Team Vesting 20% 200M MRDN/);
  assert.match(words, /Rules Per wallet 10 USDC to 25,000 USDC Above target Split by share, excess refunded Under target Full refund Withdrawals Not allowed Commit fee None/);
  assert.deepEqual(termsRows(html), ["Opened: 2 Oct ’26", "Backers’ entry MCap: 556K USDC", "Launch MCap: 625K USDC", "Team vesting: Vests 12 mo, 3-mo cliff"]);
  assert.doesNotMatch(words, /Value at presale price|Soft cap|Hard cap|Team unlocks/, "the old footers and team card fold into Rules and Terms");
});

test("both allocation breakdowns use rows with ink and grey dots and no segmented bars", () => {
  const markup = grid(render(fixtureDetail("mrdn")));
  assert.doesNotMatch(markup, /\bsplit-bar\b/);
  const colors = [...markup.matchAll(/style="[^"]*background:\s*([^;"]+)/g)].map(([, color]) => color.trim());
  assert.ok(colors.length >= 6, "both split cards draw their parts");
  for (const color of colors) assert.match(color, /^var\(--(ink|ink-tint-[123]|faint)\)$/, color);
});

test("R3-90-AC-1: a vesting raise recipient's note is `Vests`, capitalised as the gate's", () => {
  const mrdn = fixtureDetail("mrdn");
  const terms = mrdn.terms!;
  const vesting = terms.supply.recipients[0].vesting;
  const html = render({ ...mrdn, terms: { ...terms, raise: { ...terms.raise, recipients: terms.raise.recipients.map((recipient) => ({ ...recipient, vesting })) } } });
  assert.match(text(grid(html)), /Where the money goes At target Liquidity pool 75% 187,500 USDC Team Vests 23% 57,500 USDC/);
});

test("R3-90-AC-1: without terms the grid holds Rules, Terms with an explicit team state and Buyer vesting", () => {
  const bare = render({ ...fixtureDetail("mrdn"), terms: null });
  assert.doesNotMatch(text(bare), /Total supply/);
  assert.deepEqual(cards(bare).map(({ title }) => title), ["Rules", "Terms", "Buyer vesting"]);
  assert.deepEqual(termsRows(bare), ["Opened: 2 Oct ’26", "Team vesting: Vests 12 mo, 3-mo cliff"]);
  const coin = render({ ...fixtureDetail("kstl"), vesting: null, team_vesting: null });
  assert.match(text(coin), /Tokenomics.*Where the money goes.*Rules/);
  assert.doesNotMatch(coin, /sale-grid|trading-vesting/);
});

test("R3-90-AC-2: `burnable` and the hard cap come from the terms read; an unknown cap says nothing over the target", () => {
  const mrdn = fixtureDetail("mrdn");
  const read = (burnable: boolean | null, hardCap: boolean | null) => {
    const html = render({ ...mrdn, presale: { ...mrdn.presale, hard_cap: null }, terms: { ...mrdn.terms!, burnable, hard_cap: hardCap } });
    const supply = text(html).match(/Launches on Cetus Total supply (.*?) Tokenomics/)?.[1];
    const fundingRule = cards(html).find(({ title }) => title === "Rules")!.rows.find((row) => /^(Funding cap|Above target):/.test(row)) ?? null;
    return { supply, fundingRule };
  };
  assert.deepEqual(read(true, true), { supply: "1B · Burnable", fundingRule: "Funding cap: 250,000 USDC" });
  assert.deepEqual(read(false, false), { supply: "1B · Fixed", fundingRule: "Above target: Split by share, excess refunded" });
  // Not read yet: the supply without the word, and no claim about the cap.
  assert.deepEqual(read(null, null), { supply: "1B", fundingRule: null });
});

test("the Sale board's Terms: the migration pool's trading fee from millionths, omitted without one (Aftermath, not indexed)", () => {
  const mrdn = fixtureDetail("mrdn");
  const fee = (trading_fee_ppm: number | null | undefined) => termsRows(render({ ...mrdn, terms: { ...mrdn.terms!, trading_fee_ppm } })).find((row) => row.startsWith("Trading fee")) ?? null;
  assert.equal(fee(2_500), "Trading fee: 0.25%");
  assert.equal(fee(10_000), "Trading fee: 1%");
  assert.equal(fee(500), "Trading fee: 0.05%");
  assert.deepEqual(termsRows(render({ ...mrdn, terms: { ...mrdn.terms!, trading_fee_ppm: 2_500 } })).map((row) => row.split(":")[0]), ["Opened", "Backers’ entry MCap", "Launch MCap", "Team vesting", "Trading fee"]);
  assert.equal(fee(null), null);
  assert.equal(fee(undefined), null);
});

test("the board grid's CSS: two stretched columns 16px apart, 48px legend rows, rows set apart by space, one column at ≤760 px", () => {
  const css = readFileSync(new URL("./presales.module.css", import.meta.url), "utf8");
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf("}", at));
  };
  assert.match(rule(":global([data-blast-ui]) .sale-grid"), /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); align-items: stretch; gap: 16px;/);
  assert.match(rule(":global([data-blast-ui]) .sale-card"), /display: flex; flex-direction: column; gap: 14px;.* padding: 20px 22px;/);
  assert.match(rule(":global([data-blast-ui]) .sale-card .sl"), /min-height: 48px;/);
  assert.match(rule(":global([data-blast-ui]) .sale-card .kv"), /gap: 12px;/);
  assert.doesNotMatch(rule(":global([data-blast-ui]) .sale-card .kv > div"), /box-shadow|border-bottom/);
  assert.match(css, /:global\(\[data-blast-ui\]\) \.sale-grid \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});

test("minute schedules keep the team row and name the cliff and end in minutes", () => {
  const sale = fixtureDetail("mrdn");
  const vesting = { start_ms: FIXTURE_NOW, cliff_end_ms: FIXTURE_NOW + 60_000, end_ms: FIXTURE_NOW + 300_000 };
  assert.deepEqual(termsRows(render({ ...sale, team_vesting: vesting })).at(-1), "Team vesting: Vests 5 min, 1-min cliff");
  // Once trading, the team's card says it in words when it has no schedule to draw.
  const kstl = fixtureDetail("kstl");
  const client = createTestQueryClient();
  for (const { address } of kstl.terms!.supply.recipients) client.setQueryData(["blast", "vesting", "search", address, "first"], { schedules: [], next: null });
  const html = text(render({ ...kstl, team_vesting: vesting }, client));
  assert.match(html, /Team vesting Nothing unlocks for 1 min\. Then 20% unlocks at once/);
});

test("buyers paid in full at claim get a Terms row; a schedule, or terms that could not be read, get the Buyer vesting card", () => {
  const mrdn = fixtureDetail("mrdn");
  const read = (detail: SocialPresaleDetail) => {
    const html = render(detail);
    return { card: cards(html).some(({ title }) => title === "Buyer vesting"), row: termsRows(html).find((row) => row.startsWith("Buyer vesting")) ?? null };
  };
  const vesting = (buyer_vesting: { cliff_ms: string; duration_ms: string } | null): SocialPresaleDetail => ({ ...mrdn, terms: { ...mrdn.terms!, buyer_vesting }, buyer_vesting: undefined });
  assert.deepEqual(read(vesting(null)), { card: false, row: "Buyer vesting: None, paid in full at claim" });
  assert.deepEqual(read(vesting({ cliff_ms: "0", duration_ms: "604800000" })), { card: true, row: null });
  assert.deepEqual(read({ ...mrdn, terms: null }), { card: true, row: null });
  const refunded = vesting(null);
  assert.deepEqual(read({ ...refunded, presale: { ...refunded.presale, phase: "cancelled" } }), { card: false, row: null }, "a cancelled sale promises no tokens");
  const abandoned = vesting({ cliff_ms: "0", duration_ms: "604800000" });
  assert.deepEqual(read({ ...abandoned, presale: { ...abandoned.presale, phase: "cancelled" } }), { card: false, row: null }, "nor the schedule it never started");
  const kept = { ...abandoned, buyer_vesting: { schedules: 1, total: "1000", claimed: "0", remaining: "1000" }, presale: { ...abandoned.presale, phase: "cancelled" as const } };
  const words = text(grid(render(kept)));
  assert.match(words, /Buyer vesting In buyer schedules/, "a schedule that exists keeps its balances");
  assert.doesNotMatch(words, /Starts when each buyer claims|Linear from your claim|paid in full/);
});

test("a graduated coin's Terms say the raise's rules in the same words as the sale did", () => {
  const rules = (key: string, phase: "open" | "trading", over: Partial<SocialPresaleDetail["presale"]> = {}) => {
    const detail = fixtureDetail(key);
    const html = render({ ...detail, presale: { ...detail.presale, ...over, phase } });
    const card = html.slice(html.search(/<h2 id="rules-/));
    return text(card.slice(0, card.indexOf("</section>"))).trim();
  };
  const { presale } = fixtureDetail("kstl");
  const fixed = { wallet_cap_atoms: presale.min_commitment_atoms, wallet_cap_usd: presale.min_commitment_usd };
  for (const over of [{}, fixed]) assert.equal(rules("kstl", "trading", over), rules("kstl", "open", over));
  assert.match(rules("kstl", "trading"), /Above target Split by share, excess refunded/);
  assert.match(rules("kstl", "trading", fixed), /Per wallet \d+ USDC (Above|Can|Under)/);
});

test("Terms says when the sale opened, and a cancelled sale without readable terms draws no empty card", () => {
  const mrdn = fixtureDetail("mrdn");
  const opened = (opened_ms: number | null) => termsRows(render({ ...mrdn, presale: { ...mrdn.presale, opened_ms, start_ms: Date.UTC(2026, 8, 20) } })).find((row) => row.startsWith("Opened"));
  assert.match(opened(Date.UTC(2026, 8, 21))!, /21 Sept ’26/);
  assert.match(opened(null)!, /20 Sept ’26/, "the scheduled time stands in for an unread opening");
  assert.equal(termsRows(render({ ...mrdn, presale: { ...mrdn.presale, opened_ms: null, start_ms: 0 } })).some((row) => row.startsWith("Opened")), false, "an unknown opening is left out");
  const cancelled = render({ ...mrdn, terms: null, presale: { ...mrdn.presale, phase: "cancelled" } });
  assert.deepEqual(cards(cancelled).map(({ title }) => title), ["Rules"]);
});

test("buyer vesting rules disclose the schedule before a claim creates a vesting object", () => {
  const detail = fixtureDetail("mrdn");
  const html = render({ ...detail, terms: { ...detail.terms!, buyer_vesting: { cliff_ms: "86400000", duration_ms: "604800000" } } });
  assert.match(text(grid(html)), /Buyer vesting Starts when each buyer claims Fully vested after 1 wk Cliff 1 d Unlocks Linear from your claim/);
});

test("buyer totals are visible outside trading history, including completed releases and unavailable terms", () => {
  const base = fixtureDetail("kstl");
  const buyer_vesting = { schedules: 251, total: "900000000000000001", claimed: "250000000000000001", remaining: "650000000000000000" };
  const html = render({ ...base, buyer_vesting, terms: { ...base.terms!, buyer_vesting: { cliff_ms: "0", duration_ms: "604800000" } } });
  const section = html.search(/>Buyer vesting<\/h2>/);
  assert.ok(section > html.indexOf('id="coin-details"') && html.includes('id="coin-details"'));
  assert.equal(html.match(/>Buyer vesting<\/h2>/g)?.length, 1);
  assert.match(text(html), /In buyer schedules ≈ 900.00M KSTL Released to buyers ≈ 250.00M KSTL Unclaimed ≈ 650.00M KSTL/);
  assert.match(text(html), /251 buyer schedules started/);
  const unavailable = text(render({ ...base, buyer_vesting, terms: null }));
  assert.match(unavailable, /buyer schedule is unavailable/);
  assert.match(unavailable, /Released to buyers ≈ 250.00M KSTL/);
  const disabled = text(render({ ...base, terms: { ...base.terms!, buyer_vesting: null } }));
  assert.doesNotMatch(disabled, /Tokens paid in full at claim/);
  assert.doesNotMatch(disabled, /No buyer vesting/);
  assert.doesNotMatch(disabled, /Released to buyers 0/);
});
