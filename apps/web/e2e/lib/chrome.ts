import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** CHROME_PATH, else the newest Chrome agent-browser installed, else playwright's own. */
export function chromePath(): string | undefined {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const root = join(homedir(), ".agent-browser", "browsers");
  if (!existsSync(root)) return undefined;
  const found = readdirSync(root).filter((name) => name.startsWith("chrome-")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).reverse();
  for (const name of found) {
    const path = join(root, name, "chrome");
    if (existsSync(path)) return path;
  }
  return undefined;
}
