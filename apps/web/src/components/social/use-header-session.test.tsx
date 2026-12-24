import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../test/fixtures/social/test-dom.ts";
import { useHeaderSession, usePendingCallsign, usePendingHeaderAvatar, type HeaderSession } from "./use-header-session";

const { document } = installTestDom();
const { act } = await import("react");
const { hydrateRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const viewer = { accountId: "pilot", callsign: "pilot", displayName: "Pilot", avatarUrl: null, verified: false };
const pending: HeaderSession = { signedIn: false, viewer: null, viewerLoading: true, viewerError: false };
const signedOut: HeaderSession = { ...pending, viewerLoading: false };
const signedIn: HeaderSession = { ...signedOut, signedIn: true, viewer };

/** Who the header shows: the account, a visitor, or nobody yet. */
function Header({ initial, live }: { initial: HeaderSession | null; live: HeaderSession }) {
  const session = useHeaderSession(initial, live);
  if (session.viewerLoading) return <p>waiting</p>;
  return <p>{session.signedIn ? session.viewer?.callsign : "visitor"}</p>;
}

test("a client remount never reuses the previous account's server header", async (t) => {
  const container = document.createElement("div");
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<Header initial={signedIn} live={pending} />));
  assert.equal(container.textContent, "waiting");
});

for (const [name, initial, first] of [["signed-in", signedIn, "pilot"], ["signed-out", signedOut, "visitor"], ["unknown", null, "waiting"]] as const) {
  test(`server ${name} state hydrates and hands off without reviving an old session`, async (t) => {
    const container = document.createElement("div");
    document.body.append(container);
    const tree = (live = pending) => <Header initial={initial} live={live} />;
    container.innerHTML = renderToString(tree());
    assert.equal(container.textContent, first);
    const errors: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => { root = hydrateRoot(container, tree(), { onRecoverableError: (error) => errors.push(error) }); });
    t.after(async () => { await act(async () => root.unmount()); container.remove(); });
    assert.equal(container.textContent, first);
    const show = async (live: HeaderSession) => { await act(async () => root.render(tree(live))); return container.textContent; };
    assert.equal(await show(signedIn), "pilot");
    assert.equal(await show(signedOut), "visitor");
    assert.equal(await show(pending), "waiting", "a later login must not reuse the original server account");
    assert.equal(await show({ ...signedIn, viewer: { ...viewer, accountId: "another", callsign: "another" } }), "another");
    assert.deepEqual(errors, []);
  });
}

test("the pending photo clears on a different principal and cannot reappear on a client remount", async (t) => {
  const avatarUrl = "/verified-avatar.png";
  const seed = { sessionIdentity: "wallet", avatarUrl };
  function Preview({ sessionIdentity }: { sessionIdentity?: string }) {
    const avatar = usePendingHeaderAvatar(seed, { loading: true, sessionIdentity });
    return <span>{avatar}</span>;
  }

  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(<Preview />);
  assert.equal(container.textContent, avatarUrl);
  const errors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(container, <Preview />, { onRecoverableError: (error) => errors.push(error) }); });
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });

  await act(async () => root.render(<Preview sessionIdentity="wallet" />));
  assert.equal(container.textContent, avatarUrl);
  await act(async () => root.render(<Preview sessionIdentity="did:privy:another-account" />));
  assert.equal(container.textContent, "");
  await act(async () => root.render(<Preview />));
  assert.equal(container.textContent, "");
  await act(async () => root.render(<Preview key="client-remount" sessionIdentity="wallet" />));
  assert.equal(container.textContent, "");
  assert.deepEqual(errors, []);
});

test("the callsign the server read is gone once the session is known, and never returns", async (t) => {
  function Preview({ pending }: { pending: boolean }) {
    return <span>{usePendingCallsign(signedIn, pending)}</span>;
  }
  /** The first page load, then each later answer of the browser. */
  const load = async () => {
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(<Preview pending />);
    const errors: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => { root = hydrateRoot(container, <Preview pending />, { onRecoverableError: (error) => errors.push(error) }); });
    t.after(async () => { await act(async () => root.unmount()); container.remove(); });
    assert.equal(container.textContent, "pilot");
    return { errors, show: async (pending: boolean, key?: string) => { await act(async () => root.render(<Preview key={key} pending={pending} />)); return container.textContent; } };
  };
  const { errors, show } = await load();
  assert.equal(await show(false), "", "known, or signed out before that");
  assert.equal(await show(true), "", "a later login is another person's until proven");
  assert.equal(await show(true, "client-remount"), "");
  // A remount before the first answer must not bring it back either.
  const early = await load();
  assert.equal(await early.show(true, "client-remount"), "");
  assert.deepEqual([...errors, ...early.errors], []);
});
