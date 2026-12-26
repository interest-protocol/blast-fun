import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { fetchSocialAccount, socialAccountFromSession, type SocialAccountState } from "./social-account-client";
import { useSocialAccountSession } from "./use-social-account-session";

test("a refused account read survives the wallet hint clearing; a retry or a successful sign-in ends it", async () => {
  const dom = new JSDOM('<div id="mount"></div>', { url: "https://blast.test" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById("mount")!);
  let session!: ReturnType<typeof useSocialAccountSession>;
  let input = {
    ready: false,
    authenticated: false,
    wallet: false,
    accountState: socialAccountFromSession({ ready: false, authenticated: false })!,
  };
  function Probe() {
    session = useSocialAccountSession(input);
    return null;
  }
  async function status(next: Partial<typeof input>) {
    input = { ...input, ...next };
    await act(async () => root.render(<Probe />));
    return session.sessionStatus;
  }
  try {
    assert.equal(await status({}), "pending");
    const noSession = socialAccountFromSession({ ready: true, authenticated: false })!;
    assert.equal(await status({ ready: true, accountState: noSession }), "signed_out");

    const refused = await fetchSocialAccount({
      getAccessToken: async () => "test-token",
      fetch: async () => new Response(null, { status: 401 }),
    });
    assert.equal(refused.status, "signed_out", "the client folds a refused read into signed_out");
    assert.equal(await status({ authenticated: true, accountState: refused }), "refused");
    assert.equal(await status({ authenticated: false, wallet: true, accountState: refused }), "refused");
    assert.equal(await status({ wallet: false, accountState: noSession }), "refused", "a cleared wallet hint is not a sign-out");
    await act(async () => session.resetRefusal());
    assert.equal(session.sessionStatus, "signed_out");

    assert.equal(await status({ authenticated: true, accountState: refused }), "refused");
    const account = { status: "ready", account: { account_id: "account-1" } } as SocialAccountState;
    assert.equal(await status({ accountState: account }), "authenticated");
    assert.equal(await status({ authenticated: false, accountState: noSession }), "signed_out");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
