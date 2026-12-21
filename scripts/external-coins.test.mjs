import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("external coin registration, archive and release guards", () => {
  const suite = fileURLToPath(new URL("./external-coins/test_registration.py", import.meta.url));
  execFileSync("python3", ["-B", suite], { stdio: "inherit" });
});
