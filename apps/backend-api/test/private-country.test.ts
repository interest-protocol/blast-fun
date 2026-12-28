import assert from "node:assert/strict";
import test from "node:test";
import { privateRoute } from "@blast/core/modules/backend-api/private-routes.ts";
import { APP_PERPS_QUOTES_PATH } from "@blast/core/modules/social/contracts/app-perps.ts";
import { APP_SESSION_PATH } from "@blast/core/modules/social/contracts/app-wallet.ts";
import type { RelayConfig } from "@blast/server/private/relay-config.ts";
import { privateBackendRelay } from "@blast/server/private/relay.ts";
import { privateRequest } from "../src/transport/private.ts";

const siteOrigin = "https://frontend.test";
const secret = "synthetic-private-country-secret-0123456789";
const namespace = "a".repeat(64);

/** The country that a call's handler sees, after the website's relay and the backend's check. */
async function seen(path: string, country: string | null): Promise<string | null | undefined> {
  let found: string | null | undefined;
  const config: RelayConfig = {
    apiOrigin: "https://backend.test",
    gatewaySecret: secret,
    hints: null,
    quotaNamespace: namespace,
    siteOrigin,
    ingress: { vercel: true, localRun: false },
  };
  const relay = privateBackendRelay(config, {
    fetch: (input, init) =>
      privateRequest(
        new Request(input, init),
        privateRoute("POST", path, "browser")!,
        {
          namespace,
          gatewaySecret: secret,
          redis: { execute: async () => "OK" },
          privateApi: {
            siteOrigin,
            handle: async (_request, { client }) => {
              found = client.country;
              return new Response(null, { status: 204 });
            },
          },
        },
        new AbortController().signal,
      ),
  });
  const response = await relay(
    new Request(siteOrigin + path, {
      method: "POST",
      headers: {
        "x-vercel-forwarded-for": "192.0.2.1",
        "x-blast-private-country": "XX",
        ...(country === null ? {} : { "x-vercel-ip-country": country }),
      },
    }),
  );
  assert.equal(response.status, 204);
  return found;
}

test("a perps price knows the visitor's country, and other calls never carry it", async () => {
  assert.equal(await seen(APP_PERPS_QUOTES_PATH, "PT"), "PT");
  assert.equal(
    await seen(APP_PERPS_QUOTES_PATH, null),
    null,
    "a header that the visitor wrote doesn't count",
  );
  assert.equal(await seen(APP_SESSION_PATH, "PT"), null);
});
