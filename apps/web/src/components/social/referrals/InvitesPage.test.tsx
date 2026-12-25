import assert from "node:assert/strict";
import test from "node:test";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { listedType } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, settleQueries } = await import("#web/lib/query/test-client.ts");
const { SocialViewerProvider } = await import("../SignInGate");
const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { InvitesPage } = await import("./InvitesPage");
const { default: InvitesLoading } = await import("#web/app/(app)/(social)/invites/loading.tsx");

test("Invites shares the owner’s referral link and lists people and payments like every Profile page", async (t) => {
  const digest = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
  const reads: string[] = [];
  let failed = true;
  let empty = false;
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
    if (failed) return Response.json({ error: { code: "service_unavailable" } }, { status: 503 });
    if (empty) return Response.json({ months: [] });
    return Response.json({
      months: [
        { month: "2026-11", payment: {
          amount_atoms: "0", digest, assets: [
            { coin_type: USDC_COIN_TYPE, symbol: "USDC", decimals: 6, amount_atoms: "1740000" },
            { coin_type: listedType("MEOW"), symbol: "MEOW", decimals: 6, amount_atoms: "175" },
          ],
        } },
        { month: "2026-10", payment: { amount_atoms: "500000000", digest } },
      ],
    });
  });
  const client = createTestQueryClient();
  const container = document.createElement("div");
  // Where the device's choices live, such as hidden amounts.
  container.dataset.blastUi = "";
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
  const loading = '[aria-label="Loading people you invited"]';
  const list = () => container.querySelector('[role="tabpanel"]:not([hidden]) section')!;
  const press = (text: string) => act(async () => {
    [...container.querySelectorAll<HTMLElement>("button")].find(button => button.textContent === text)!.click();
    await settleQueries(client);
  });
  const field = () => container.querySelector('button[aria-label="Copy invite link"]');
  assert.ok(container.querySelector(loading) && field());
  await act(async () => root.render(render(false, true)));
  // The link's actions, the tabs and the rows hold their places, and nothing is read until the session answers.
  assert.ok(container.querySelector(loading) && field());
  assert.deepEqual([...container.querySelectorAll('[role="tab"]')].map(tab => tab.textContent), ["People", "Payments"]);
  assert.equal(reads.length, 0);
  await act(async () => root.render(render(true)));
  await act(async () => settleQueries(client));
  assert.equal(reads.some(url => url.endsWith("view=receipts")), false, "payments wait for their tab");
  const linkSection = [...container.querySelectorAll('[role="alert"]')].find(alert => /Your invite link couldn’t load/.test(alert.textContent!))!;
  assert.equal(linkSection.querySelector("input"), null);
  failLink = false;
  await act(async () => {
    linkSection.querySelector<HTMLButtonElement>("button")!.click();
    await settleQueries(client);
  });
  const inviteLink = container.querySelector<HTMLInputElement>('input[aria-label="Your invite link"]');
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
  assert.equal(list().getAttribute("aria-label"), "People you invited");
  const rows = () => [...list().querySelectorAll('[data-slot="data-row"]')];
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].querySelector("a")?.getAttribute("href"), "/@mira");
  assert.match(rows()[0].textContent!, /Mira Chen@mira/);
  assert.equal(rows()[0].querySelector("time")?.getAttribute("datetime"), "2026-11-04T00:00:00.000Z");
  await press("Show more");
  await waitFor(() => [...list().querySelectorAll("button")].some(button => button.textContent === "Try again"), "more invites can be retried");
  assert.equal(rows().length, 1);
  failNextInvitePage = false;
  [...list().querySelectorAll<HTMLElement>("button")].find(button => button.textContent === "Try again")!.focus();
  await press("Try again");
  await waitFor(() => list().querySelector('a[href="https://x.com/kyro"]'), "second invite page");
  await waitFor(() => document.activeElement === list().querySelector('a[href="https://x.com/kyro"]'), "the keyboard goes on at the first new row");
  assert.equal(rows().length, 2, "a person on both pages is one row");
  assert.match(rows()[1].textContent!, /@kyroon X/);
  assert.equal(list().querySelector('a[href="https://x.com/kyro"]')?.getAttribute("aria-label"), "Open @kyro on X");
  assert.equal([...list().querySelectorAll("button")].some(button => button.textContent === "Show more"), false);

  await press("Payments");
  assert.equal(list().getAttribute("aria-label"), "Referral payments");
  assert.match(list().querySelector('[role="alert"]')!.textContent!, /Referral payments couldn’t load/);
  assert.match(list().querySelector("[data-diagnostic]")!.getAttribute("data-diagnostic")!, /service_unavailable/);
  failed = false;
  await press("Try again");
  assert.deepEqual(rows().map(row => row.textContent), ["USDCNovember 20261.74", "MEOWNovember 20260.000175", "SUIOctober 20260.5"]);
  assert.equal(rows()[0].querySelector("time")?.getAttribute("datetime"), "2026-11");
  assert.ok(rows()[0].querySelector('image[href="/blast-ui/coins/usdc.svg"]'));
  assert.ok(rows()[1].querySelector('img[src*="pictures.test"]'));
  await act(async () => setShellPref("amountsHidden", true));
  assert.deepEqual(rows().map(row => row.textContent), ["USDCNovember 2026••••", "MEOWNovember 2026••••", "SUIOctober 2026••••"]);
  await act(async () => setShellPref("amountsHidden", false));
  const link = rows()[0].querySelector("a");
  assert.equal(link?.getAttribute("aria-label"), "View the November 2026 USDC payment");
  assert.equal(link?.getAttribute("href"), `https://suiscan.xyz/mainnet/tx/${digest}`);
  assert.equal(container.querySelector("h1")?.textContent, "Invites");
  assert.equal(container.querySelector('[data-back-bar] a')?.getAttribute("href"), "/@kai_9");
  assert.doesNotMatch(container.textContent!, /4,820/);

  const refresh = () => act(async () => {
    await client.refetchQueries({ queryKey: queryKeys.me.referralMonths("kai_9") });
    await settleQueries(client);
  });
  failed = true;
  await refresh();
  assert.equal(rows().length, 3, "a failed refresh keeps the payments");
  assert.match(list().textContent!, /New payments could not load/);
  failed = false;
  empty = true;
  await refresh();
  assert.match(list().textContent!, /No referral payments yet/);
  failed = true;
  await refresh();
  assert.doesNotMatch(list().textContent!, /No referral payments yet/);
  assert.match(list().querySelector('[role="alert"]')!.textContent!, /Referral payments couldn’t load/);

  await act(async () => root.render(render(false)));
  assert.equal(container.querySelector('[role="tab"]'), null);
  assert.equal(container.querySelector('input[aria-label="Your invite link"]'), null);
  assert.match(container.textContent!, /Sign in to see your invites/);
});
