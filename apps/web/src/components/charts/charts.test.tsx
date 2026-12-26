import assert from "node:assert/strict";
import test from "node:test";

import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";

import { RaiseChart } from "#web/components/presale-pages/RaiseChart.tsx";
import { fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { raiseGeometry } from "#web/components/presale-pages/raise-geometry.ts";
import { LibraryProviders } from "#web/components/ui-libraries/LibraryProviders.tsx";

const NONCE = "chartsTestNonce0123456789abcdef";
const html = (node: ReactNode) => renderToString(<LibraryProviders nonce={NONCE}>{node}</LibraryProviders>);
const styleAttributes = (markup: string) => [...markup.matchAll(/\sstyle="([^"]*)"/g)].map((match) => match[1]!);

test("the raise chart: a line from zero at the open to the total at the close, under a tenth of air", () => {
  const detail = fixtureDetail("kstl");
  const geometry = raiseGeometry(detail);
  assert.equal(geometry.maxV, Math.max(geometry.target * 1.12, geometry.total * 1.06));
  assert.deepEqual(geometry.line[0], { t: geometry.t0, v: 0 });
  assert.deepEqual(geometry.line.at(-1), { t: detail.presale.end_ms, v: geometry.total });
  assert.equal(geometry.line.length, detail.raise.points.length + 2);
});

test("the server writes the raise chart's empty box and no inline style", () => {
  const raise = html(<RaiseChart detail={fixtureDetail("kstl")} />);
  assert.match(raise, /^<div class="[^"]+"><\/div>$/);
  assert.deepEqual(styleAttributes(raise), []);
});
