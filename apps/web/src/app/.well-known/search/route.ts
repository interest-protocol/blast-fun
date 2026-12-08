import { searchBlastDocs } from "#web/modules/agent-search/search.ts";

export const GET = searchBlastDocs;

export function HEAD(): Response {
  return new Response(null, { status: 405, headers: { Allow: "GET, OPTIONS" } });
}
