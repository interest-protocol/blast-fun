/**
 * Gzip on the hop to the frontend relay.
 *
 * Home's answer carries every row's price, market cap, holders and volume, and
 * until now it crossed from Render to Vercel raw: nothing in the transport
 * compressed, and both relays asked for `identity`. The relay client already
 * handles a compressed answer — native fetch decodes the body and the client
 * drops the upstream `content-encoding` and length
 * (`packages/core/src/modules/backend-api/relay-client.ts`) — and the signed
 * admission never covers `accept-encoding`, so nothing else has to change.
 *
 * The body is piped, never buffered, so a response that holds its admission
 * until the last chunk leaves (`lifetime.ts`) keeps doing exactly that.
 *
 * Gzip does buffer the bytes themselves: without a flush between chunks, a
 * body written piece by piece arrives only when it ends. No handler streams an
 * answer today, so nothing waits on this, but a future streamed JSON or CSV
 * answer would need a flush or an exemption here.
 */

/** Only text answers compress. A PNG or a gRPC frame is already packed. */
const COMPRESSIBLE = /^(?:application\/json|text\/plain|text\/csv)\b/;

/** A status that carries no body of its own. */
const BODYLESS = new Set([204, 205, 304]);

/**
 * Whether the caller accepts gzip, honouring an explicit `q=0` refusal.
 *
 * An entry that names gzip decides on its own: `gzip;q=0, *;q=1` is a refusal,
 * because the wildcard stands only for the encodings the caller did not name.
 */
export function acceptsGzip(header: string | null): boolean {
  if (!header) {
    return false;
  }
  let wildcard: number | undefined;
  for (const part of header.split(",")) {
    const [token, ...parameters] = part.split(";");
    // The space in `gzip ;q=0` is allowed, so the name is trimmed on its own:
    // an untrimmed `"gzip "` would miss the refusal and let the wildcard win.
    const name = token.trim().toLowerCase();
    const quality = weight(parameters);
    if (name === "gzip") {
      return quality > 0;
    }
    if (name === "*") {
      wildcard = quality;
    }
  }
  return wildcard !== undefined && wildcard > 0;
}

/**
 * An entry's `q` value. No `q` at all means full weight, and so does a value
 * `Number` cannot read, such as `q=abc`. A value it reads as zero, including
 * an empty `q=`, counts as zero: the safe direction, since the only effect is
 * that the answer goes out unpacked.
 */
function weight(parameters: string[]): number {
  const quality = parameters
    .map((parameter) => /^\s*q=([^\s;]*)/i.exec(parameter)?.[1])
    .find((value) => value !== undefined);
  if (quality === undefined) {
    return 1;
  }
  const parsed = Number(quality);
  return Number.isNaN(parsed) ? 1 : parsed;
}

/**
 * The same answer gzipped, when the caller asked for it and the body is text.
 * `response` must own its headers, as the transport's own wrapper leaves it.
 */
export function gzipResponse(request: Request, response: Response): Response {
  if (
    !response.body ||
    request.method === "HEAD" ||
    BODYLESS.has(response.status) ||
    response.headers.has("Content-Encoding") ||
    !COMPRESSIBLE.test(response.headers.get("Content-Type") ?? "") ||
    !acceptsGzip(request.headers.get("Accept-Encoding"))
  ) {
    return response;
  }
  const compressed = new Response(response.body.pipeThrough(new CompressionStream("gzip")), {
    status: response.status,
    headers: response.headers,
  });
  compressed.headers.set("Content-Encoding", "gzip");
  // A handler's own length described the body before it was packed. Nothing
  // between here and the relay caches an answer, so only the packed one needs
  // to say that its body depends on what the caller accepts.
  compressed.headers.delete("Content-Length");
  compressed.headers.append("Vary", "Accept-Encoding");
  return compressed;
}
