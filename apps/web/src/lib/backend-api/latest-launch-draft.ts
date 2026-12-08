import {
  LAUNCH_DRAFT_RESUME_PARAMETER,
  LAUNCH_RECIPIENT_CAPABILITY,
  launchDraftListSchema,
  launchDraftResponseSchema,
  socialLaunchDraftPath,
} from "@blast/core/modules/social/contracts/launch.ts";

type Relay = (request: Request) => Promise<Response>;

function privateHeaders(source: Response): Headers {
  const headers = new Headers(source.headers);
  headers.set("cache-control", "private, no-store");
  headers.delete("cdn-cache-control");
  headers.delete("vercel-cdn-cache-control");
  return headers;
}

function privateResponse(source: Response): Response {
  return new Response(source.body, { status: source.status, statusText: source.statusText, headers: privateHeaders(source) });
}

function privateJson(source: Response, body: unknown, status = source.status): Response {
  const headers = privateHeaders(source);
  // A composed body is new JSON: it carries neither upstream's type nor its cookies.
  for (const name of ["content-encoding", "content-length", "content-type", "etag", "last-modified", "set-cookie"]) headers.delete(name);
  return Response.json(body, { status, headers });
}

async function relayJson(response: Response, signal: AbortSignal): Promise<{ body: unknown } | Response> {
  try {
    signal.throwIfAborted();
    const body: unknown = await response.json();
    signal.throwIfAborted();
    return { body };
  } catch (error) {
    if (signal.aborted || (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError"))) {
      const unavailable = privateJson(response, { error: { code: "service_unavailable" } }, 503);
      unavailable.headers.set("retry-after", "5");
      return unavailable;
    }
    return privateJson(response, { error: { code: "invalid_response" } }, 502);
  }
}

/** Resume in one browser round trip using the existing backend routes. */
export async function readLatestLaunchDraft(request: Request, relay: Relay): Promise<Response> {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(35_000)]);
  const listUrl = new URL(request.url);
  // Resume is a web-only option until the backend advertises the same response.
  listUrl.searchParams.delete(LAUNCH_DRAFT_RESUME_PARAMETER);
  // A validator for the composed reply never describes either upstream read.
  const headers = new Headers(request.headers);
  headers.delete("if-none-match");
  headers.delete("if-modified-since");
  const first = await relay(new Request(listUrl, { headers, signal }));
  if (!first.ok) return privateResponse(first);

  const firstJson = await relayJson(first, signal);
  if (firstJson instanceof Response) return firstJson;
  const list = launchDraftListSchema.safeParse(firstJson.body);
  if (!list.success) return privateJson(first, { error: { code: "invalid_response" } }, 502);
  const id = list.data.drafts[0]?.draft_id;
  if (!id) return privateJson(first, { draft: null });

  const url = new URL(socialLaunchDraftPath(id), request.url);
  const capability = listUrl.searchParams.get(LAUNCH_RECIPIENT_CAPABILITY);
  if (capability !== null) url.searchParams.set(LAUNCH_RECIPIENT_CAPABILITY, capability);
  const detail = await relay(new Request(url, { headers, signal }));
  if (!detail.ok) return privateResponse(detail);

  const detailJson = await relayJson(detail, signal);
  if (detailJson instanceof Response) return detailJson;
  const draft = launchDraftResponseSchema.safeParse(detailJson.body);
  if (!draft.success || draft.data.draft_id !== id) return privateJson(detail, { error: { code: "invalid_response" } }, 502);
  return privateJson(detail, { draft: draft.data });
}
