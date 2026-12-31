import { withAnyAbort } from "#web/lib/any-abort.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { responseDiagnostic, responseError } from "#web/lib/errors.ts";
import { QueryTransientError } from "#web/lib/query/client.ts";

import { parseSocialResponse, type SocialResponseBody } from "./social-api.ts";

type PublicJsonOptions = Readonly<{
  signal?: AbortSignal;
  networkError?: () => Error;
  notFound?: () => Error;
  invalidResponse?: () => Error;
}>;

/** Gives public reads 15 seconds together, or until `signal` ends. */
export const withinReadTime = <Answer>(signal: AbortSignal | undefined, read: (signal: AbortSignal) => Promise<Answer>): Promise<Answer> =>
  withAnyAbort([signal], 15_000, read);

export async function publicJson<Body>(
  path: string,
  what: string,
  contract: SocialResponseBody<Body>,
  options: PublicJsonOptions = {},
): Promise<Body> {
  const { data } = await publicJsonResponse(path, what, contract, options);
  return data;
}

async function publicJsonResponse<Body>(
  path: string,
  what: string,
  contract: SocialResponseBody<Body>,
  options: PublicJsonOptions = {},
): Promise<Readonly<{ data: Body; headers: Headers }>> {
  let response: Response;
  try {
    response = await gatedFetch(path, {
      credentials: "same-origin",
      headers: { accept: "application/json" },
      signal: options.signal,
    });
  } catch (error) {
    throw options.networkError ? options.networkError() : error;
  }

  if (response.status === 404 && options.notFound) throw options.notFound();
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw responseError(body, response, `${what} could not load. Try again.`);

  const parsed = parseSocialResponse(contract, body);
  if (parsed) return { data: parsed.data, headers: response.headers };
  throw options.invalidResponse?.() ?? new QueryTransientError(
    "Something went wrong on our side.",
    response.status,
    responseDiagnostic(response).requestId,
    "invalid_response",
  );
}
