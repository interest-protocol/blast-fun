import { applyPartnerApiHeaders } from "@blast/server/modules/partner-api/v1/response.ts";

/** Return mutable headers and settle discarded HEAD bodies before releasing admission. */
export async function responseForMethod(request: Request, response: Response): Promise<Response> {
  const init = { status: response.status, headers: response.headers };
  if (request.method === "HEAD") {
    await response.body?.cancel();
    return new Response(null, init);
  }
  return new Response(response.body, init);
}

export async function finalizePartnerRefusal(
  request: Request,
  response: Response,
  headers: Headers,
) {
  return applyPartnerApiHeaders(await responseForMethod(request, response), headers);
}
