import assert from "node:assert/strict";
import test from "node:test";
import { LAUNCH_PUBLISH_BODY_LIMIT_BYTES, LAUNCH_PUBLISH_QUOTE_FIELDS, launchPublishQuoteIdSchema } from "../../social/contracts/launch.ts";
import { SOCIAL_LAUNCH_PRIVATE_ROUTES, SOCIAL_LAUNCH_PUBLISH_PATH } from "./social-launch-contracts.ts";

test("the publish transport admits the route's own body limit, with room for two sealed quote ids", () => {
  const publish = SOCIAL_LAUNCH_PRIVATE_ROUTES.filter((route) => route.method === "POST" && route.path === SOCIAL_LAUNCH_PUBLISH_PATH);
  assert.equal(publish.length, 1);
  assert.equal(publish[0]!.maxBodyBytes, LAUNCH_PUBLISH_BODY_LIMIT_BYTES);
  // The longest quote id the schema admits, in both fields, beside the step's other fields.
  const longest = `q1.${"a".repeat(2_997)}`;
  assert.ok(launchPublishQuoteIdSchema.safeParse(longest).success);
  assert.equal(launchPublishQuoteIdSchema.safeParse(`${longest}a`).success, false);
  const body = JSON.stringify({
    version: 2_147_483_647, step: "create_launch", creator: `0x${"f".repeat(64)}`, fee: "sponsored",
    coin: {
      coin_type: `0x${"a".repeat(64)}::${"m".repeat(128)}::${"M".repeat(128)}`,
      ticket: { object_id: `0x${"b".repeat(64)}`, version: "18446744073709551615", digest: "1".repeat(44) },
      sealed_treasury_cap: { object_id: `0x${"c".repeat(64)}`, version: "18446744073709551615", digest: "1".repeat(44) },
      currency: { object_id: `0x${"d".repeat(64)}`, initial_shared_version: "18446744073709551615" },
    },
    ...Object.fromEntries(LAUNCH_PUBLISH_QUOTE_FIELDS.map((field) => [field, longest])),
  });
  assert.ok(Buffer.byteLength(body) <= LAUNCH_PUBLISH_BODY_LIMIT_BYTES, `${Buffer.byteLength(body)} bytes`);
});
