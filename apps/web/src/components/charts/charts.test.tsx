import assert from "node:assert/strict";
import test from "node:test";

import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";

import { RaiseChart } from "#web/components/presale-pages/RaiseChart.tsx";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { RAISE_CHART_HEIGHT, raiseData, raiseGeometry, raiseScale } from "#web/components/presale-pages/raise-geometry.ts";
import { LibraryProviders } from "#web/components/ui-libraries/LibraryProviders.tsx";

import { gatePixel } from "./spark-model";

/**
 * Legacy reference geometry and current CSP-clean SSR slots.
 * TradingView rendering and proportional time adapters have separate unit/browser coverage.
 */

const NONCE = "chartsTestNonce0123456789abcdef";
const html = (node: ReactNode) => renderToString(<LibraryProviders nonce={NONCE}>{node}</LibraryProviders>);
const styleAttributes = (markup: string) => [...markup.matchAll(/\sstyle="([^"]*)"/g)].map((match) => match[1]!);

test("OA-28 M4: every vertex of the raise chart lands on the tenth of a pixel the gate's path writes", () => {
  // `M0 Y(0)` exact, every other vertex rounded.
  const geometry = raiseGeometry(fixtureDetail("mrdn"), FIXTURE_NOW);
  const scale = raiseScale(geometry, 640);
  raiseData(geometry, 640).forEach((point, i) => {
    const original = geometry.line[i]!;
    const [x, y] = [scale.x(point.t), scale.y(point.v)];
    const [gx, gy] = i === 0 ? [scale.x(original.t), scale.y(original.v)] : [gatePixel(scale.x(original.t)), gatePixel(scale.y(original.v))];
    assert.ok(Math.abs(x - gx) < 1e-6 && Math.abs(y - gy) < 1e-9, `raise vertex ${i}: ${x},${y} vs ${gx},${gy}`);
  });
});

test("OA-28 M4 raise chart: the gate's X and Y, the line from zero at the open to the total at the edge", () => {
  const mrdn = fixtureDetail("mrdn");
  const geometry = raiseGeometry(mrdn, FIXTURE_NOW);
  const scale = raiseScale(geometry, 682);
  assert.equal(scale.y(0), RAISE_CHART_HEIGHT - 26);
  assert.equal(scale.y(geometry.maxV), 24);
  assert.equal(scale.x(geometry.t0), 0);
  assert.equal(scale.x(geometry.t1), 682);
  assert.equal(geometry.maxV, Math.max(geometry.target * 1.12, geometry.total * 1.06, 1));
  assert.deepEqual(geometry.line[0], { t: geometry.t0, v: 0 });
  assert.deepEqual(geometry.line.at(-1), { t: geometry.t1, v: geometry.total });
  assert.equal(geometry.line.length, mrdn.raise.points.length + 2);
  assert.ok(geometry.open && geometry.now, "an open sale draws its now dot on its last point");
  assert.equal(raiseGeometry(fixtureDetail("cblt"), FIXTURE_NOW).now, null, "a funded sale has none");
});

test("OA-28 M4: the raise chart's server HTML is its empty place, with no inline style (ui-libraries.md §3.6)", () => {
  const raise = html(<RaiseChart detail={fixtureDetail("mrdn")} marks={[]} nowMs={FIXTURE_NOW} overlays={{ mine: true, following: true, big: true, thesis: false }} />);
  assert.match(raise, /^<div class="[^"]*chartBox[^"]*" id="chartBox"><\/div>$/);
  assert.deepEqual(styleAttributes(raise), []);
});

test("resized funding charts keep their baseline, target and observed endpoint inside the plot", () => {
  const geometry = raiseGeometry(fixtureDetail("mrdn"), FIXTURE_NOW);
  for (const height of [120, 280, 600, 900]) {
    const scale = raiseScale(geometry, 640, height);
    assert.equal(scale.y(0), height - 26);
    assert.ok(Math.abs(scale.y(geometry.maxV) - 24) < 1e-9);
    assert.equal(scale.x(geometry.t1), 640);
    for (const point of raiseData(geometry, 640, height)) {
      assert.ok(Number.isFinite(point.t) && Number.isFinite(point.v));
      assert.ok(scale.y(point.v) >= 24 && scale.y(point.v) <= height - 26);
    }
    const endpoint = raiseData(geometry, 640, height).at(-1)!;
    assert.ok(Math.abs(scale.y(endpoint.v) - scale.y(geometry.total)) <= 0.05);
  }
});
