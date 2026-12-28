import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { READY_PORTFOLIO } from "#web/test/fixtures/social/ready-portfolio.ts";
import { installTestDom, waitFor } from "#web/test/fixtures/social/test-dom.ts";
import { rows } from "#web/components/blast-ui/blocks/vesting/example-data.ts";
import { createTestQueryClient } from "#web/lib/query/test-client.ts";
import { QueryProvider } from "#web/lib/query/provider.tsx";

const { document } = installTestDom();
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/privy-session.ts")) {
      return { shortCircuit: true, url: "data:text/javascript,const starting={ready:false,authenticated:false,user:null,getAccessToken:async()=>null,logout:async()=>{}};export const usePrivySession=()=>starting;" };
    }
    return nextResolve(specifier, context);
  },
});
const { act } = await import("react");
const { hydrateRoot } = await import("react-dom/client");
const { renderToString } = await import("react-dom/server");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { SocialSession } = await import("#web/components/social/SocialSession.tsx");
const { VestingHub } = await import("./VestingHub.tsx");

const DID = "did:privy:own";

test("the list says You and offers Claim from its first rows, while the sign-in service still starts", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => String(input).includes("/api/vesting")
    ? Response.json({ schedules: rows, next: null })
    : Response.json({}));
  const own = rows[0]!.beneficiary;
  const served = Promise.resolve({ did: DID, address: own, portfolio: READY_PORTFOLIO, readAtMs: Date.now() });
  const seed = {
    did: DID, expiresAtMs: Date.now() + 60_000, account: {
      account_id: "00000000-0000-4000-8000-000000000001", kind: "new" as const, callsign: "pilot", display_name: null, avatar_url: null, x_handle: null,
      verified: false, onboarding: { shown: true, completed: true }, privacy: "private" as const, sharing_since_ms: null,
      wallets: [{ kind: "embedded" as const, address: own, linked_at_ms: 1 }],
    },
  };
  const client = createTestQueryClient();
  const tree = <AppRouterContext value={{ prefetch: () => undefined } as never}><SearchParamsContext value={new URLSearchParams()}>
    <QueryProvider client={client}><SocialSession accountSeed={seed} servedWallet={served}><VestingHub query="" view="" /></SocialSession></QueryProvider>
  </SearchParamsContext></AppRouterContext>;
  const mount = document.createElement("div");
  document.body.append(mount);
  mount.innerHTML = renderToString(tree);
  let root!: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(mount, tree); });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    mount.remove();
  });
  const list = await waitFor(() => mount.querySelector(".card")?.textContent?.includes("NOVA") && mount.querySelector(".card"), "the vestings");
  assert.equal(list.textContent!.match(/You/g)?.length, rows.filter(({ beneficiary }) => beneficiary === own).length, "only the reader's own rows");
  assert.ok([...list.querySelectorAll("a")].some(({ textContent }) => textContent === "Claim"), "and offers Claim");
});
