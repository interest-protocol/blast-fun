#!/usr/bin/env node
/**
 * Starts the loopback e2e stack in the background: the stub (bun), and with `--next` a `next dev` wired to it.
 * Secrets are throwaway local values: generated once into a 0600 file outside the repo and never printed. Pass
 * existing files to join a stack already running (the stub's secret must be the hints secret next dev has).
 *
 *   node e2e/stub/start.mjs [--port 4518] [--mode walk|freeze] [--next] [--next-port 3918] [--replace <pid>]
 *
 * Env: E2E_STATE_DIR (default $TMPDIR/blast-e2e: secrets, logs, pids), E2E_STUB_SECRET_FILE and
 * E2E_GATEWAY_SECRET_FILE (default <state>/hints-secret and <state>/gateway-secret).
 * Prints only pids, ports and log paths.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    port: { type: "string", default: "4518" },
    mode: { type: "string", default: "walk" },
    next: { type: "boolean", default: false },
    "next-port": { type: "string", default: "3918" },
    replace: { type: "string" },
  },
});

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "..", "..");
const repo = join(web, "..", "..");
const state = process.env.E2E_STATE_DIR ?? join(tmpdir(), "blast-e2e");
mkdirSync(state, { recursive: true, mode: 0o700 });

/** A secret file's value: read it, or create it with a fresh random value (0600). */
function secret(path) {
  if (!existsSync(path)) {
    writeFileSync(path, randomBytes(32).toString("base64url"), { mode: 0o600 });
  }
  chmodSync(path, 0o600);
  return readFileSync(path, "utf8").trim();
}
const hints = secret(process.env.E2E_STUB_SECRET_FILE ?? join(state, "hints-secret"));
const siteOrigin = `http://127.0.0.1:${args["next-port"]}`;
const stubOrigin = `http://127.0.0.1:${args.port}`;
const base = { PATH: process.env.PATH, HOME: process.env.HOME };

function launch(name, command, argv, env, cwd) {
  const log = join(state, `${name}.log`);
  const out = openSync(log, "a");
  const child = spawn(command, argv, { env: { ...base, ...env }, cwd, stdio: ["ignore", out, out], detached: true });
  child.unref();
  writeFileSync(join(state, `${name}.pid`), String(child.pid));
  console.log(`${name}: pid ${child.pid}, log ${log}`);
}

if (args.replace) {
  try {
    process.kill(Number(args.replace), "SIGTERM");
  } catch {
    // Already gone.
  }
  // Wait for the port to free.
  for (let i = 0; i < 50; i++) {
    const busy = await fetch(`${stubOrigin}/__e2e/state`).then(() => true, () => false);
    if (!busy) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

launch(`stub-${args.port}`, "bun", [join(here, "server.ts")], {
  STUB_PORT: args.port, STUB_SECRET: hints, STUB_SITE_ORIGIN: siteOrigin, STUB_MODE: args.mode,
}, repo);

if (args.next) {
  const gateway = secret(process.env.E2E_GATEWAY_SECRET_FILE ?? join(state, "gateway-secret"));
  launch(`next-${args["next-port"]}`, "npx", ["--no-install", "next", "dev", "-H", "127.0.0.1", "-p", args["next-port"]], {
    BLAST_BACKEND_API_ORIGIN: stubOrigin,
    BLAST_BACKEND_HINTS_ORIGIN: stubOrigin,
    BLAST_BACKEND_GATEWAY_SECRET: gateway,
    BLAST_BACKEND_HINTS_GATEWAY_SECRET: hints,
    NEXT_PUBLIC_SITE_URL: siteOrigin,
    NEXT_TELEMETRY_DISABLED: "1",
    BLAST_SOCIAL_ENABLED: "true",
    BLAST_TRADING_ENABLED: "true",
    BLAST_LIVE_SCREEN_ENABLED: "true",
    BLAST_REDIS_NAMESPACE: "e2e",
  }, web);
}

for (let i = 0; i < 100; i++) {
  const up = await fetch(`${stubOrigin}/__e2e/state`).then((r) => r.ok, () => false);
  if (up) {
    console.log(`stub up on ${stubOrigin}`);
    process.exit(0);
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
}
console.error(`stub did not answer on ${stubOrigin}; see the log`);
process.exit(1);
