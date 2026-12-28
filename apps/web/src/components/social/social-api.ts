import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { responseDiagnostic } from "#web/lib/errors.ts";

import { socialRequestAuth, type AccessTokenSource, type SocialRequestAuth } from "./social-fetch.ts";

export type TokenSource = AccessTokenSource;

export type ApiResult<Body> =
  | Readonly<{ status: "ok"; body: Body; httpStatus: number }>
  | Readonly<{ status: "refused"; code: string; retryAfterSeconds: number | null; reasons?: readonly string[]; httpStatus?: number; requestId?: string }>
  | Readonly<{ status: "error"; code?: string; httpStatus?: number; requestId?: string }>;

export type SocialApiOptions = Readonly<{ getAccessToken: TokenSource; signal?: AbortSignal; fetch?: typeof globalThis.fetch }>;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function socialErrorBody(value: unknown): Record<string, unknown> | null {
  return isRecord(value) && isRecord(value.error) ? value.error : null;
}

/**
 * One call to a signed-in social route: the viewer's credentials, never
 * cached, the published refusal decoded. Shared by Settings, Notifications
 * (UI-13) and Profile (UI-06), so the session rework (OA-16) changes one
 * place. A JSON `body`, a `raw` one sent with its own type (a picture
 * upload), or a `form` the browser encodes as `multipart/form-data` (a sale
 * cover, R3-28).
 */
type SocialApiInit = Readonly<{ method: "GET" | "PUT" | "POST" | "DELETE"; headers?: Readonly<Record<string, string>>; body?: unknown; raw?: Blob; form?: FormData }>;

export type SocialResponseBody<Body> =
  { safeParse: (value: unknown) => { success: true; data: Body } | { success: false } };

/**
 * A contract that is a **closed** object: one that refuses a key it does not
 * name. Read by shape, not with `instanceof`, because the contract is built
 * against `@blast/core`'s copy of the schema library and reaches this module
 * through a duck type. `strip()` keeps every field rule and every refinement,
 * and leaves an unknown key out of the value it returns.
 */
type StrippableContract<Body> = SocialResponseBody<Body> & {
  def: { type: string; shape?: Readonly<Record<string, unknown>>; catchall?: { def: { type: string } } };
  strip: () => SocialResponseBody<Body>;
};

/**
 * The fields that make an answer something the reader signs. A contract that
 * names one is never made tolerant, wherever it is read from and however it was
 * declared — derived from a strict parent with `.extend()`, reached through a
 * local name, or read by a helper of its own. `exactSocialResponse` says the
 * same thing at a call site; this is the floor under it, so the rule does not
 * depend on anyone remembering to wrap a new read.
 */
const SIGNED_FIELDS = ["transaction_bytes", "transaction_kind_bytes"] as const;
/** Whose the rest is. An answer that says so where this bundle expects nothing may be somebody else's. */
const OWNER_FIELDS: ReadonlySet<string> = new Set(["address", "wallet", "wallet_address", "owner", "owner_address", "callsign", "account_id", "user_id"]);

function isClosedObject<Body>(contract: SocialResponseBody<Body>): contract is StrippableContract<Body> {
  const candidate = contract as Partial<StrippableContract<Body>>;
  if (typeof candidate.strip !== "function" || candidate.def?.type !== "object") return false;
  // Unions, arrays, records and read-only wrappers come through here too, and have no object keys to loosen.
  // An object that already carries the rest of the answer on purpose (`.loose()`, as the sponsored
  // transaction reads do) is left exactly as it is: loosening it further would instead DROP those fields.
  if (candidate.def.catchall?.def.type !== "never") return false;
  const shape = candidate.def.shape;
  return !shape || !SIGNED_FIELDS.some((field) => field in shape);
}

/**
 * Whether this contract is read exactly as declared, with no tolerance for a
 * field this bundle has never heard of. Read by `signing-reads.test.ts`, which
 * holds the rule that every answer carrying transaction bytes is read exactly.
 */
export function readsExactly<Body>(contract: SocialResponseBody<Body>): boolean {
  return tolerantContract(contract) === contract;
}

/**
 * This contract read exactly as declared, unknown key and all. A build-and-sign
 * answer is read through this: there an unknown field means the server asked for
 * something the reader never saw before signing, and refusing is the right
 * answer. The wrapper hides the shape the tolerance is found by, so the rule
 * holds however the contract is later declared.
 */
export function exactSocialResponse<Body>(contract: SocialResponseBody<Body>): SocialResponseBody<Body> {
  return {
    // Without the reasons for a refusal, which `readSocialAnswer` would forgive by.
    safeParse(value) {
      const read = contract.safeParse(value);
      return read.success ? read : { success: false };
    },
  };
}

/** One tolerant contract per strict one, so a shape is rebuilt once and not per answer. */
const tolerantContracts = new WeakMap<object, SocialResponseBody<unknown>>();

/**
 * The same contract, reading an answer that carries a field this bundle has
 * never heard of. A field the server adds must not break the tab that is open
 * when it ships, so an unknown top-level key is ignored and left out of the
 * value, while a missing required field, a wrong type and a refused value all
 * still fail (Jose, 2026-12-04: "schemas should not throw with unknown fields
 * only wrong fields to allow additive features to be shipped fast").
 *
 * The **top level only**. Inside the answer, a row, a nested object or the
 * member of a union still refuses a key it does not name: `readSocialAnswer`
 * forgives those too, for answers that are only read. A new value for a field
 * that names its values still fails the whole answer in both.
 *
 * An answer the reader signs never reaches the tolerant path. A contract that
 * names one of `SIGNED_FIELDS` is refused by `isClosedObject` whatever its call
 * site says, and the reads whose signed field is named something else say so
 * themselves with `exactSocialResponse`: the wallet challenge
 * (`socialWalletChallengeSchema`, which signs a `message`) and the commit build
 * (`socialCommitBuildSchema`). The claim reads
 * (`socialClaimSchema`, `launchClaimSchema`) are wrapped as well, and are
 * covered by the field rule too. The two sponsored transaction reads
 * (`sponsoredTransactionSchema`, `executedSponsoredSchema`) are declared
 * `.loose()`, which this leaves alone. `curvePaymentBuildSchema`,
 * `curveSponsoredBuildSchema` and the publish plans are plain objects, which
 * have always dropped an unknown key; this changes nothing for them. The
 * sign-in challenge (`socialWalletSignInChallengeSchema`) is exact only because
 * its reader parses it directly: route it through here wrapped in
 * `exactSocialResponse`, never bare.
 */
function tolerantContract<Body>(contract: SocialResponseBody<Body>): SocialResponseBody<Body> {
  if (!isClosedObject(contract)) return contract;
  const known = tolerantContracts.get(contract);
  if (known) return known as SocialResponseBody<Body>;
  const tolerant = contract.strip();
  tolerantContracts.set(contract, tolerant as SocialResponseBody<unknown>);
  return tolerant;
}

export function parseSocialResponse<Body>(contract: SocialResponseBody<Body>, value: unknown): { data: Body } | null {
  const parsed = tolerantContract(contract).safeParse(value);
  return parsed.success ? parsed : null;
}

type Issue = Readonly<{ code?: string; path: readonly PropertyKey[]; keys?: readonly string[]; errors?: readonly (readonly Issue[])[] }>;
type UnknownKey = Readonly<{ path: readonly PropertyKey[]; key: string }>;

/** The keys these issues call unknown, and whether that is `all` they complain of. */
function unknownKeys(issues: readonly Issue[], at: readonly PropertyKey[] = []): Readonly<{ keys: readonly UnknownKey[]; all: boolean }> {
  const read = issues.map(({ code, path, keys = [], errors = [] }) => {
    const here = [...at, ...path];
    return code === "unrecognized_keys" ? { keys: keys.map((key) => ({ path: here, key })), all: true } : unknownToMembers(errors, here);
  });
  return { keys: read.flatMap(({ keys }) => keys), all: read.every(({ all }) => all) };
}

/** Of a union's members, the one that knows the most of the answer is the one it was written for. A key that another member knows is no new one, so its value is what is wrong. */
function unknownToMembers(errors: readonly (readonly Issue[])[], at: readonly PropertyKey[]): ReturnType<typeof unknownKeys> {
  const members = errors.filter((issues) => !issues.some(({ code, path }) => code === "invalid_type" && path.length === 0)).map((issues) => unknownKeys(issues, at));
  const isNew = (steps: readonly PropertyKey[]) => members.every(({ keys }) => keys.some(({ path, key }) => [...path, key].every((step, index) => step === steps[index])));
  const fits = members.filter(({ keys, all }) => all && keys.every(({ path, key }) => isNew([...path, key])));
  return fits.sort((a, b) => a.keys.length - b.keys.length)[0] ?? { keys: [], all: false };
}

/** A copy of `value` without those keys. */
function withoutKeys(value: unknown, unknown: readonly UnknownKey[]): unknown {
  const copy: unknown = structuredClone(value);
  for (const { path, key } of unknown) {
    const owner = path.reduce<unknown>((inner, step) => (inner as Record<PropertyKey, unknown>)[step], copy);
    delete (owner as Record<string, unknown>)[key];
  }
  return copy;
}

/**
 * `parseSocialResponse` for an answer that is only read, never signed: a field this bundle does not know is left out
 * wherever it stands, also inside a row, so a page that was open when the server changed keeps its lists. An answer
 * that holds transaction bytes gets no such leave.
 */
export function readSocialAnswer<Body>(contract: SocialResponseBody<Body>, value: unknown): { data: Body } | null {
  const reader = tolerantContract(contract);
  const parsed: { success: true; data: Body } | { success: false; error?: { issues: readonly Issue[] } } = reader.safeParse(value);
  if (parsed.success) return parsed;
  const unknown = unknownKeys(parsed.error?.issues ?? []);
  if (!unknown.all || !unknown.keys.length || unknown.keys.some(({ key }) => OWNER_FIELDS.has(key))) return null;
  const text = JSON.stringify(value);
  if (SIGNED_FIELDS.some((field) => text.includes(`"${field}":`))) return null;
  const again = reader.safeParse(withoutKeys(value, unknown.keys));
  return again.success ? again : null;
}

/** What a GET brings is only read; the answer to anything else may be what the reader signs next. */
function answerOf<Body>(method: SocialApiInit["method"], contract: SocialResponseBody<Body>, body: unknown): { data: Body } | null {
  return method === "GET" ? readSocialAnswer(contract, body) : parseSocialResponse(contract, body);
}

function socialRequestBody(init: SocialApiInit): Readonly<{ headers: Record<string, string>; body?: Blob | FormData | string }> {
  const headers: Record<string, string> = init.raw ? { "content-type": init.raw.type } : init.body === undefined ? {} : { "content-type": "application/json" };
  if (init.form) return { headers, body: init.form };
  if (init.raw) return { headers, body: init.raw };
  if (init.body === undefined) return { headers };
  return { headers, body: JSON.stringify(init.body) };
}

function transportFailureCode(signal?: AbortSignal): string {
  return signal?.aborted ? "request_cancelled" : "network_unavailable";
}

export async function callSocialApi<Body>(
  options: SocialApiOptions,
  path: string,
  init: SocialApiInit,
  contract: SocialResponseBody<Body>,
): Promise<ApiResult<Body>> {
  const request = options.fetch ?? gatedFetch;
  const send = async (auth: SocialRequestAuth): Promise<Response> => {
    const payload = socialRequestBody(init);
    return request(path, {
      ...payload,
      method: init.method,
      cache: "no-store",
      credentials: auth.credentials,
      signal: options.signal,
      headers: {
        ...init.headers,
        ...auth.headers,
        ...payload.headers,
      },
    });
  };
  const auth = await socialRequestAuth(options.getAccessToken);
  if (options.signal?.aborted) return { status: "error", code: "request_cancelled" };
  if (!auth) return { status: "error", code: "authentication_unavailable" };
  let response: Response;
  let body: unknown;
  try {
    response = await send(auth);
    body = await response.json().catch(() => null);
    // A token the server no longer takes (it rotated, or the read went out
    // while the session was still settling): ask for the token again and
    // resend once, so the viewer is not shown signed out until a reload.
    if (response.status === 401 && socialErrorBody(body)?.code === "unauthorized") {
      const again = await socialRequestAuth(options.getAccessToken);
      // The same token again would only be refused again.
      if (again?.headers.authorization && again.headers.authorization !== auth.headers.authorization && !options.signal?.aborted) {
        response = await send(again);
        body = await response.json().catch(() => null);
      }
    }
  } catch {
    return { status: "error", code: transportFailureCode(options.signal) };
  }
  const reference = responseDiagnostic(response);
  if (response.ok) {
    const parsed = answerOf(init.method, contract, body);
    if (parsed) {
      return { status: "ok", body: parsed.data, httpStatus: response.status };
    }
    return { status: "error", code: "invalid_response", ...reference };
  }
  const error = socialErrorBody(body);
  if (!error || typeof error.code !== "string") return { status: "error", code: "invalid_response", ...reference };
  const reasons = error.reasons;
  return { status: "refused", code: error.code, ...reference, retryAfterSeconds: reference.retryAfterSeconds ?? null,
    ...(Array.isArray(reasons) && reasons.every((reason) => typeof reason === "string") ? { reasons } : {}),
  };
}
