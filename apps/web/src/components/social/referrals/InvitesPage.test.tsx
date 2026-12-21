import assert from "node:assert/strict";
import test from "node:test";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { InvitesPage } = await import("./InvitesPage");
const { default: InvitesLoading } = await import("#web/app/(app)/(social)/invites/loading.tsx");
const { ReferralAccounting } = await import("./ReferralAccounting");
test("referral amounts hide unavailable figures and copy readable amounts with the full coin type", async (t) => {
  const coinType = `0x${"a".repeat(64)}::usd::USD`;
  const usd = { coin_type: coinType, symbol: "USD", decimals: 6, volume_atoms: "1234567", revenue_atoms: "123", earnings_atoms: "47" };
  const other = { ...usd, coin_type: `0x${"b".repeat(64)}::usd::USD`, symbol: "usd" };
  const missing = { ...usd, coin_type: `0x${"c".repeat(64)}::other::OTHER`, symbol: "OTHER", decimals: null, volume_atoms: "999999999" };
  const copied: string[] = [];
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (value: string) => { copied.push(value); } },
  });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  const accounting = { assets: [usd, other, missing], as_of_ms: 1, share_bps: 3000 as const, pending_events: 0 };
  await act(async () => root.render(<ReferralAccounting accounting={accounting} compact />));
  const first = container.querySelector<HTMLButtonElement>('button[aria-label="Copy 1.234567 USD. 0xaaaa…aaaa::USD"]')!;
  assert.ok(first);
  assert.ok(container.querySelector('button[aria-label="Copy 1.234567 usd. 0xbbbb…bbbb::USD"]'));
  // One press copies: no box opens first.
  await act(async () => first.click());
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.deepEqual(copied, [`1.234567 USD\n${coinType}`]);
  const unavailable = [...container.querySelectorAll("dd")].filter((cell) => cell.textContent === "Amount unavailable");
  assert.equal(unavailable.length, 3);
  assert.ok(unavailable.every((cell) => cell.querySelector("button") === null));
  assert.doesNotMatch(container.innerHTML, /999999999| atoms/);
  for (const button of container.querySelectorAll("button[aria-label]")) {
    assert.ok(button.getAttribute("aria-label")!.split(/\s+/).length <= 6);
  }
  assert.doesNotMatch(container.textContent!, /Current referral rate/);
  await act(async () => root.render(<ReferralAccounting accounting={accounting} />));
  assert.match(container.textContent!, /Current referral rate 30%/);
  await act(async () => root.render(<ReferralAccounting accounting={{ ...accounting, share_bps: 6000 }} />));
  assert.match(container.textContent!, /Current referral rate 60%/);
  assert.ok([...container.querySelectorAll("dt")].some((label) => label.textContent === "Earnings"));
});

test("Invites shares the owner’s referral link and loads people and receipts independently", async (t) => {
  const digest = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
  const reads: string[] = [];
  let failed = true;
  let empty = false;
  let holdRetry = false;
  let failNextInvitePage = true;
  let failLink = true;
  let referralCode: string | null = "reserved_kai";
  const cursor = "a0000000-0000-4000-8000-000000000001";
  const person = {
    id: cursor, callsign: "mira", display_name: "Mira Chen", avatar_url: null, x_handle: null,
    joined_at_ms: Date.UTC(2026, 10, 4),
  };
  const lastPerson = {
    id: "a0000000-0000-4000-8000-000000000002", callsign: null, display_name: null, avatar_url: null, x_handle: "kyro",
  };
  const pendingRetry = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (path: string | URL | Request) => {
    const url = new URL(String(path), "https://blast.test");
    reads.push(url.pathname + url.search);
    if (url.pathname.endsWith("/me/referrals") && url.searchParams.get("view") === "link") {
      if (failLink) return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
      return Response.json({ referral_code: referralCode });
    }
    if (url.pathname.endsWith("/me/referrals/invitees")) {
      if (url.searchParams.has("cursor")) {
        assert.equal(url.searchParams.get("cursor"), cursor);
        if (failNextInvitePage) return Response.json({ error: { code: "service_unavailable" } }, {
          status: 503, headers: { "x-request-id": "invitees-page-2" },
        });
        return Response.json({ invitees: [person, lastPerson], next_cursor: null });
      }
      return Response.json({ invitees: [person], next_cursor: cursor });
    }
    if (holdRetry) return pendingRetry.promise;
    if (failed) return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
    if (empty) return Response.json({ months: [] });
    return Response.json({
      months: [
        { month: "2026-11", payment: {
          amount_atoms: "0", digest, assets: [
            { coin_type: USDC_COIN_TYPE, symbol: "USDC", decimals: 6, amount_atoms: "1740000" },
            { coin_type: "0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::DEEP", symbol: "DEEP", decimals: 6, amount_atoms: "175" },
          ],
        } },
        { month: "2026-10", payment: { amount_atoms: "500000000", digest } },
      ],
    });
  });
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const copied: string[] = [];
  const shared: ShareData[] = [];
  Object.defineProperties(navigator, {
    clipboard: { configurable: true, value: { writeText: async (value: string) => { copied.push(value); } } },
    share: { configurable: true, value: async (data: ShareData) => { shared.push(data); } },
  });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    Reflect.deleteProperty(navigator, "clipboard");
    Reflect.deleteProperty(navigator, "share");
  });
  const render = (signedIn: boolean, sessionPending = false) => (
    <QueryProvider client={client}>
      <SocialViewerProvider signedIn={signedIn} callsign={signedIn ? "kai_9" : null} sessionPending={sessionPending}>
        <ToastProvider><InvitesPage /></ToastProvider>
      </SocialViewerProvider>
    </QueryProvider>
  );

  await act(async () => root.render(
    <QueryProvider client={client}>
      <SocialViewerProvider signedIn callsign="kai_9"><InvitesLoading /></SocialViewerProvider>
    </QueryProvider>,
  ));
  assert.ok(container.querySelector('[aria-label="Loading referral payments"]'));
  assert.ok(container.querySelector('[aria-label="Loading people you invited"]'));
  assert.equal(reads.length, 0);
  await act(async () => root.render(render(false, true)));
  assert.ok(container.querySelector('[aria-label="Loading referral payments"]'));
  // Both lists wait as their own rows: three month cards and three people, no read until the session answers.
  assert.equal(container.querySelectorAll('[aria-label="Loading referral payments"] > .card').length, 3);
  assert.equal(container.querySelectorAll('[aria-label="Loading people you invited"] > [aria-hidden="true"]').length, 3);
  assert.equal(reads.length, 0);
  await act(async () => root.render(render(true)));
  await act(async () => settleQueries(client));
  const payments = container.querySelector('[aria-labelledby="invite-payments-title"]')!;
  assert.match(payments.querySelector('[role="alert"]')!.textContent!, /Referral payments couldn’t load/);
  assert.match(payments.querySelector(".err-code")!.textContent!, /service_unavailable/);
  const linkSection = container.querySelector('[aria-labelledby="invite-link-title"]')!;
  assert.match(linkSection.querySelector('[role="alert"]')!.textContent!, /Your invite link couldn’t load/);
  assert.equal(linkSection.querySelector("textarea"), null);
  failLink = false;
  await act(async () => {
    linkSection.querySelector<HTMLButtonElement>("button")!.click();
    await settleQueries(client);
  });
  const inviteLink = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Your invite link"]');
  const copy = container.querySelector<HTMLButtonElement>('button[aria-label="Copy invite link"]');
  const share = [...container.querySelectorAll("button")].find((button) => button.textContent === "Share link");
  assert.ok(inviteLink?.readOnly);
  assert.ok(copy);
  assert.ok(share);
  const expectedLink = `${window.location.origin}/?ref=reserved_kai`;
  assert.equal(inviteLink.value, expectedLink);
  await act(async () => inviteLink.focus());
  assert.equal(inviteLink.selectionStart, 0);
  assert.equal(inviteLink.selectionEnd, expectedLink.length);
  await act(async () => copy.click());
  await act(async () => share.click());
  assert.deepEqual(shared, [{ title: "Join me on Blast", url: expectedLink }]);
  Reflect.deleteProperty(navigator, "share");
  await act(async () => share.click());
  assert.deepEqual(copied, [expectedLink, expectedLink]);
  t.mock.method(navigator.clipboard, "writeText", async () => { throw new DOMException("Denied", "NotAllowedError"); });
  await act(async () => copy.click());
  const copyError = await waitFor(() => [...container.querySelectorAll("[data-sonner-toast]")].find((row) =>
    row.textContent?.includes("Copying is blocked here. Select the link instead.")), "copy failure to offer an alternative");
  assert.doesNotMatch(copyError.textContent!, /Code:|request_failed/);
  assert.equal(copy.getAttribute("aria-label"), "Copy invite link");

  Object.defineProperty(navigator, "share", {
    configurable: true,
    value: async () => { throw new DOMException("Denied", "NotAllowedError"); },
  });
  await act(async () => share.click());
  const shareError = await waitFor(() => [...container.querySelectorAll("[data-sonner-toast]")].find((row) =>
    row.textContent?.includes("Sharing is blocked here. Copy the link instead.")), "share failure to offer an alternative");
  assert.doesNotMatch(shareError.textContent!, /Code:|SHARE_UNAVAILABLE/);
  referralCode = null;
  await act(async () => {
    await client.refetchQueries({ queryKey: queryKeys.me.referralLink("kai_9") });
    await settleQueries(client);
  });
  assert.equal(inviteLink.value, `${window.location.origin}/?ref=kai_9`);
  const people = container.querySelector('section[aria-labelledby="invitees-title"]')!;
  assert.equal(people.querySelector("a")?.getAttribute("href"), "/@mira");
  assert.match(people.textContent!, /Mira ChenJoined/);
  assert.equal(people.querySelector("time")?.getAttribute("datetime"), "2026-11-04T00:00:00.000Z");
  failed = false;
  await act(async () => {
    [...container.querySelectorAll("button")].find((button) => button.textContent === "Try again")!.click();
    await settleQueries(client);
  });
  const statement = container.querySelector('[aria-label="Monthly referral payments"]')!;
  const payouts = [...statement.querySelectorAll("details")];
  assert.deepEqual(payouts.map((payout) => payout.querySelector("summary")?.textContent?.trim()), ["November paid", "October paid"]);
  assert.ok(payouts.every((payout) => !payout.open));
  assert.equal(payouts[0].querySelector("time")?.getAttribute("datetime"), "2026-11");
  assert.equal(payouts[0].querySelector("summary")?.getAttribute("aria-label"), "November 2026 paid");
  const values = (payout: HTMLDetailsElement) => [...payout.querySelectorAll("dd")].map((amount) => amount.textContent?.trim());
  assert.deepEqual(values(payouts[0]), ["1.74", "≈ Approximately 0.01"]);
  assert.deepEqual(values(payouts[1]), ["0.50"]);
  const coins = [...payouts[0].querySelectorAll("dt")];
  assert.deepEqual(coins.map((coin) => coin.textContent), ["USDC", "DEEP"]);
  assert.ok(coins[0].querySelector('image[href="/blast-ui/coins/usdc.svg"]'));
  assert.ok(coins[1].querySelector('img[src*="/logo/"]'));
  const link = payouts[0].querySelector("a");
  assert.equal(link?.textContent?.trim(), "View transaction");
  assert.equal(link?.getAttribute("href"), `https://suiscan.xyz/mainnet/tx/${digest}`);
  assert.equal(container.querySelector("h1")?.textContent, "Invites");
  assert.equal(container.querySelector('[data-back-bar] a')?.getAttribute("href"), "/@kai_9");
  assert.equal(people.querySelector("h2")?.textContent, "People you invited");
  assert.ok(reads.some((url) => url.endsWith("/me/referrals?view=receipts")));
  assert.ok(reads.some((url) => url.endsWith("/me/referrals/invitees")));
  assert.doesNotMatch(container.textContent!, /4,820/);
  const loadMore = [...people.querySelectorAll("button")].find((button) => button.textContent === "Load more")!;
  await act(async () => loadMore.click());
  await waitFor(() => people.querySelector('[role="alert"] button'), "more invites can be retried");
  assert.equal(people.querySelectorAll("li").length, 1);
  assert.match(people.querySelector(".err-code")!.textContent!, /service_unavailable.*invitees-page-2/);
  assert.ok(container.contains(statement));
  failNextInvitePage = false;
  await act(async () => people.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  await waitFor(() => people.querySelector('a[href="https://x.com/kyro"]'), "second invite page");
  assert.equal(people.querySelectorAll("li").length, 2);
  assert.equal(loadMore.textContent, "All invites loaded");

  const refresh = () => act(async () => {
    await client.refetchQueries({ queryKey: queryKeys.me.referralMonths("kai_9") });
    await settleQueries(client);
  });
  empty = true;
  await refresh();
  assert.match(container.textContent!, /No referral payments yet/);
  failed = true;
  await refresh();
  assert.doesNotMatch(container.textContent!, /No referral payments yet/);
  assert.match(container.querySelector('[role="alert"]')!.textContent!, /Referral payments couldn’t load/);
  const retry = container.querySelector<HTMLButtonElement>('[role="alert"] button')!;
  assert.equal(retry.textContent, "Try again");
  holdRetry = true;
  await act(async () => retry.click());
  await waitFor(() => retry.getAttribute("aria-busy") === "true", "the retry to be marked busy");
  assert.equal(retry.disabled, true);
  await act(async () => {
    pendingRetry.resolve(Response.json({ months: [] }));
    await settleQueries(client);
  });
  assert.match(container.textContent!, /No referral payments yet/);

  await act(async () => root.render(render(false)));
  assert.equal(container.querySelector('[aria-label="Monthly referral payments"]'), null);
  assert.equal(container.querySelector("#invitees-title"), null);
  assert.equal(container.querySelector('textarea[aria-label="Your invite link"]'), null);
  assert.match(container.textContent!, /Sign in to see your invites/);
});
