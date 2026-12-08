import {
  LAUNCH_RECIPIENT_CAPABILITY,
  launchDraftListSchema,
  launchDraftResponseSchema,
  launchDraftResumeSchema,
  socialLaunchDraftPath,
} from "@blast/core/modules/social/contracts/launch.ts";

type Relay = (request: Request) => Promise<Response>;

function privateJson(source: Response, body: unknown, status = source.status): Response {
  const headers = new Headers(source.headers);
  for (const name of ["content-encoding", "content-length", "etag", "last-modified"]) headers.delete(name);
  headers.set("cache-control", "private, no-store");
  return Response.json(body, { status, headers });
}

/** Resume in one browser round trip, including with a backend that still returns the list. */
export async function readLatestLaunchDraft(request: Request, relay: Relay): Promise<Response> {
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(35_000)]);
  const first = await relay(new Request(request, { signal }));
  if (!first.ok) return first;

  const body: unknown = await first.json().catch(() => undefined);
  const resumed = launchDraftResumeSchema.safeParse(body);
  if (resumed.success) return privateJson(first, resumed.data);

  const list = launchDraftListSchema.safeParse(body);
  if (!list.success) return privateJson(first, { error: { code: "invalid_response" } }, 502);
  const id = list.data.drafts[0]?.draft_id;
  if (!id) return privateJson(first, { draft: null });
  if (signal.aborted) return privateJson(first, { error: { code: "service_unavailable" } }, 503);

  const url = new URL(socialLaunchDraftPath(id), request.url);
  const capability = new URL(request.url).searchParams.get(LAUNCH_RECIPIENT_CAPABILITY);
  if (capability !== null) url.searchParams.set(LAUNCH_RECIPIENT_CAPABILITY, capability);
  const headers = new Headers(request.headers);
  headers.delete("if-none-match");
  headers.delete("if-modified-since");
  const detail = await relay(new Request(url, { headers, signal }));
  if (!detail.ok) return detail;

  const draft = launchDraftResponseSchema.safeParse(await detail.json().catch(() => undefined));
  if (!draft.success || draft.data.draft_id !== id) return privateJson(detail, { error: { code: "invalid_response" } }, 502);
  return privateJson(detail, { draft: draft.data });
}
