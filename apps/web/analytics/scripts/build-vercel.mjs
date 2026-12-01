import { mkdir, writeFile } from "node:fs/promises";

// The function serves the public dashboard and its assets through exact routes.
const output = new URL("../static/", import.meta.url);
await mkdir(output, { recursive: true });
await writeFile(
  new URL("robots.txt", output),
  "User-agent: *\nDisallow: /api/\n",
);
