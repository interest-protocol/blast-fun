import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { isValidElement } from "react";

// The Next catalog enumerates and calls the render functions
// on the server. Stop at the client module just as the frame's bundler does.
test("leaderboard catalog entries pass only data across the client boundary", async (t) => {
  const boundaries = ["./Leaderboard.example.client.tsx", "./trades.example.client.tsx"].map(path => new URL(path, import.meta.url));
  const hooks = registerHooks({
    load(url, context, next) {
      const boundary = boundaries.find(candidate => candidate.href === url);
      if (!boundary) return next(url, context);
      assert.match(readFileSync(boundary, "utf8"), /^["']use client["']/);
      return {
        shortCircuit: true,
        format: "module",
        source: `export const ExampleBoard = "board", ExampleCard = "card",
          ExampleHistory = "history", ExampleCelebration = "celebration";`,
      };
    },
  });
  t.after(() => hooks.deregister());
  const frames = [
    [await import("./Leaderboard.example.tsx"), "board"],
    [await import("./TradeCard.example.tsx"), "card"],
    [await import("./effects.example.tsx"), "celebration"],
    [await import("./trades.example.tsx"), "history"],
  ] as const;
  for (const [module, component] of frames) {
    for (const example of module.default) {
      const element = example.render();
      assert.ok(isValidElement(element), example.id);
      assert.equal(element.type, component, example.id);
      assert.doesNotThrow(() => structuredClone(element.props), example.id);
    }
  }
});
