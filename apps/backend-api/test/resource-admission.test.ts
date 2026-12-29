import { loginAdmissionGuard } from "@blast/server/operators/login-admission.ts";
import { deploymentIdentity } from "@blast/core/lib/config/deployment-identity.ts";
import { PRIVATE_ROUTES, privateRoute } from "@blast/core/modules/backend-api/private-routes.ts";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { quotaNamespace } from "@blast/core/lib/web-security/redis-rate-limits.ts";
import { privateBackendRelay } from "@blast/server/private/relay.ts";
import { parseRelayConfig } from "@blast/server/private/relay-config.ts";
import { trackRequestWork } from "@blast/server/lib/request-work.ts";
import { TRANSPORT_LIMITS } from "../src/transport/contracts.ts";
import { createTransportAdmission } from "../src/transport/admission.ts";
import { requestTarget } from "../src/transport/request.ts";
import { createBackendHttp, type BackendHttpOptions } from "../src/app/server.ts";
import { deferred } from "../../../packages/core/test/kit.ts";

const siteOrigin = "https://frontend.test";
const environment = {
  NEXT_PUBLIC_SITE_URL: siteOrigin,
  BLAST_BACKEND_API_ORIGIN: "https://backend.test",
  BLAST_REDIS_NAMESPACE: "local-resource-admission",
  BLAST_BACKEND_GATEWAY_SECRET: "synthetic-private-resource-secret-0123456789",
};

function fixture(overrides: Partial<BackendHttpOptions> = {}) {
  const backend = createBackendHttp({
    namespace: quotaNamespace(environment.BLAST_REDIS_NAMESPACE, deploymentIdentity(environment)),
    gatewaySecret: environment.BLAST_BACKEND_GATEWAY_SECRET,
    redis: {
      async execute() {
        return "OK";
      },
    },
    ready: async () => true,
    handle: async () => {
      throw new Error("Private dispatch required");
    },
    ...overrides,
  });
  const relay = privateBackendRelay(parseRelayConfig(environment), {
    clientAddress: () => "192.0.2.1",
    fetch: (input, init) => backend.fetch(new Request(input, init), "127.0.0.1"),
  });
  return { backend, relay };
}

async function consumed(response: Response) {
  await response.arrayBuffer();
  return response.status;
}

test("gateway refusals hold ordinary capacity until their response body settles", async () => {
  const { backend } = fixture({ maxInflight: 1 });
  const denied = () =>
    backend.fetch(
      new Request("https://backend.test/api/v1/prices", {
        headers: { "x-blast-gateway-signature": "invalid" },
      }),
      "127.0.0.1",
    );
  try {
    const first = await denied();
    assert.equal(first.status, 403);
    assert.equal(await consumed(await denied()), 503);
    assert.equal(await consumed(first), 403);
    assert.equal(await consumed(await denied()), 403);
  } finally {
    await backend.drain();
  }
});

test("login admission checks its own bearer before reading or reserving an upload", async () => {
  const adminToken = "synthetic-operator-token-0123456789";
  const loginAdmissionToken = "synthetic-login-admission-token-0123456789";
  const { backend } = fixture({
    maxInflight: 1,
    adminToken,
    authorizeLoginAdmission: loginAdmissionGuard(loginAdmissionToken),
    handle: async () => new Response("admitted"),
  });
  const request = (token: string, body: string) =>
    new Request("https://backend.test/api/admin/login-admission", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body,
    });
  try {
    const upload = request(adminToken, "x".repeat(TRANSPORT_LIMITS.adminBodyBytes + 1));
    const denied = await backend.fetch(upload, "127.0.0.1");
    assert.equal(denied.status, 401);
    assert.equal(upload.bodyUsed, false);
    const valid = await backend.fetch(request(loginAdmissionToken, "{}"), "127.0.0.1");
    try {
      const signed = request(loginAdmissionToken, "{}");
      signed.headers.set("x-blast-gateway-signature", "fixture");
      const refused = await backend.fetch(signed, "127.0.0.1");
      assert.equal(refused.status, 403);
      assert.equal((await refused.json()).error.code, "gateway_forbidden");
      assert.equal(signed.bodyUsed, false);
    } finally {
      assert.equal(await consumed(valid), 200);
    }
    assert.deepEqual(await denied.json(), { error: "Login admission refused" });
  } finally {
    await backend.drain();
  }
});

test("an unreadable owner refusal returns 503 and releases admission", async () => {
  const refusal = new Response("unavailable");
  const reader = refusal.body!.getReader();
  let calls = 0;
  const { backend } = fixture({
    maxInflight: 1,
    handle: async () => {
      calls++;
      if (calls === 1) {
        throw refusal;
      }
      return new Response("ok");
    },
  });
  const request = () =>
    backend.fetch(new Request("https://backend.test/api/v1/prices"), "127.0.0.1");
  try {
    assert.equal(await consumed(await request()), 503);
    assert.equal(await consumed(await request()), 200);
    assert.equal(calls, 2);
  } finally {
    reader.releaseLock();
    await backend.drain();
  }
});

for (const first of ["response", "upload"] as const) {
  test(`operator refusals retain admission when the ${first} settles first`, async () => {
    const cleanup = deferred();
    const token = "test-operator-token-for-resource-admission";
    const { backend } = fixture({
      maxInflight: 1,
      adminToken: token,
      handle: async () => new Response("ok"),
    });
    const request = (body?: ReadableStream<Uint8Array>) =>
      backend.fetch(
        new Request("https://backend.test/api/admin/partner-keys", {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body,
        }),
        "127.0.0.1",
      );
    try {
      const upload = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(TRANSPORT_LIMITS.adminBodyBytes + 1));
        },
        cancel: () => cleanup.promise,
      });
      const refusal = await request(upload);
      assert.equal(refusal.status, 413);
      if (first === "response") {
        await consumed(refusal);
      } else {
        cleanup.resolve();
        await pause(0);
      }
      assert.equal(await consumed(await request()), 503);
      cleanup.resolve();
      if (first === "upload") {
        await consumed(refusal);
      }
      await pause(0);
      assert.equal(await consumed(await request()), 200);
    } finally {
      cleanup.resolve();
      await backend.drain();
    }
  });
}

test("coalesced readiness has bounded reserved capacity and retains dependency/draining failures", async () => {
  const owner = deferred();
  const entered = deferred();
  const probe = deferred();
  let calls = 0;
  const { backend, relay } = fixture({
    maxInflight: 1,
    ready: async () => {
      calls++;
      await probe.promise;
      return true;
    },
    privateApi: {
      siteOrigin,
      async handle() {
        entered.resolve();
        await owner.promise;
        return new Response("owned");
      },
    },
  });
  const pending = relay(new Request(siteOrigin + "/api/social/me"));
  await entered.promise;
  const probes = Array.from({ length: 8 }, () =>
    backend.fetch(new Request("https://backend.test/v1/health"), "127.0.0.1", 100),
  );
  await pause(0);
  assert.equal(calls, 1, "all admitted probes share one dependency operation");
  assert.equal(
    await consumed(await backend.fetch(new Request("https://backend.test/v1/health"), "127.0.0.1")),
    503,
    "probe response admission is bounded independently",
  );
  probe.resolve();
  assert.deepEqual(
    await Promise.all(probes.map(async (result) => consumed(await result))),
    Array(8).fill(200),
    "ordinary saturation cannot fail passing readiness",
  );
  const drained = backend.drain();
  assert.equal(
    await consumed(await backend.fetch(new Request("https://backend.test/v1/health"), "127.0.0.1")),
    503,
    "a cached pass cannot override draining",
  );
  owner.resolve();
  assert.equal(await consumed(await pending), 200);
  await drained;
  const failed = fixture({
    ready: async () => {
      throw new Error("dependency unavailable");
    },
  }).backend;
  assert.equal(
    await consumed(await failed.fetch(new Request("https://backend.test/v1/health"), "127.0.0.1")),
    503,
  );
  await failed.drain();
});

for (const [name, maximum, path, method] of [
  ["render", 2, "/presale/synthetic/share-image", "GET"],
  ["quote", 4, "/api/social/trades/quote", "POST"],
  ["trade", 4, "/api/social/trades", "POST"],
  ["long-work", 4, "/api/social/me/wallet", "GET"],
] as const) {
  test(`${name} capacity remains owned until actual work settles`, async () => {
    const work = deferred();
    let owners = 0;
    const { backend, relay } = fixture({
      privateApi: {
        siteOrigin,
        async handle(request) {
          if (new URL(request.url).pathname !== "/api/social/me") {
            owners++;
            trackRequestWork(work.promise);
          }
          return new Response("accepted");
        },
      },
    });
    const expensive = () => relay(new Request(siteOrigin + path, { method }));
    try {
      for (let i = 0; i < maximum; i++) {
        assert.equal(await consumed(await expensive()), 200);
      }
      assert.equal(
        await consumed(await expensive()),
        503,
        "finishing the visible response does not free provider/render work",
      );
      assert.equal(owners, maximum, "refused work never enters the owner");
      assert.equal(
        await consumed(await relay(new Request(siteOrigin + "/api/social/me"))),
        200,
        "ordinary private reads retain capacity",
      );
      work.resolve();
      await pause(0);
      assert.equal(
        await consumed(await expensive()),
        200,
        "completed actual work releases its resource permit",
      );
    } finally {
      work.resolve();
      await backend.drain();
    }
  });
}

test("a picture that finds no place waits for one, sixteen at a time, and a visitor who leaves makes room", async () => {
  let work = deferred();
  let owners = 0;
  const { backend, relay } = fixture({
    privateApi: {
      siteOrigin,
      async handle(request) {
        if (new URL(request.url).pathname.endsWith("/share-image")) {
          owners++;
          trackRequestWork(work.promise);
        }
        return new Response("accepted");
      },
    },
  });
  const picture = async (signal?: AbortSignal) =>
    consumed(await relay(new Request(siteOrigin + "/presale/synthetic/share-image", { signal })));
  try {
    assert.deepEqual([await picture(), await picture()], [200, 200]);
    const visitor = new AbortController();
    const gone = picture(visitor.signal).catch(() => "gone");
    const waiting = Array.from({ length: 15 }, () => picture());
    await pause(50);
    const asked = performance.now();
    assert.equal(await picture(), 503, "one more than may wait is refused");
    assert.ok(performance.now() - asked < 1_000, "at once");
    for (const [path, method] of [
      ["/api/social/me", "GET"],
      ["/api/social/trades/quote", "POST"],
      ["/api/social/trades", "POST"],
    ]) {
      const response = await relay(new Request(siteOrigin + path, { method }));
      assert.equal(await consumed(response), 200, `${path} is served while pictures wait`);
    }
    assert.equal(owners, 2, "a waiting picture is not drawn");
    visitor.abort();
    await gone;
    waiting.push(picture());
    work.resolve();
    assert.deepEqual(new Set(await Promise.all(waiting)), new Set([200]));
    assert.equal(owners, 18, "nothing is drawn for the visitor who left");
    work = deferred();
    assert.deepEqual([await picture(), await picture()], [200, 200], "both places are free again");
  } finally {
    work.resolve();
    await backend.drain();
  }
});

test("a quarter of a small copy's places may hold waiting pictures", async () => {
  const work = deferred();
  const { backend, relay } = fixture({
    maxInflight: 16,
    privateApi: {
      siteOrigin,
      async handle() {
        trackRequestWork(work.promise);
        return new Response("picture");
      },
    },
  });
  const picture = async () =>
    consumed(await relay(new Request(siteOrigin + "/presale/synthetic/share-image")));
  try {
    assert.deepEqual([await picture(), await picture()], [200, 200]);
    const answers: number[] = [];
    const waiting = Array.from({ length: 5 }, async () => answers.push(await picture()));
    await pause(50);
    assert.deepEqual(answers, [503], "the fifth is refused at once");
    work.resolve();
    await Promise.all(waiting);
    assert.deepEqual(answers, [503, 200, 200, 200, 200]);
  } finally {
    work.resolve();
    await backend.drain();
  }
});

test("private replay uses its own Redis connection while retaining the exact nonce identity", async () => {
  const keys: string[] = [];
  let nonce: string | undefined;
  const { backend, relay } = fixture({
    redis: {
      async execute() {
        assert.fail("Private replay cannot use the quota connection");
      },
    },
    privateReplayRedis: {
      async execute(args) {
        keys.push(args[1]!);
        return "OK";
      },
    },
    privateApi: {
      siteOrigin,
      async handle(_request, { proof }) {
        nonce = proof.nonce;
        return new Response("ok");
      },
    },
  });
  assert.equal(await consumed(await relay(new Request(siteOrigin + "/api/social/me"))), 200);
  assert.equal(keys.length, 1);
  assert.equal(
    keys[0],
    `${quotaNamespace(environment.BLAST_REDIS_NAMESPACE, deploymentIdentity(environment))}:{partner-quota}:private-replay:${nonce}`,
  );
  await backend.drain();
});

function slowBody(bytes: Uint8Array) {
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(bytes.slice(0, 1));
      await pause(1_100);
      controller.enqueue(bytes.slice(1));
      controller.close();
    },
  });
}

test("large bounded uploads survive a one-second body transfer at both private boundaries", async () => {
  const payload = new Uint8Array(100_000).fill(17);
  const backend = fixture({
    privateApi: {
      siteOrigin,
      async handle(request) {
        assert.deepEqual(new Uint8Array(await request.arrayBuffer()), payload);
        return new Response("uploaded");
      },
    },
  }).backend;
  const relay = privateBackendRelay(parseRelayConfig(environment), {
    clientAddress: () => "192.0.2.1",
    async fetch(input, init) {
      const forwarded = new Request(input, {
        ...init,
        body: slowBody(payload),
        duplex: "half",
      } as RequestInit);
      return backend.fetch(forwarded, "127.0.0.1");
    },
  });
  try {
    const response = await relay(
      new Request(siteOrigin + "/api/social/me/drafts/synthetic/cover", {
        method: "POST",
        body: slowBody(payload),
        duplex: "half",
      } as RequestInit),
    );
    assert.equal(await consumed(response), 200);
  } finally {
    await backend.drain();
  }
});

test("mixed expensive classes cannot exhaust ordinary admission or readiness", async () => {
  const work = deferred();
  let owners = 0;
  const { backend, relay } = fixture({
    privateApi: {
      siteOrigin,
      async handle(request) {
        if (new URL(request.url).pathname !== "/api/social/me") {
          owners++;
          trackRequestWork(work.promise);
        }
        return new Response("ok");
      },
    },
  });
  try {
    for (const [count, path, method] of [
      [2, "/presale/synthetic/share-image", "GET"],
      [2, "/api/social/trades/quote", "POST"],
      [2, "/api/social/trades", "POST"],
      [2, "/api/social/me/profile/picture", "PUT"],
    ] as const) {
      for (let i = 0; i < count; i++) {
        assert.equal(await consumed(await relay(new Request(siteOrigin + path, { method }))), 200);
      }
    }
    assert.equal(owners, 8);
    assert.equal(
      await consumed(
        await relay(
          new Request(siteOrigin + "/api/presale/allowlists", {
            method: "POST",
          }),
        ),
      ),
      503,
      "the shared expensive cap bounds mixed resource classes",
    );
    assert.equal(owners, 8, "mixed overload never enters another expensive owner");
    assert.equal(await consumed(await relay(new Request(siteOrigin + "/api/social/me"))), 200);
    assert.equal(
      await consumed(
        await backend.fetch(new Request("https://backend.test/v1/health"), "127.0.0.1"),
      ),
      200,
    );
  } finally {
    work.resolve();
    await backend.drain();
  }
});

test("resource classes are explicit and independent of wall-clock budgets", () => {
  for (const route of PRIVATE_ROUTES) {
    if ((route.workBudgetMs ?? 30_000) > 30_000) {
      assert.ok(route.resourceClass, `${route.id} requires a reviewed resource class`);
    }
  }
  assert.equal(privateRoute("GET", "/api/social/me/profile", "browser")?.resourceClass, "ordinary");
  assert.equal(privateRoute("GET", "/api/social/me/profile", "browser")?.workBudgetMs, 60_000);
  assert.equal(
    privateRoute("GET", "/api/social/me/wallet", "browser")?.resourceClass,
    "provider-heavy",
  );
  assert.equal(
    privateRoute("POST", "/api/social/trades/quote", "browser")?.resourceClass,
    "provider-heavy",
  );
  assert.equal(
    privateRoute("GET", "/api/presale/receipts/sale/wallet/image", "browser")?.resourceClass,
    "bulk",
  );
});

test("provider and bulk work share four permits while audited ordinary long reads remain admitted", async () => {
  const { backend, relay } = fixture({
    privateApi: {
      siteOrigin,
      async handle(request) {
        if (new URL(request.url).pathname === "/api/social/me/profile") {
          return new Response("ordinary");
        }
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array([1]));
            },
          }),
        );
      },
    },
  });
  const held: Response[] = [];
  const request = (path: string, method: string) =>
    relay(new Request(siteOrigin + path, { method }));
  try {
    // Trading has its own reserved lanes; slow provider reads share with bulk work.
    for (let i = 0; i < 2; i++) {
      held.push(await request("/api/social/me/wallet", "GET"));
      held.push(await request("/api/social/me/drafts/draft", "PUT"));
    }
    assert.deepEqual(
      held.map((response) => response.status),
      [200, 200, 200, 200],
    );
    assert.equal(
      await consumed(await request("/api/social/me/wallet", "GET")),
      503,
      "provider work cannot borrow additional bulk permits",
    );
    assert.equal(
      await consumed(await request("/api/social/me/drafts/draft", "PUT")),
      503,
      "bulk work shares the same existing four-work limit",
    );
    assert.equal(
      await consumed(await request("/api/social/me/profile", "GET")),
      200,
      "a reviewed DB-only read is not classified by its sixty-second budget",
    );
  } finally {
    for (const response of held) {
      await response.body!.cancel();
    }
    await backend.drain();
  }
});

test(
  "a capped long private read aborts its owner and releases drain at the effective deadline",
  { timeout: 2000 },
  async () => {
    const owner = deferred();
    const entered = deferred();
    let signal: AbortSignal | undefined;
    const { backend, relay } = fixture({
      maxPrivateWorkMs: 25,
      privateApi: {
        siteOrigin,
        async handle(request) {
          signal = request.signal;
          request.signal.addEventListener("abort", owner.resolve, {
            once: true,
          });
          entered.resolve();
          await owner.promise;
          return new Response("completed");
        },
      },
    });
    assert.equal(
      privateRoute("GET", "/api/social/me/creator-earnings", "browser")?.workBudgetMs,
      300_000,
    );
    const pending = relay(new Request(siteOrigin + "/api/social/me/creator-earnings"));
    try {
      await entered.promise;
      const drained = backend.drain();
      const result = await Promise.race([
        pending.then(consumed),
        pause(250).then(() => "deadline missed"),
      ]);
      assert.equal(result, 503);
      assert.equal(signal?.aborted, true);
      await drained;
    } finally {
      owner.resolve();
      await (await pending).body?.cancel().catch(() => {});
      await backend.drain();
    }
  },
);

test("reads that may take seconds hold at most a quarter of the places", () => {
  const options = { maxInflight: 8 } as BackendHttpOptions;
  const admission = createTransportAdmission(options);
  const reserve = (path: string) => {
    const target = requestTarget(new Request(`https://backend.test${path}`), options);
    assert.ok(!(target instanceof Response));
    return admission.reserveOrdinary(target, 0);
  };
  const list = "/internal/public-read/api/v1/market/pads/coins?sort=volume";
  const links = `/internal/public-read/api/v1/market/coins/0x${"a".repeat(64)}::meme::MEME/links`;
  const first = reserve(list);
  reserve(links);
  const busy = (error: unknown) => error instanceof Response && error.status === 503;
  assert.throws(() => reserve(list), busy);
  for (let i = 0; i < 6; i++) {
    reserve("/api/v1/prices");
  }
  assert.throws(() => reserve("/api/v1/prices"), busy, "the places of all reads stay limited");
  first();
  reserve(list);
});
