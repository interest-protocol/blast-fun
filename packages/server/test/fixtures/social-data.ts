import type { SocialDataFetch } from "../../src/modules/social/social-data/client.ts";

/** A field left out is left out of the answer too. */
type Profile = Readonly<{ handle?: string; followers?: number }>;
type Failure = Readonly<{ status: number; headers?: Record<string, string> }> | "timeout" | "malformed" | "strangers";

/** SocialData for tests: made-up X accounts, one balance, and its documented answers and prices. Nothing leaves the process. */
export function socialDataFixture(input: Readonly<{ profiles?: Record<string, Profile>; balanceUsd?: number }> = {}) {
  const profiles = new Map(Object.entries(input.profiles ?? {}));
  const calls: { endpoint: "handle" | "ids" | "balance"; asked: readonly string[]; status: number }[] = [];
  const state = {
    balanceUsd: input.balanceUsd ?? 10,
    profiles,
    now: Date.now as () => number,
    /** The next answers for a paid endpoint, before the account's own. A 404 here is a gateway's: it does not say "User not found". */
    failures: [] as Failure[],
    /** Whether a batch with an unknown id is a 404 for the whole batch. SocialData's docs leave it open. */
    strictBatches: false,
    /** Holds paid answers until it resolves; a cancelled request ends at once. */
    gate: Promise.resolve() as Promise<void>,
  };
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(body, { status, headers });
  const userOf = ([id, profile]: readonly [string, Profile]) => ({ id: Number(id), id_str: id, screen_name: profile.handle, followers_count: profile.followers });

  /** Answers without data in the last hour: three are free, then each costs a lookup. */
  let empty: number[] = [];
  function bill(returned: number): void {
    if (returned > 0) { state.balanceUsd -= returned * 0.0002; return; }
    empty = [...empty.filter((ms) => state.now() - ms < 3_600_000), state.now()];
    if (empty.length > 3) state.balanceUsd -= 0.0002;
  }

  function paid(found: readonly (readonly [string, Profile])[], answer: () => Response): Response {
    const failure = state.failures.shift();
    if (failure === "timeout") throw new DOMException("timed out", "TimeoutError");
    if (failure === "malformed") return json({ unexpected: true });
    if (failure === "strangers") return json({ users: [{ id_str: "0", screen_name: "stranger", followers_count: 1 }] });
    if (failure) return json({ status: "error" }, failure.status, failure.headers);
    if (state.balanceUsd <= 0) return json({ status: "error", message: "Insufficient balance" }, 402);
    bill(found.length);
    return answer();
  }

  const fetch: SocialDataFetch = async (url, init) => {
    const { pathname } = new URL(url);
    if (new Headers(init.headers).get("authorization") !== "Bearer fixture-key") return json({ message: "Unauthenticated." }, 401);
    if (pathname === "/user/balance") {
      calls.push({ endpoint: "balance", asked: [], status: 200 });
      return json({ balance_usd: state.balanceUsd });
    }
    const byIds = pathname === "/twitter/users-by-ids";
    if ((init.method ?? "GET") !== (byIds ? "POST" : "GET")) return json({ message: "Method not allowed" }, 405);
    const asked = byIds ? (JSON.parse(String(init.body)) as { ids: string[] }).ids : [decodeURIComponent(pathname.slice("/twitter/user/".length))];
    const call = { endpoint: byIds ? "ids" as const : "handle" as const, asked, status: 0 };
    calls.push(call);
    const cancelled = Promise.withResolvers<never>();
    init.signal?.addEventListener("abort", () => cancelled.reject(init.signal?.reason), { once: true });
    init.signal?.throwIfAborted();
    await Promise.race([state.gate, cancelled.promise]);
    // The path takes a numeric id too, as SocialData's does.
    const found = [...profiles].filter(([id, profile]) => asked.some((value) => value === id || (!byIds && value.toLowerCase() === profile.handle?.toLowerCase())));
    const response = byIds && state.strictBatches && found.length < asked.length ? paid([], () => json({ status: "error", message: "User not found" }, 404)) : paid(found, () => byIds ? json({ users: found.map(userOf) })
      : found[0] ? json(userOf(found[0])) : json({ status: "error", message: "User not found" }, 404));
    call.status = response.status;
    return response;
  };

  const count = (endpoint: "handle" | "ids" | "balance") => calls.filter((call) => call.endpoint === endpoint).length;
  return { state, calls, count, fetch, askedIds: () => calls.filter((call) => call.endpoint === "ids").flatMap((call) => call.asked) };
}
