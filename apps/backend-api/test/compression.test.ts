import assert from "node:assert/strict";
import test from "node:test";

import { acceptsGzip, gzipResponse } from "../src/transport/compression.ts";
import { createBackendServer } from "../src/app/server.ts";

const ROW = {
  key: "0x" + "ab".repeat(32),
  symbol: "BLAST",
  price: "0.00001234",
  marketCap: "128400.55",
  holders: 1_204,
  volume24h: "88211.09",
};
/** Home's shape: many near-identical rows, which is what compresses. */
const HOME = { coins: Array.from({ length: 60 }, (_, index) => ({ ...ROW, rank: index + 1 })) };

function text(body: string, type = "application/json"): Response {
  return new Response(body, { headers: { "Content-Type": type } });
}

function ask(encoding?: string, method = "GET"): Request {
  return new Request("https://api.blast.test/api/social/home", {
    method,
    headers: encoding === undefined ? {} : { "Accept-Encoding": encoding },
  });
}

test("gzip is offered only to a caller that asked for it", () => {
  for (const header of ["gzip", "br, gzip", "gzip;q=0.5", "*", "GZIP", "identity;q=0, *"]) {
    assert.equal(acceptsGzip(header), true, header);
  }
  // A named gzip decides in either order: the wildcard covers only what the
  // caller left unnamed, so it never overrides an explicit refusal.
  for (const header of [
    null,
    "",
    "identity",
    "br",
    "gzip;q=0",
    "*;q=0",
    "gzip;q=0, *;q=1",
    "*;q=1, gzip;q=0",
    // A space before the `;` is allowed, and still a refusal in either order.
    "gzip ;q=0, *;q=1",
    "*;q=1, gzip ;q=0",
    "br, gzip;q=0, *",
  ]) {
    assert.equal(acceptsGzip(header), false, String(header));
  }
});

test("a text answer is packed, and says so, and still reads back whole", async () => {
  const body = JSON.stringify(HOME);
  const packed = gzipResponse(ask("gzip"), text(body));

  assert.equal(packed.headers.get("Content-Encoding"), "gzip");
  assert.equal(packed.headers.get("Vary"), "Accept-Encoding");
  assert.equal(packed.headers.get("Content-Length"), null);

  const bytes = new Uint8Array(await packed.arrayBuffer());
  const unpacked = await new Response(
    new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip")),
  ).text();
  assert.equal(unpacked, body, "The packed body must unpack to the same answer");
  assert.ok(
    bytes.byteLength * 5 < body.length,
    `A Home-shaped answer must shrink by much more than a fifth: ${bytes.byteLength} of ${body.length}`,
  );
});

test("what cannot or must not be packed is left exactly as it was", async () => {
  const cases: [string, Response, Request][] = [
    ["a caller that did not ask", text("x".repeat(4_000)), ask("identity")],
    ["a caller that refused", text("x".repeat(4_000)), ask("gzip;q=0")],
    [
      "an image",
      new Response("x".repeat(4_000), { headers: { "Content-Type": "image/png" } }),
      ask("gzip"),
    ],
    [
      "a gRPC frame",
      new Response("x", { headers: { "Content-Type": "application/grpc-web+proto" } }),
      ask("gzip"),
    ],
    [
      "an already packed answer",
      new Response("x", {
        headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" },
      }),
      ask("gzip"),
    ],
    [
      "a bodyless status",
      new Response(null, { status: 204, headers: { "Content-Type": "application/json" } }),
      ask("gzip"),
    ],
    ["a HEAD", text("x".repeat(4_000)), ask("gzip", "HEAD")],
  ];
  for (const [name, response, request] of cases) {
    assert.equal(gzipResponse(request, response), response, name);
    assert.equal(response.headers.get("Vary"), null, name);
  }
});

test("the transport packs a real answer and the relay's own fetch reads it back", async (t) => {
  const body = JSON.stringify(HOME);
  const runtime = createBackendServer({
    gatewaySecret: "test-only-gateway-secret-01234567890123456789",
    namespace: "test",
    redis: {
      async execute() {
        throw new Error("Direct fixture requests need no gateway Redis.");
      },
    },
    ready: async () => true,
    async handle() {
      return Response.json(HOME);
    },
  });
  t.after(() => runtime.drain());

  const origin = `http://127.0.0.1:${runtime.server.port}`;
  const packed = await fetch(`${origin}/api/v1/market/status`, {
    headers: { "Accept-Encoding": "gzip" },
  });
  // The header proves the answer crossed the socket packed; native fetch then
  // decodes the body and reports the decoded text, exactly as the relay's does.
  assert.equal(packed.headers.get("content-encoding"), "gzip");
  assert.equal(packed.headers.get("vary"), "Accept-Encoding");
  assert.equal(await packed.text(), body);
  assert.equal(packed.headers.get("x-content-type-options"), "nosniff");

  const raw = await fetch(`${origin}/api/v1/market/status`, {
    headers: { "Accept-Encoding": "identity" },
  });
  assert.equal(raw.headers.get("content-encoding"), null);
  assert.equal(await raw.text(), body);
});
