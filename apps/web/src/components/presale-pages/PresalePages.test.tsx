import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { renderToStaticMarkup } from "react-dom/server";

import { CLAIM_IDLE, claimSettled, type ClaimView } from "#web/components/social/claim/claims.ts";
import type { Claims } from "#web/components/social/claim/use-claims.tsx";
import { SocialViewerProvider } from "#web/components/social/SignInGate.tsx";
import { PREFERRED_COINS } from "@blast/core/modules/social/portfolio/core-coins.ts";

import { FIXTURE_NOW, fixtureDetail, fixtureId, fixtureMine, fixtureViewer } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { SaleAside, SideBox } from "./SaleAside";
import { SaleView, TrustBadges } from "./SaleView";

// What a reader hears: an image is read by its label (the Team verified by Blast check), the rest by its text.
const text = (html: string) => html.replace(/<style[^>]*>[^<]*<\/style>/g, " ").replace(/<(?=[^>]*\brole="img")[^>]*\baria-label="([^"]*)"[^>]*>/g, " $1 ").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const signedIn = (node: React.ReactNode, mine = fixtureMine()) => {
  const queries = createTestQueryClient();
  queries.setQueryData([...queryKeys.me.presaleViewerAll, "mine"], mine);
  const entries = fixtureViewer();
  for (const id of Object.keys(entries)) queries.setQueryData(queryKeys.me.presaleViewer([id]), { presales: entries });
  queries.setQueryData(queryKeys.me.presaleViewer(Object.keys(entries)), { presales: entries });
  return withQueryClient(queries, <SocialViewerProvider callsign="kaimoreno" signedIn>{node}</SocialViewerProvider>);
};

test("a newly migrated Bluefin sale shows its claimable amount before any price exists", () => {
  const base = fixtureDetail("kstl");
  const detail = { ...base, presale: { ...base.presale, venue: "bluefin", price_usd: null, presale_price_usd: null, presale_price_quote: null, multiple: null } };
  const entry = { ...fixtureViewer()[fixtureId("kstl")]!, mine: { ...fixtureViewer()[fixtureId("kstl")]!.mine!, claimed: false, claimable_tokens: "440000000000000000", claimed_tokens: "0" } };
  const claims: Claims = { available: true, supports: () => true, view: () => CLAIM_IDLE, run: () => undefined };
  const html = renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={detail} entry={entry} now={FIXTURE_NOW} />));
  assert.match(text(html), /440M KSTL/);
  assert.match(text(html), /Ready to claim 440M KSTL Claim tokens/);
  assert.doesNotMatch(text(html), /Trade KSTL/, "entitlements do not launch a second trade flow");
  assert.doesNotMatch(text(html), /\$0|Your KSTL —/);
  for (const [state, label] of [["claiming", /Claiming tokens/], ["done", /Claim confirmed.*440M KSTL.*Updating balances/]] as const) {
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
  assert.match(refund, /data-claim="claim_tokens" class="k-btn pri[^"]*" type="button">Claim refund<\/button>/);
  // Tokens and a refund arrive in one claim, and the card says so.
  assert.match(text(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={oversubscribed} entry={entry} now={FIXTURE_NOW} />))), /Ready to claim 440M KSTL Refund included Claim tokens/);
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
  assert.match(vestingRefund, /data-claim="claim_tokens" class="k-btn pri[^"]*" type="button">Claim refund<\/button>/);
  assert.doesNotMatch(text(vestingRefund), /starts your vesting|Start vesting/);
  const refunded = { ...empty, mine: { ...empty.mine, claimed: true, claim_wallet_claimed: true, claimed_tokens: "0" } };
  assert.equal(text(renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={vesting} entry={refunded} now={FIXTURE_NOW} />))).trim(), "Refund claimed.", "no tokens start no schedule");
  // A wallet read that failed says so and can be asked again, instead of a claim without a button.
  const unread = { ...claims, supports: () => false, retryWallet: () => undefined };
  assert.match(text(renderToStaticMarkup(signedIn(<SideBox claims={unread} detail={detail} entry={entry} now={FIXTURE_NOW} />))), /Ready to claim 440M KSTL .*Try again Your wallet didn’t load\./);
});

test("graduated sales leave the shell rail empty for the shared coin ticket", () => {
  const html = renderToStaticMarkup(signedIn(<SaleAside detail={fixtureDetail("kstl")} kit={null} nowMs={FIXTURE_NOW} />));
  assert.equal(html, "");

  assert.doesNotMatch(html, /coin-followed|coin-faces/);
  assert.doesNotMatch(text(html), /you follow,? holds?/);
});

test("an open sale renders its purchase box without the trading form placeholder", () => {
  const html = renderToStaticMarkup(signedIn(<SaleAside detail={fixtureDetail("mrdn")} kit={null} nowMs={FIXTURE_NOW} />));
  assert.match(text(html), /Commit USDC/);
  assert.doesNotMatch(html, /aria-label="Loading trading form"/);
});

test("UI-10: the sale page shows the design's figures, backers and terms; a visitor signs in to blast in", () => {
  const mrdn = fixtureDetail("mrdn");
  const viewer = fixtureViewer()[fixtureId("mrdn")];
  const words = text(renderToStaticMarkup(signedIn(<SaleView detail={mrdn} nowMs={FIXTURE_NOW} viewerEntry={viewer} />)));
  // The Sale board: name, ticker and pills; the raise in its coin with its target beside its clock, then the facts.
  assert.match(words, /Meridian \$MRDN Team verified by Blast Live Audited Created by Luca Romano/);
  // A USDC sale's money figures name the coin, as every other sale's do (owner, 2026-10-27); prices stay in dollars.
  // The committed tween still counts with `usd` (pinned by blast-ui/number-spots.test.ts).
  assert.match(words, /184,221 USDC of 250,000 USDC Closes 4 Oct ’26 6h 12m left 73\.68% funded Backers 1,012 Launches on Cetus Total supply 1B · Fixed/);
  // Each fact once: the target, the venue and the closing date are the main card's.
  for (const fact of [/250,000 USDC/g, /Cetus/g, /4 Oct ’26/g]) assert.equal(words.match(fact)?.length, 1, String(fact));
  assert.match(words, /People you follow Luca Romano .* 15,000 USDC/);
  assert.match(words, /Top 10 backers hold \d+\.\d% of the raise/);
  assert.match(words, /Luca Romano Following 15,000 USDC 8\.14%/);
  assert.match(words, /The 25 largest of 1,012 backers/);
  // The paired terms: the split of both sides, the rules, then the launch price and the team's vesting.
  assert.match(words, /Tokenomics Presale buyers 45% 450M MRDN/);
  assert.match(words, /Where the money goes At target Liquidity pool 75% 187,500 USDC/);
  assert.match(words, /Rules Per wallet 10 USDC to 25,000 USDC Above target Split by share, excess refunded Under target Full refund Withdrawals Not allowed Commit fee None/);
  assert.match(words, /Terms Opened 2 Oct ’26 Backers’ entry MCap 556K USDC Launch MCap 625K USDC Team vesting Vests 12 mo, 3-mo cliff/);
  assert.doesNotMatch(words, /\$[\d,.]+[kKMB]? USDC/, "no figure carries two units");

  const visitor = renderToStaticMarkup(<SideBox detail={mrdn} entry={null} now={FIXTURE_NOW} />);
  assert.match(text(visitor), /Commit USDC Sign in to commit/);
  assert.match(visitor, /href="\/sign-in\?next=/);
  const member = renderToStaticMarkup(signedIn(<SideBox detail={mrdn} entry={viewer} now={FIXTURE_NOW} />));
  assert.match(member, /<button[^>]*disabled=""[^>]*>Commit USDC<\/button>/);
  assert.match(text(member), /Commits open here once the sale contract is live on Sui\. You've committed 100 USDC/);
});

test("a delayed funding cap preserves the allocation and refund terms above target", () => {
  const base = fixtureDetail("mrdn");
  const detail = {
    ...base,
    presale: {
      ...base.presale,
      hard_cap: true,
      raised_atoms: (BigInt(base.presale.target_atoms) + 1n).toString(),
    },
    terms: {
      ...base.terms!,
      hard_cap: true,
      public_buy: {
        from_ms: base.presale.start_ms,
        min_atoms: "1",
        hard_cap_from_ms: base.presale.start_ms + 60_000,
      },
    },
  };
  const words = text(renderToStaticMarkup(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(words, /Funding cap 250,000 USDC from .*? Above target Split by share, excess refunded/);
  const cancelled = { ...detail, presale: { ...detail.presale, phase: "cancelled" as const } };
  const refund = text(renderToStaticMarkup(<SaleView detail={cancelled} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(refund, /Sale cancelled\. Everyone can claim a full refund\./);
  assert.match(refund, /Above target Full refund\. No tokens are allocated\./);
  assert.doesNotMatch(refund, /The target was missed/);
});

test("the sale header names its creator and links their profile, with a wallet fallback", () => {
  const detail = fixtureDetail("mrdn");
  const render = (creator: typeof detail.creator) => renderToStaticMarkup(<SaleView detail={{ ...detail, creator }} nowMs={FIXTURE_NOW} viewerEntry={null} />).split('</section>')[0]!;
  const named = render(detail.creator);
  assert.match(text(named), /Created by Luca Romano/);
  assert.match(named, /href="\/@lucaromano"/);
  assert.match(text(render({ wallet: detail.creator!.wallet, account: { ...detail.creator!.account!, display_name: null } })), /Created by @lucaromano/);
  const wallet = render({ wallet: detail.creator!.wallet, account: null });
  assert.match(text(wallet), /Created by 0x/);
  assert.match(wallet, /aria-label="Created by 0x[\da-f]{4}…[\da-f]{4}\. Copy creator wallet address"/);
  assert.doesNotMatch(wallet, /lucaromano|Luca Romano/);
  assert.doesNotMatch(render(null), /Created by/);
});

test("operator badges stay on the sale and the graduated coin carries its verified mark", () => {
  const badges = (flags: Readonly<{ verified_team: boolean; audited: boolean }>) => renderToStaticMarkup(<TrustBadges sale={flags} />);
  const none = badges({ verified_team: false, audited: false });
  assert.equal(text(none).trim(), "Project team unconfirmed", "a sale nobody checked: the gate's warning");
  assert.match(none, /class="[^"]*sale-pill warn[^"]*"/);
  assert.equal(text(badges({ verified_team: true, audited: false })).trim(), "", "the Team verified by Blast badge sits by the name");
  assert.equal(text(badges({ verified_team: false, audited: true })).trim(), "Project team unconfirmed Audited");
  assert.equal(text(badges({ verified_team: true, audited: true })).trim(), "Audited");

  assert.doesNotMatch(badges({ verified_team: true, audited: true }), /sale-pill warn/);

  // The page renders the pills from its own payload: Meridian is verified and audited in the dev fixture.
  const meridian = renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail("mrdn")} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  const words = text(meridian);
  assert.match(words, /Meridian \$MRDN Team verified by Blast Live Audited/);
  assert.match(meridian, /class="coinVerifiedPill"><svg aria-hidden="true" class="coinVerified lg"/, "the pill supplies the visible label and its check is decorative");
  assert.doesNotMatch(words, /LP locked/, "a sale that has not launched has no pool to lock yet");
  const ondine = renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail("ondn")} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(text(ondine), /Project team unconfirmed/);
  assert.doesNotMatch(ondine, /coinVerified/, "an unchecked deployer gets no check");
  assert.doesNotMatch(text(ondine), /Audited/);
  const trading = text(renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail("kstl")} nowMs={FIXTURE_NOW} viewerEntry={null} />)));
  assert.match(trading, /Team verified by Blast/);
  assert.doesNotMatch(trading, /LP locked|Locked forever/);
  const cancelled = text(renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail("hlcn")} nowMs={FIXTURE_NOW} viewerEntry={null} />)));
  assert.doesNotMatch(cancelled, /LP locked|No team unlocks — sale cancelled/);
  assert.match(cancelled, /full refund/);
});

test("a phone answers whether the viewer is on the list for as long as only the list can buy", () => {
  const open = fixtureDetail("mrdn");
  const answers = (sale: Partial<typeof open.presale>, publicFrom: number | null = null) => {
    const detail = { ...open, presale: { ...open.presale, ...sale },
      terms: { ...open.terms!, ...(publicFrom === null ? {} : { public_buy: { from_ms: publicFrom, min_atoms: "1", hard_cap_from_ms: null } }) } };
    const card = renderToStaticMarkup(signedIn(<SaleView detail={detail} nowMs={FIXTURE_NOW} viewerEntry={null} />)).split('aria-label="Your access"')[1];
    if (sale.phase !== "pending") assert.doesNotMatch(card ?? "", /You can buy up to/, "a live sale's ticket says what is left to buy");
    return card !== undefined;
  };
  assert.equal(answers({ allowlisted: true }), true);
  assert.equal(answers({ allowlisted: true }, FIXTURE_NOW + 1), true);
  assert.equal(answers({ allowlisted: true }, FIXTURE_NOW), false, "anyone can buy now");
  assert.equal(answers({ allowlisted: true, end_ms: FIXTURE_NOW }), false, "closed");
  assert.equal(answers({ allowlisted: false }), false);
  assert.equal(answers({ allowlisted: false, phase: "pending", start_ms: FIXTURE_NOW + 1 }), true);
});

test("a trading sale is a coin page, which drops the phone tab bar; an open sale is not", () => {
  const page = (key: string) => renderToStaticMarkup(signedIn(<SaleView detail={fixtureDetail(key)} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(page("kstl"), /data-coin-page="" data-graduated-presale=""/);
  assert.doesNotMatch(page("mrdn"), /data-coin-page/);
});

test("UI-10: each phase's side box says the design's words", () => {
  const box = (key: string, signed = true) => text(renderToStaticMarkup(
    signed ? signedIn(<SideBox detail={fixtureDetail(key)} entry={fixtureViewer()[fixtureId(key)]} now={FIXTURE_NOW} />)
      : <SideBox detail={fixtureDetail(key)} entry={null} now={FIXTURE_NOW} />,
  ));
  assert.equal(box("sabl").trim(), "Your access Open to everyone No allowlist You can buy 25 USDC to 20,000 USDC Per wallet · ≈ 25,000 to 20M SABL You can buy when the sale opens. Notify me");
  assert.match(box("cblt"), /Allocation Everyone gets 80\.2% of their amount in tokens and the rest back\. You committed 500 USDC Estimated tokens 401,413 CBLT Estimated refund 98\.587026 USDC/);
  assert.match(box("kstl"), /Allocation 600K KSTL Current value \$1,260/);
  assert.equal(box("kstl", false), "");
  assert.match(box("hlcn"), /Your refund 250 USDC Claim refund/);
  assert.equal(box("hlcn", false).trim(), "Did you back this sale? Sign in to check");
});

test("an ended sale says the viewer has no commitment only once their position is read", () => {
  const box = (key: string, status: "loading" | "ready" | "error") => {
    const detail = fixtureDetail(key);
    const ended = { ...detail, presale: { ...detail.presale, phase: key === "hlcn" ? "cancelled" as const : "closed" as const } };
    return renderToStaticMarkup(signedIn(<SideBox detail={ended} entry={null} now={FIXTURE_NOW} position={status} />));
  };
  for (const key of ["hlcn", "mrdn"]) {
    assert.equal(text(box(key, "ready")).trim(), "You didn’t back this sale.");
    assert.match(box(key, "loading"), /aria-busy="true"/);
    assert.match(box(key, "loading"), /aria-hidden="true"[^>]*>You didn’t back this sale\./, "a placeholder, not an answer");
    assert.equal(text(box(key, "error")).trim(), "Your commitment is unavailable.");
    assert.doesNotMatch(box(key, "error"), /role="alert"|<button/, "the main column owns the alert and its one Try again");
  }
  const backed = fixtureDetail("mrdn");
  const committed = text(renderToStaticMarkup(signedIn(<SideBox detail={{ ...backed, presale: { ...backed.presale, phase: "closed" } }} entry={fixtureViewer()[fixtureId("mrdn")]} now={FIXTURE_NOW} position="error" />)));
  assert.match(committed, /You committed 100 USDC/, "a commitment already read stays through a failed refresh");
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
  assert.deepEqual(box({ claim_wallet_participated: true, claim_wallet_claimed: false, claim_wallet_commitment_atoms: "100000000" }), { words: "Your refund 100 USDC Claim refund", button: true });
  assert.deepEqual(box({ claim_wallet_participated: true, claim_wallet_claimed: true, claim_wallet_commitment_atoms: "100000000" }), { words: "Refunded 100 USDC Another linked wallet still has a refund here. Switch to it to claim.", button: false }, "the other wallet's refund is not this one's to claim");
  assert.deepEqual(box({ claim_wallet_participated: false, claim_wallet_claimed: false, claim_wallet_commitment_atoms: "0" }), { words: "Your refund Another linked wallet backed this sale. Use that wallet to claim the refund.", button: false });
  assert.deepEqual(box({ claimed: true, claim_wallet_participated: false }), { words: "Refunded 250 USDC", button: false });
});

test("a sale just over its target never promises the whole amount beside a refund", () => {
  const cobalt = fixtureDetail("cblt");
  const share = (raised: string, target: string) => text(renderToStaticMarkup(<SideBox detail={{ ...cobalt, presale: { ...cobalt.presale, raised_atoms: raised, target_atoms: target } }} entry={null} now={FIXTURE_NOW} />));
  assert.match(share("125000", "100000"), /Everyone gets 80% of their amount in tokens and the rest back/);
  assert.match(share("100400", "100000"), /Everyone gets 99\.6% of/);
  assert.match(share("100001", "100000"), /Everyone gets 99\.9% of/, "the served fill rounds this one to exactly full");
  assert.match(share("200000000", "100000"), /Everyone gets <0\.1% of|Everyone gets &lt;0\.1% of/, "never none of it");
  assert.match(share("100000", "100000"), /Everyone gets tokens for their full amount\./);
});

test("the raise never reads as its target just below it, nor as short of it just above", () => {
  const mrdn = fixtureDetail("mrdn");
  const line = (raised: string, target: string) => {
    const usd = (atoms: string) => (Number(atoms) / 1e6).toFixed(2);
    const presale = { ...mrdn.presale, raised_atoms: raised, raised_usd: usd(raised), target_atoms: target, target_usd: usd(target) };
    return JSDOM.fragment(renderToStaticMarkup(<SaleView detail={{ ...mrdn, presale }} nowMs={FIXTURE_NOW} viewerEntry={null} />)).querySelector(".sale-raised")!.textContent;
  };
  assert.equal(line("250200000000", "250400000000"), "250,200 USDC of 250,400 USDC");
  assert.equal(line("250600000000", "250400000000"), "250,600 USDC of 250,400 USDC");
  assert.equal(line("249999990000", "250000000000"), "249,999 USDC of 250,000 USDC");
  assert.equal(line("250000200000", "250000400000"), "250,000.20 USDC of 250,000.40 USDC");
  assert.equal(line("250000399000", "250000400000"), "250,000.39 USDC of 250,000.40 USDC");
  assert.equal(line("250000450000", "250000400000"), "250,000.45 USDC of 250,000.40 USDC");
});

test("where there is no right column, an ended sale's box joins the page: a refund leads, anything else follows the raise", () => {
  const order = (phase: "pending" | "open" | "closed" | "funded" | "cancelled", key: string, backed: boolean) => {
    const detail = fixtureDetail(key);
    const html = renderToStaticMarkup(signedIn(<SaleView detail={{ ...detail, presale: { ...detail.presale, phase } }} ended={<i data-ended="" />} nowMs={FIXTURE_NOW} viewerEntry={backed ? fixtureViewer()[fixtureId(key)] : null} />));
    return [...JSDOM.fragment(html).querySelectorAll('[aria-label="Raise"], [data-ended]')].map((node) => node.hasAttribute("data-ended") ? "box" : "raise");
  };
  assert.deepEqual(order("open", "mrdn", true), ["raise"]);
  assert.deepEqual(order("pending", "sabl", false), ["raise"]);
  for (const phase of ["closed", "funded"] as const) assert.deepEqual(order(phase, "mrdn", true), ["raise", "box"], phase);
  assert.deepEqual(order("cancelled", "hlcn", true), ["box", "raise"]);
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
  assert.match(refund, /class="coin-amount" title="USDC">250/);
  assert.match(refund, /<button data-claim="claim_refund" class="k-btn pri[^"]*" type="button">Claim refund<\/button>/);
  const usdSui = PREFERRED_COINS[2];
  const detail = fixtureDetail("hlcn");
  const usdSuiDetail = { ...detail, presale: { ...detail.presale, quote_symbol: usdSui.symbol, quote_type: usdSui.coinType } };
  const usdSuiRefund = renderToStaticMarkup(signedIn(<SideBox claims={claims} detail={usdSuiDetail} entry={fixtureViewer()[hlcn]} now={FIXTURE_NOW} />));
  assert.match(usdSuiRefund, /class="coin-amount" title="USDsui">250/);
  assert.ok(usdSuiRefund.includes(usdSui.logoUrl));
  assert.match(text(usdSuiRefund), /Your refund 250 USDsui Claim refund/);
  assert.doesNotMatch(refund, /once the sale contract is live/, "a working claim carries no 'not yet' note");
  views[`refund:${hlcn}`] = { state: "claiming" };
  const claiming = JSDOM.fragment(box("hlcn")).querySelector('button[type="button"][data-claim="claim_refund"][aria-busy="true"][aria-disabled="true"]');
  assert.ok(claiming?.querySelector('span[aria-label="Claiming"][role="status"]'));
  views[`refund:${hlcn}`] = claimSettled({ status: "failed", code: "already_claimed" });
  assert.match(
    box("hlcn"),
    /data-claim-refusal="already_claimed" role="alert">There(&#x27;|’|')s nothing left to claim here\. It may already be in your wallet\. Code: already_claimed\.<\/p>/,
  );
  views[`refund:${hlcn}`] = claimSettled({ status: "confirmed", digest: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi" });
  assert.match(text(box("hlcn")), /Refunded/);
  assert.doesNotMatch(box("hlcn"), /data-claim=/);

  // A launched sale the viewer has not claimed: claim the tokens (OA-13); once claimed, no button.
  const kstl = fixtureViewer()[fixtureId("kstl")]!;
  const unclaimed = { ...kstl, mine: { ...kstl.mine!, claimed: false } };
  assert.match(text(box("kstl", unclaimed)), /Ready to claim 600K KSTL \$1,260 Claim tokens/);
  assert.doesNotMatch(box("kstl"), /data-claim=/);

  // Without a path (no mainnet deployment, a visitor): the refund stays the disabled button with its note.
  const off = renderToStaticMarkup(signedIn(<SideBox detail={fixtureDetail("hlcn")} entry={fixtureViewer()[hlcn]} now={FIXTURE_NOW} />));
  assert.match(off, /disabled=""[^>]*>Claim refund<\/button>/);
  assert.match(text(off), /Refunds are claimed here once the sale contract is live on Sui\./);
  assert.doesNotMatch(renderToStaticMarkup(signedIn(<SideBox detail={fixtureDetail("kstl")} entry={unclaimed} now={FIXTURE_NOW} />)), /Claim tokens/);
  assert.deepEqual(runs, []);
});

test("UI-10: the Terms card states the team's chain schedule, or says when it will exist", () => {
  const mrdn = fixtureDetail("mrdn");
  const withSchedule = text(renderToStaticMarkup(<SaleView detail={mrdn} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  // The row names the exact cliff and duration in the schedule's units.
  assert.match(withSchedule, /Team vesting Vests 12 mo, 3-mo cliff/);
  const noCliff = text(renderToStaticMarkup(<SaleView detail={{ ...mrdn, team_vesting: { ...mrdn.team_vesting!, cliff_end_ms: mrdn.team_vesting!.start_ms } }} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(noCliff, /Team vesting Vests 12 mo (?!,)/);
  const before = text(renderToStaticMarkup(<SaleView detail={{ ...mrdn, team_vesting: null, terms: { ...mrdn.terms!, supply: { ...mrdn.terms!.supply, recipients: mrdn.terms!.supply.recipients.map((recipient) => ({ ...recipient, vesting: null })) } } }} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(before, /Team vesting Team schedule not confirmed yet/);
  const trading = text(renderToStaticMarkup(<SaleView detail={{ ...fixtureDetail("kstl"), team_vesting: null }} nowMs={FIXTURE_NOW} viewerEntry={null} />));
  assert.match(trading, /Vesting window.*Earliest unlock/);
  assert.doesNotMatch(trading, /Team vesting No confirmed team schedule available/);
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
  assert.match(unavailable, /Your vesting amount is unavailable/);
  assert.doesNotMatch(unavailable, /Start vesting/);
});
