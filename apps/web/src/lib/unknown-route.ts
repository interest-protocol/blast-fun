/**
 * What an API from before a route refuses it with, though the website's own server knows it: a signed-in read, and a
 * public one. Neither answers 404, and neither is what a trader without permission is told.
 */
const REFUSALS: ReadonlySet<unknown> = new Set(["private_gateway_forbidden", "read_forbidden"]);

export const refusesRoute = (code: unknown) => REFUSALS.has(code);

/** Whether a server has no answer to this question: it doesn't know the route, or what was asked of it. */
export async function noSuchRead(response: Response): Promise<boolean> {
  if (response.status !== 403) return response.status === 400 || response.status === 404;
  const body = await response.json().catch(() => null) as { error?: { code?: unknown } } | null;
  return refusesRoute(body?.error?.code);
}
