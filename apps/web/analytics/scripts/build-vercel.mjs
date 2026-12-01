import { mkdir, writeFile } from "node:fs/promises";

if (process.env.VERCEL === "1" && process.env.NODEJS_HELPERS !== "0")
  throw new Error("NODEJS_HELPERS=0 is required for raw login bodies");

// Keep private HTML in the function bundle. Only robots.txt goes to the CDN.
const output = new URL("../static/", import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(new URL("robots.txt", output), "User-agent: *\nDisallow: /\n");
