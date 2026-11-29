/**
 * Replaces one nonce with another in a response, streaming: every header
 * value, and every byte of a text body, so no copy of the old nonce survives
 * anywhere the browser can read it. A match split across two chunks is still
 * found: the last `nonce.length - 1` bytes of each chunk wait for the next.
 *
 * The page carries the nonce outside tag attributes too (the server props
 * React streams in inline scripts), which is why this scans bytes rather than
 * rewriting `nonce` attributes. A nonce is base64url, so it is ASCII and can
 * never match inside a multi-byte UTF-8 character. The search is the runtime's
 * native `Buffer.indexOf` (`nodejs_compat`), about ten times a JavaScript loop.
 */
import { Buffer } from "node:buffer";

const NONCE = /'nonce-([A-Za-z0-9_-]+)'/g;
/** Bodies we never scan: binary media, and event streams a held tail would delay. */
const UNSCANNED = /^(?:image\/(?!svg)|video\/|audio\/|font\/|text\/event-stream|application\/(?:octet-stream|pdf|zip|wasm))/i;
/** Validators of the old bytes, and the length, which no longer describe the body. */
const STALE_HEADERS = ["content-length", "etag", "last-modified"];

/** Every distinct nonce source in a Content-Security-Policy value. */
export function policyNonces(policy: string | null): string[] {
  return [...new Set([...(policy ?? "").matchAll(NONCE)].map((match) => match[1]!))];
}

/**
 * A random base64url nonce exactly as long as `rendered`, so the page's bytes
 * keep their length: React's flight data prefixes some text rows with their
 * byte length. The origin's 32-character nonce gives 192 random bits.
 */
export function freshNonce(rendered: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(Math.ceil((rendered.length * 3) / 4)));
  return Buffer.from(bytes).toString("base64url").slice(0, rendered.length);
}

/** Copies replaced so far; a chunk is counted before it is passed on. */
export type Tally = { copies: number };

/** A byte stream with every `from` replaced by `to`, counted in `tally`. */
export function replacing(from: string, to: string, tally: Tally = { copies: 0 }): TransformStream<Uint8Array, Uint8Array> {
  if (from === "") throw new Error("replacing: empty needle");
  const needle = Buffer.from(from);
  const replacement = new TextEncoder().encode(to);
  let carry: Uint8Array = new Uint8Array(0);
  return new TransformStream({
    transform(chunk, controller) {
      const joined = carry.length === 0 ? chunk : concat(carry, chunk);
      const buffer = Buffer.from(joined.buffer, joined.byteOffset, joined.byteLength);
      const matches: number[] = [];
      for (let at = buffer.indexOf(needle); at !== -1; at = buffer.indexOf(needle, at + needle.length)) matches.push(at);
      const end = matches.length > 0 ? matches.at(-1)! + needle.length : 0;
      const keep = Math.max(end, buffer.length - (needle.length - 1));
      tally.copies += matches.length;
      carry = buffer.slice(keep);
      if (keep === 0) return;
      // One chunk out per chunk in: every enqueue costs a promise turn downstream.
      const out = new Uint8Array(keep + matches.length * (replacement.length - needle.length));
      let read = 0;
      let written = 0;
      for (const at of matches) {
        out.set(buffer.subarray(read, at), written);
        written += at - read;
        out.set(replacement, written);
        written += replacement.length;
        read = at + needle.length;
      }
      out.set(buffer.subarray(read, keep), written);
      controller.enqueue(out);
    },
    flush(controller) {
      if (carry.length > 0) controller.enqueue(carry);
    },
  });
}

function concat(head: Uint8Array, tail: Uint8Array): Uint8Array {
  const joined = new Uint8Array(head.length + tail.length);
  joined.set(head);
  joined.set(tail, head.length);
  return joined;
}

export type Swap = Readonly<{ from: string; to: string; tally?: Tally }>;

/**
 * `response` without the `drop` headers and, given a `swap`, with `from`
 * replaced by `to` in every header and, unless the body is binary media or an
 * event stream, in the body, counting the body's copies in `tally`.
 */
export function stamped(response: Response, swap: Swap | null, drop: readonly string[] = []): Response {
  const dropped = new Set([...STALE_HEADERS, ...drop].map((name) => name.toLowerCase()));
  const headers = new Headers();
  for (const [name, value] of response.headers) {
    if (!dropped.has(name)) headers.append(name, swap === null ? value : value.replaceAll(swap.from, swap.to));
  }
  const scan = swap !== null && response.body !== null && !UNSCANNED.test(response.headers.get("content-type") ?? "");
  const body = scan ? response.body!.pipeThrough(replacing(swap.from, swap.to, swap.tally)) : response.body;
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * `response` with its body held back until the first replaced copy has gone
 * through `tally`, or null when the body ends with none: a page whose scripts
 * do not carry the policy's nonce is refused before a byte reaches the
 * browser. Next writes the nonce in the first scripts of `<head>`, so little
 * is held.
 */
export async function fromFirstCopy(response: Response, tally: Tally): Promise<Response | null> {
  if (response.body === null) return null;
  const reader = response.body.getReader();
  const held: Uint8Array[] = [];
  while (tally.copies === 0) {
    const { done, value } = await reader.read();
    if (done) return null;
    held.push(value);
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of held) controller.enqueue(chunk);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}
