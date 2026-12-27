import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { routePattern, type RoutePath } from "@blast/core/modules/backend-api/route-path.ts";
import { appHomeReadPaths } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_WINDOW, HOME_TRADERS_DEFAULT_QUERY, socialHomePath, socialHomeTradersPath } from "@blast/core/modules/social/contracts/home.ts";

import { apiPathReader, HOLE, sourceFiles } from "./api-paths.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const WEB = join(ROOT, "apps/web/src");
const reader = apiPathReader(ROOT);

// The site on `dev` asks the API of `main`, so CI also runs this with API_ROUTES_ROOT naming a checkout of `main`:
// a route the site needs has to be on `main` first.
const tables = join(process.env.API_ROUTES_ROOT ?? ROOT, "packages");
const { PRIVATE_ROUTES, privateRoute }: typeof import("@blast/core/modules/backend-api/private-routes.ts") =
  await import(join(tables, "core/src/modules/backend-api/private-routes.ts"));
const { FIRST_PARTY_WEB_PATHS }: typeof import("@blast/server/modules/partner-api/v1/paths.ts") =
  await import(join(tables, "server/src/modules/partner-api/v1/paths.ts"));

/** Handlers written by hand under `src/app/api`, as route paths: `[id]` is `:id`. */
const handWritten = sourceFiles(join(WEB, "app/api"))
  .filter((file) => file.endsWith("/route.ts") && !file.includes("[...path]"))
  .map((file) => `/${relative(join(WEB, "app"), file).replace(/\/route\.ts$/, "").replace(/\[(\w+)\]/g, ":$1")}` as RoutePath);
const served = [...new Set([...PRIVATE_ROUTES.map(({ path }) => path), ...FIRST_PARTY_WEB_PATHS, ...handWritten])];
const patterns = served.map((path) => routePattern(path));

/** The pathnames a text can stand for: an unknown value is one segment, or a query after the last one. */
function pathnames(text: string): string[] {
  const path = text.replace(/[?#&].*$/s, "");
  return [path, path.replace(new RegExp(`${HOLE}+$`), "")].map((form) => form.replace(new RegExp(`${HOLE}+`, "g"), "x"));
}
const isServed = (text: string) => pathnames(text).some((path) => patterns.some((pattern) => pattern.test(path)))
  // The start of a path, compared with or added to: `/api/social/`.
  || (text.endsWith("/") && served.some((path) => path.startsWith(text)));
/** Starts of paths written without their last slash. No request goes to one as it stands. */
const STARTS = new Set(["/api/:path*", "/api/v1", "/api/social", "/api/launchpad", "/api/launchpad/market", "/api/social/callsigns", "/api/social/sales"]);

test("every API path the site names is one the server answers", () => {
  const files = [...sourceFiles(WEB), ...sourceFiles(join(ROOT, "packages/core/src/modules/social/contracts"))];
  const found = files.flatMap((file) => reader.paths(file));
  assert.ok(found.length > 150, `only ${found.length} paths found: the reader no longer sees them`);
  const missing = found.filter(({ path }) => !STARTS.has(path) && !isServed(path)).map(({ path, at }) => `${at} ${path.replaceAll(HOLE, "*")}`);
  assert.deepEqual(missing, [], "add the route to its table in packages/core/src/modules/backend-api, or correct the path");
});

/** Reads whose path is built where the reader cannot follow it, with the paths they ask for. */
const BUILT_ELSEWHERE: Record<string, readonly string[]> = {
  "apps/web/src/lib/backend-api/launches-read.ts": (({ preferred, fallbacks, legacy }) => [preferred, ...fallbacks, legacy])(appHomeReadPaths(HOME_DEFAULT_WINDOW)),
  "apps/web/src/lib/backend-api/sitemap-lists.ts": [socialHomePath({ limit: 1 }), socialHomeTradersPath(HOME_DEFAULT_WINDOW, HOME_TRADERS_DEFAULT_QUERY)],
};

test("every API read of a page's render is open to the server", () => {
  const reads = sourceFiles(WEB).flatMap((file) => reader.serverReads(file));
  const unread = reads.filter(({ path, at }) => !path.startsWith("/api/") && !(at.split(":")[0]! in BUILT_ELSEWHERE));
  assert.deepEqual(unread.map(({ at }) => at), [], "write the path in place or through a function that returns it, or name its paths in BUILT_ELSEWHERE");
  for (const file of Object.keys(BUILT_ELSEWHERE)) assert.ok(existsSync(join(ROOT, file)), `${file} is gone: take it off the list`);
  const asked = [...reads.filter(({ path }) => path.startsWith("/api/")), ...Object.entries(BUILT_ELSEWHERE).flatMap(([at, paths]) => paths.map((path) => ({ path, at })))];
  assert.ok(asked.length > 15, `only ${asked.length} server reads found: the reader no longer sees them`);
  const refused = asked.filter(({ path }) => !pathnames(path).some((pathname) => privateRoute("GET", pathname, "ssr-read")))
    .map(({ path, at }) => `${at} ${path.replaceAll(HOLE, "*")}`);
  assert.deepEqual(refused, [], "a page may read a route while it renders only when its contract sets ssrRead");
});
