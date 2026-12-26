import assert from "node:assert/strict";
import { listedType } from "../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { renderToStaticMarkup } from "react-dom/server";

import { CLAIM_IDLE, claimSettled, type ClaimView } from "#web/components/social/claim/claims.ts";
import type { Claims } from "#web/components/social/claim/use-claims.tsx";
import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";

import { inApp } from "../../../test/fixtures/presale-pages/sale-page.ts";
import { FIXTURE_NOW, fixtureDetail, fixtureId, fixtureMine, fixtureViewer } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { SaleAside, SideBox } from "./SaleAside";
import { SaleView } from "./SaleView";

// What a reader hears: an image is read by its label (the Verified check), the rest by its text.
const text = (html: string) => html.replace(/<style[^>]*>[^<]*<\/style>/g, " ").replace(/<(?=[^>]*\brole="img")[^>]*\baria-label="([^"]*)"[^>]*>/g, " $1 ").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const signedIn = (node: React.ReactNode, mine = fixtureMine()) => {
  const queries = createTestQueryClient();
  queries.setQueryData([...queryKeys.me.presaleViewerAll, "mine"], mine);
  const entries = fixtureViewer();
  for (const id of Object.keys(entries)) queries.setQueryData(queryKeys.me.presaleViewer([id]), { presales: entries });
  queries.setQueryData(queryKeys.me.presaleViewer(Object.keys(entries)), { presales: entries });
  return withQueryClient(queries, <SocialViewerProvider callsign="kaimoreno" signedIn>{node}</SocialViewerProvider>);
};

/** A visitor: nobody is signed in. */
const signedOut = (node: React.ReactNode) => withQueryClient(createTestQueryClient(), inApp(node));

test("a newly migrated Bluefin sale shows its claimable amount before any price exists", () => {
  const base = fixtureDetail("kstl");
  const detail = { ...base, presale: { ...base.presale, venue: "bluefin", price_usd: null, presale_price_usd: null, presale_price_quote: null, multiple: null } };
  const entry = { ...fixtureViewer()[fixtureId("kstl")]!, mine: { ...fixtureViewer()[fixtureId("kstl")]!.mine!, claimed: false, claimable_tokens: "440000000000000000", claimed_tokens: "0" } };
  const claims: Claims = { available: true, supports: () => true, view: () => CLAIM_IDLE, run: () => undefined };
  const html = renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={detail} entry={entry} now={FIXTURE_NOW} />));
  assert.match(text(html), /Ready to claim Claim 440M KSTL/, "the button names what it pays, once");
  assert.doesNotMatch(text(html), /Trade KSTL/, "entitlements do not launch a second trade flow");
  assert.doesNotMatch(text(html), /\$0|Your KSTL —/);
  for (const [state, label] of [["claiming", /Claiming 440M KSTL/], ["done", /Claim confirmed.*440M KSTL.*Updating balances/]] as const) {
    const active = { ...claims, view: () => state === "claiming" ? { state } : { state, digest: "confirmed" } };
    const box = text(renderToStaticMarkup(signedIn(<SideBox claims={active} detail={detail} entry={entry} now={FIXTURE_NOW} />)));
    assert.match(box, label);
    assert.equal(/Ready to claim/.test(box), state === "claiming", "a confirmed claim is no longer ready");
  }
  const empty = { ...entry, mine: { ...entry.mine, claimable_tokens: "0" } };
  const atTarget = { ...detail, presale: { ...detail.presale, raised_atoms: detail.presale.target_atoms } };
  assert.doesNotMatch(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={atTarget} entry={empty} now={FIXTURE_NOW} />)), /data-claim="claim_tokens"/);
  const oversubscribed = { ...detail, presale: { ...detail.presale, raised_atoms: (BigInt(detail.presale.target_atoms) * 2n).toString() } };
  // One atom over the target rounds every ordinary share of it down to nothing.
  const atomOver = { ...detail, presale: { ...detail.presale, raised_atoms: (BigInt(detail.presale.target_atoms) + 1n).toString() } };
  assert.doesNotMatch(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={atomOver} entry={empty} now={FIXTURE_NOW} />)), /data-claim="claim_tokens"/);
  assert.doesNotMatch(text(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={atomOver} entry={entry} now={FIXTURE_NOW} />))), /Refund included/);
  const refund = renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={oversubscribed} entry={empty} now={FIXTURE_NOW} />));
  assert.match(refund, /data-claim="claim_tokens" class="k-btn pri[^"]*" type="button">Claim [\d,.]+ USDC back<\/button>/);
  // Tokens and a refund arrive in one claim, and the card says so.
  assert.match(text(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={oversubscribed} entry={entry} now={FIXTURE_NOW} />))), /Ready to claim Refund included Claim 440M KSTL/);
  // This wallet has claimed and another linked one has not: the box says so instead of an empty allocation.
  const alreadyClaimed = { ...empty, mine: { ...empty.mine, claim_wallet_claimed: true, claim_wallet_participated: true } };
  assert.equal(text(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={oversubscribed} entry={alreadyClaimed} now={FIXTURE_NOW} />))).trim(), "Another linked wallet still has a claim here. Switch to it to claim.");
  // The wallet in use backed the sale with too little to be owed anything, and another backed it with more.
  const dust = { ...empty, mine: { ...empty.mine, claim_wallet_participated: true, claim_wallet_claimed: false, claim_wallet_commitment_atoms: "0", commitment_atoms: "250000000" } };
  assert.equal(text(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={oversubscribed} entry={dust} now={FIXTURE_NOW} />))).trim(), "Another linked wallet still has a claim here. Switch to it to claim.");
  const otherWallet = { ...empty, mine: { ...empty.mine, claim_wallet_participated: false } };
  assert.doesNotMatch(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={oversubscribed} entry={otherWallet} now={FIXTURE_NOW} />)), /data-claim="claim_tokens"/);
  const vesting = { ...oversubscribed, terms: { ...detail.terms!, buyer_vesting: { cliff_ms: "86400000", duration_ms: "604800000" } } };
  const vestingRefund = renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={vesting} entry={empty} now={FIXTURE_NOW} />));
  assert.match(vestingRefund, /data-claim="claim_tokens" class="k-btn pri[^"]*" type="button">Claim [\d,.]+ USDC back<\/button>/);
  assert.doesNotMatch(text(vestingRefund), /starts your vesting|Start vesting/);
  const refunded = { ...empty, mine: { ...empty.mine, claimed: true, claim_wallet_claimed: true, claimed_tokens: "0" } };
  assert.equal(text(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={vesting} entry={refunded} now={FIXTURE_NOW} />))).trim(), "Refund claimed.", "no tokens start no schedule");
  // A wallet read that failed says so and can be asked again, instead of a claim without a button.
  const unread = { ...claims, supports: () => false, retryWallet: () => undefined };
  assert.match(text(renderToStaticMarkup(signedIn(<SideBox claims={unread} detail={detail} entry={entry} now={FIXTURE_NOW} />))), /Ready to claim .*Try again Your wallet couldn’t load\./);
});

test("graduated sales leave the shell rail empty for the shared coin ticket", () => {
  const html = renderToStaticMarkup(signedIn(<SaleAside detail={fixtureDetail("kstl")} kit={null} nowMs={FIXTURE_NOW} />));
  assert.equal(html, "");

  assert.doesNotMatch(html, /coin-followed|coin-faces/);
  assert.doesNotMatch(text(html), /you follow,? holds?/);
});

test("an open sale's box waits as the whole purchase form, without the trading form placeholder", () => {
  const html = renderToStaticMarkup(signedIn(<SaleAside detail={fixtureDetail("mrdn")} kit={null} nowMs={FIXTURE_NOW} />));
  assert.match(text(html), /You pay .*You get .*You put in 100 USDC If target met ≈ .*Tokens unlock.*Your money is locked until launch\. Details Buy MRDN Loading presale terms/);
  assert.doesNotMatch(html, /aria-label="Loading trading form"/);
});

test("a raising sale's page is its first screen, then its quiet rows, each fact once", () => {
  const mrdn = fixtureDetail("mrdn");
  const viewer = fixtureViewer()[fixtureId("mrdn")];
  const words = text(renderToStaticMarkup(signedIn(<SaleView detail={mrdn} nowMs={FIXTURE_NOW} viewerEntry={viewer} />))).trim();
  assert.equal(words, "$MRDN Verified by Luca Romano You can buy 6h 12m left · You put in 100 USDC Market cap you buy at $556K Trading starts at $625K +12% Your coins: lock unknown "
    + "73% full 250,000 USDC Not full by the end: all your money back Risk High · team 25.0% Coins and money 1B coins Backers 7 you follow · 1,012 Details");

  // Once the sale closes the box says what the viewer put in, and only a total read after the end settles a missed target.
  const ended = (raised_atoms: string, readAt = mrdn.presale.end_ms) => text(renderToStaticMarkup(signedIn(<SideBox detail={{ ...mrdn, as_of: { ...mrdn.as_of!, timestamp_ms: readAt }, presale: { ...mrdn.presale, raised_atoms } }} entry={viewer} now={mrdn.presale.end_ms + 1} />)));
  assert.match(ended(mrdn.presale.target_atoms), /You put in 100 USDC You get ≈ [\d,]+ MRDN Tokens unlock — $/);
  assert.match(ended(String(BigInt(mrdn.presale.target_atoms) - 1n)), /You put in 100 USDC You get Full refund $/, "one atom short of its target, a sale that ended gives everything back");
  assert.match(ended("0", mrdn.presale.end_ms - 1), /You put in 100 USDC If target met ≈ [\d,]+ MRDN Tokens unlock/, "a last buy may be missing, so nothing is refunded yet");
});

test("the sale header names its creator and links their profile, with a wallet fallback", () => {
  const detail = fixtureDetail("mrdn");
  const head = (over: Partial<typeof detail>) => JSDOM.fragment(renderToStaticMarkup(<SaleView detail={{ ...detail, ...over }} nowMs={FIXTURE_NOW} viewerEntry={null} />)).querySelector(".sale-head")!;
  assert.match(head({}).textContent!, /by Luca Romano/);
  assert.ok(head({}).querySelector('a[href="/@lucaromano"]'));
  const { wallet } = detail.creator!;
  assert.match(head({ creator: { wallet, account: { ...detail.creator!.account!, display_name: null } } }).textContent!, /by @lucaromano/);
  const unnamed = head({ creator: { wallet, account: null } });
  assert.match(unnamed.querySelector("button[aria-label$='Copy creator address']")!.textContent!, /^0x[\da-f]{4}…[\da-f]{4}$/);
  assert.doesNotMatch(unnamed.textContent!, /lucaromano|Luca Romano/);
  assert.doesNotMatch(head({ creator: null }).textContent!, /\bby\b/);
});

test("a team nobody confirmed is said beside the maker; a confirmed one has the one verified mark", () => {
  const head = (key: string) => {
    const document = JSDOM.fragment(renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail(key)} nowMs={FIXTURE_NOW} viewerEntry={null} />)));
    return { warned: /team not confirmed/.test(document.querySelector(".sale-head")!.textContent!), marks: document.querySelectorAll("[data-coin-identity] h1 .coinVerified").length };
  };
  assert.deepEqual(head("mrdn"), { warned: false, marks: 1 });
  assert.deepEqual(head("ondn"), { warned: true, marks: 0 });
  const trading = text(renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail("kstl")} nowMs={FIXTURE_NOW} viewerEntry={null} />)));
  assert.match(trading, /Verified/);
  assert.doesNotMatch(trading, /LP locked|Locked forever/);
});

test("a trading sale is a coin page, which drops the phone tab bar; an open sale is not", () => {
  const page = (key: string) => renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail(key)} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(page("kstl"), /data-coin-page="" data-graduated-presale=""/);
  assert.doesNotMatch(page("mrdn"), /data-coin-page/);
});

test("each phase's side box says what the viewer can do, or what they put in and what it gets", () => {
  const box = (key: string, signed = true) => text(renderToStaticMarkup(signed
    ? signedIn(<SideBox detail={fixtureDetail(key)} entry={fixtureViewer()[fixtureId(key)]} now={FIXTURE_NOW} />)
    : signedOut(<SideBox detail={fixtureDetail(key)} entry={null} now={FIXTURE_NOW} />))).trim();
  assert.match(box("sabl"), /^Buy SABL You pay .*Your money is locked until launch\. Details Opens in 11d 0h/);
  assert.equal(box("cblt"), "You put in 500 USDC You get ≈ 401,413 CBLT Tokens unlock — Comes back 98.587026 USDC");
  assert.match(box("kstl"), /Allocation 600K KSTL Current value \$1,260/);
  assert.equal(box("kstl", false), "");
  assert.match(box("hlcn"), /^Claim 250 USDC back/);
  assert.equal(box("hlcn", false), "Did you buy? Sign in to check");
});

test("an ended sale says the viewer has no commitment only once their position is read", () => {
  const box = (key: string, status: "loading" | "ready" | "error") => {
    const detail = fixtureDetail(key);
    const ended = { ...detail, presale: { ...detail.presale, phase: key === "hlcn" ? "cancelled" as const : "closed" as const } };
    return renderToStaticMarkup(signedIn(<SideBox detail={ended} entry={null} now={FIXTURE_NOW} position={status} />));
  };
  for (const key of ["hlcn", "mrdn"]) {
    assert.equal(text(box(key, "ready")).trim(), "You didn’t buy in this sale.");
    assert.match(box(key, "loading"), /aria-busy="true"/);
    assert.doesNotMatch(box(key, "loading").replace(/<[^>]*aria-hidden="true"[^>]*>[^<]*/g, ""), /You didn’t buy|000/, "a placeholder, not an answer");
    assert.equal(text(box(key, "error")).trim(), "What you put in couldn’t load.");
    assert.doesNotMatch(box(key, "error"), /role="alert"|<button/, "the main column owns the alert and its one Try again");
  }
  const backed = fixtureDetail("mrdn");
  const committed = text(renderToStaticMarkup(signedIn(<SideBox detail={{ ...backed, presale: { ...backed.presale, phase: "closed" } }} entry={fixtureViewer()[fixtureId("mrdn")]} now={FIXTURE_NOW} position="error" />)));
  assert.match(committed, /You put in 100 USDC/, "a commitment already read stays through a failed refresh");
});

test("a cancelled sale's refund is the claiming wallet's own, never the linked wallets' sum", () => {
  const runs: string[] = [];
  const claims: Claims = { available: true, supports: () => true, view: () => CLAIM_IDLE, run: (target) => void runs.push(target.key) };
  const base = fixtureViewer()[fixtureId("hlcn")];
  const box = (wallet: Partial<NonNullable<typeof base.mine>>) => {
    const html = renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={fixtureDetail("hlcn")} entry={{ ...base, mine: { ...base.mine!, ...wallet } }} now={FIXTURE_NOW} />));
    return { words: text(html).trim(), button: html.includes('data-claim="claim_refund"') };
  };
  // 250 USDC in all, 100 of it from the wallet in use.
  assert.deepEqual(box({ claim_wallet_participated: true, claim_wallet_claimed: false, claim_wallet_commitment_atoms: "100000000" }), { words: "Claim 100 USDC back", button: true });
  assert.deepEqual(box({ claim_wallet_participated: true, claim_wallet_claimed: true, claim_wallet_commitment_atoms: "100000000" }), { words: "Refunded 100 USDC Another linked wallet still has a refund here. Switch to it to claim.", button: false }, "the other wallet's refund is not this one's to claim");
  assert.deepEqual(box({ claim_wallet_participated: false, claim_wallet_claimed: false, claim_wallet_commitment_atoms: "0" }), { words: "Another linked wallet bought in this sale. Use that wallet to claim the money back.", button: false });
  assert.deepEqual(box({ claimed: true, claim_wallet_participated: false }), { words: "Refunded 250 USDC", button: false });
});

test("a sale just over its target gives back what did not get in, to its last atom", () => {
  const cobalt = fixtureDetail("cblt"), entry = fixtureViewer()[fixtureId("cblt")]!;
  const box = (raised: string, target: string) => text(renderToStaticMarkup(signedIn(<SideBox detail={{ ...cobalt, presale: { ...cobalt.presale, raised_atoms: raised, target_atoms: target } }} entry={entry} now={FIXTURE_NOW} />)));
  assert.match(box("125000", "100000"), /Comes back 100 USDC/);
  assert.match(box("100001", "100000"), /Comes back 0\.00\d+ USDC/, "the served fill rounds this one to exactly full");
  assert.doesNotMatch(box("100000", "100000"), /Comes back/);
});

test("where there is no right column, an ended sale's box joins the page under its first screen", () => {
  const order = (phase: "pending" | "open" | "closed" | "funded" | "cancelled", key: string, backed: boolean) => {
    const detail = fixtureDetail(key);
    const html = renderToStaticMarkup(signedIn(<SaleView detail={{ ...detail, presale: { ...detail.presale, phase } }} ended={() => <i data-ended="" />} nowMs={FIXTURE_NOW} viewerEntry={backed ? fixtureViewer()[fixtureId(key)] : null} />));
    return [...JSDOM.fragment(html).querySelectorAll('[role="progressbar"], [data-ended]')].map((node) => node.hasAttribute("data-ended") ? "box" : "raise");
  };
  assert.deepEqual(order("open", "mrdn", true), ["raise"]);
  assert.deepEqual(order("pending", "sabl", false), ["raise"]);
  for (const phase of ["closed", "funded"] as const) assert.deepEqual(order(phase, "mrdn", true), ["raise", "box"], phase);
  assert.deepEqual(order("cancelled", "hlcn", true), ["raise", "box"]);
  assert.deepEqual(order("cancelled", "hlcn", false), ["raise", "box"]);
});

test("R3-63: with the shell's claim path the side box claims: the refund and a launched sale's tokens, `Claiming`, the refusal, `Claimed`", () => {
  const views: Record<string, ClaimView> = {};
  const runs: string[] = [];
  const claims: Claims = {
    available: true,
    supports: (kind) => kind !== "claim_vesting",
    view: (key) => views[key] ?? CLAIM_IDLE,
    run: (target) => void runs.push(target.key),
  };
  const box = (key: string, entry = fixtureViewer()[fixtureId(key)] ?? null) =>
    renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={fixtureDetail(key)} entry={entry} now={FIXTURE_NOW} />));
  const hlcn = fixtureId("hlcn");
  const refund = box("hlcn");
  assert.match(refund, /<button data-claim="claim_refund" class="k-btn pri[^"]*" type="button">Claim 250 USDC back<\/button>/);
  const buck = coreCoin(listedType("BUCK"))!;
  const detail = fixtureDetail("hlcn");
  const buckDetail = { ...detail, presale: { ...detail.presale, quote_symbol: buck.symbol, quote_type: buck.coinType } };
  const buckRefund = renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={buckDetail} entry={fixtureViewer()[hlcn]} now={FIXTURE_NOW} />));
  assert.match(text(buckRefund), /^ ?Claim 250 BUCK back/);
  assert.doesNotMatch(refund, /once the sale contract is live/, "a working claim carries no 'not yet' note");
  views[`refund:${hlcn}`] = { state: "claiming" };
  const claiming = JSDOM.fragment(box("hlcn")).querySelector('button[type="button"][data-claim="claim_refund"][aria-busy="true"][aria-disabled="true"]');
  assert.ok(claiming?.querySelector('span[aria-label="Claiming"][role="status"]'));
  views[`refund:${hlcn}`] = claimSettled({ status: "failed", code: "already_claimed" });
  assert.match(
    box("hlcn"),
    /data-claim-refusal="already_claimed" role="alert">There(&#x27;|’|')s nothing left to claim here\. It may already be in your wallet\.<span class="err-code"> Code: already_claimed\.<\/span><\/p>/,
  );
  views[`refund:${hlcn}`] = claimSettled({ status: "confirmed", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" });
  assert.match(text(box("hlcn")), /Refunded/);
  assert.doesNotMatch(box("hlcn"), /data-claim=/);

  // A launched sale the viewer has not claimed: claim the tokens (OA-13); once claimed, no button.
  const kstl = fixtureViewer()[fixtureId("kstl")]!;
  const unclaimed = { ...kstl, mine: { ...kstl.mine!, claimed: false } };
  assert.match(text(box("kstl", unclaimed)), /Ready to claim \$1,260 Claim 600K KSTL/);
  assert.doesNotMatch(box("kstl"), /data-claim=/);

  // Without a path (no mainnet deployment, a visitor): the refund stays the disabled button with its note.
  const off = renderToStaticMarkup(signedIn(<SideBox detail={fixtureDetail("hlcn")} entry={fixtureViewer()[hlcn]} now={FIXTURE_NOW} />));
  assert.match(off, /disabled=""[^>]*>Claim 250 USDC back<\/button>/);
  assert.match(text(off), /Refunds are claimed here once the sale contract is live on Sui\./);
  assert.doesNotMatch(renderToStaticMarkup(signedIn(<SideBox detail={fixtureDetail("kstl")} entry={unclaimed} now={FIXTURE_NOW} />)), /Claim 600K/);
  assert.deepEqual(runs, []);
});

test("buyer vesting distinguishes the initial escrow claim from releases to the active wallet", () => {
  const base = fixtureDetail("kstl");
  const detail = { ...base, terms: { ...base.terms!, buyer_vesting: { cliff_ms: "86400000", duration_ms: "604800000" } } };
  const entry = fixtureViewer()[base.presale.presale_id]!;
  const mine = { ...entry.mine!, claimed: false, claim_wallet_claimed: false, claim_wallet_participated: true, claimable_tokens: "440000000000000001", buyer_vesting: null };
  const claims: Claims = { available: true, supports: () => true, view: () => CLAIM_IDLE, run: () => {} };
  const render = (position: typeof mine | (Omit<typeof mine, "buyer_vesting"> & { buyer_vesting: { schedule_id: string; beneficiary: string; total: string; claimed: string; remaining: string } })) => renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={detail} entry={{ ...entry, mine: position }} now={FIXTURE_NOW} />));
  const initial = text(render(mine));
  assert.match(initial, /Ready to vest 440M KSTL Claiming starts your vesting Start vesting/);
  assert.doesNotMatch(initial, /receive your tokens in your wallet|Presale tokens claimed/);
  const active = render({ ...mine, claim_wallet_claimed: true, buyer_vesting: { schedule_id: `0x${"cd".repeat(32)}`, beneficiary: `0x${"ab".repeat(32)}`, total: "440000000000000001", claimed: "100000000000000001", remaining: "340000000000000000" } });
  assert.match(text(active), /Still vesting 340M KSTL 100M KSTL claimed View vesting/);
  assert.match(active, /href="\/vesting\/0xcd/);
  assert.doesNotMatch(active, /Start vesting/);
  const otherWallet = text(render({ ...mine, claim_wallet_participated: false, claimable_tokens: null } as unknown as typeof mine));
  assert.match(otherWallet, /Another linked wallet/);
  assert.doesNotMatch(otherWallet, /Start vesting|Ready to vest/);
  const unavailable = text(render({ ...mine, claim_wallet_participated: true, claimable_tokens: null } as unknown as typeof mine));
  assert.match(unavailable, /Your vesting amount couldn’t load/);
  assert.doesNotMatch(unavailable, /Start vesting/);
});
