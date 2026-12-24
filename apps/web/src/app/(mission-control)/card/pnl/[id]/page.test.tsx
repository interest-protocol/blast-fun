import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire, registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SharedPnlReplay } from "@blast/core/modules/social/contracts/pnl-card-sharing.ts";
import { FilesystemCardImageStore } from "@blast/server/modules/mission-control/card-images/store.ts";
import { installRuntimeConfig } from "../../../../../../../../packages/server/test/fixtures/config/runtime-config.ts";

// Presentation fixture reads the real canonical snapshot store; native HTTP parity
// is exercised separately by the backend family integration test.
const canonicalReader = import.meta.resolve(
  "@blast/server/modules/social/pnl-card-sharing.ts",
);
// Node exposes next/image's CJS wrapper; Next's bundler unwraps its default.
const imageUrl = pathToFileURL(
  createRequire(import.meta.url).resolve("next/image"),
).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "#web/lib/backend-api/cards.ts")
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(`import { readPnlCardShare } from ${JSON.stringify(canonicalReader)}; export async function readPnlPageFromBackend(id) { return { id, exists: (await readPnlCardShare(id)) !== null, replay: globalThis.sharedCard ?? null }; }`)}`,
      };
    if (specifier === "next/image")
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(`import Image from ${JSON.stringify(imageUrl)}; export default Image.default;`)}`,
      };
    return nextResolve(specifier, context);
  },
});
const { default: SharedPnlCard, generateMetadata } = await import("./page");

test("PnL landing pages keep the referral on entry and social links while serving the same snapshot", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "blast-pnl-page-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  installRuntimeConfig({ CARD_IMAGE_DIRECTORY: directory, BLOB_READ_WRITE_TOKEN: undefined });
  const id = "a".repeat(64);
  const path = `/card/pnl/${id}`;
  await new FilesystemCardImageStore(directory).write(
    `pnl-cards/${id}.png`,
    Buffer.from("snapshot"),
  );
  for (const ref of [
    "nova",
    "NOVA",
    undefined,
    "../invalid",
    ["nova", "other"],
  ]) {
    const props = {
      params: Promise.resolve({ id }),
      searchParams: Promise.resolve({ ref }),
    };
    const html = renderToStaticMarkup(await SharedPnlCard(props));
    const valid = typeof ref === "string" && ref.toLowerCase() === "nova";
    assert.ok(
      html.includes(`href="${valid ? "/?ref=nova" : "/"}">Trade on Blast</a>`),
    );
    assert.ok(html.includes(`src="${path}/image"`));
    const metadata = await generateMetadata(props);
    assert.ok(
      String(metadata.openGraph?.url).endsWith(
        `${path}${valid ? "?ref=nova" : ""}`,
      ),
    );
    assert.doesNotMatch(JSON.stringify(metadata.twitter), /\/image\?ref=/);
  }
  await assert.rejects(
    SharedPnlCard({
      params: Promise.resolve({ id: "b".repeat(64) }),
      searchParams: Promise.resolve({ ref: "nova" }),
    }),
    /NEXT_HTTP_ERROR_FALLBACK;404/,
  );

  const point = (at_ms: number, value_usd: number) => ({ at_ms, value_usd, pnl_usd: value_usd - 100 });
  const read = { replay: "coin", range: null, coin_type: "0x1::joey::JOEY", start_ms: 0, end_ms: 9, points: [point(0, 100), point(9, 145)],
    trades: [{ at_ms: 0, side: "buy", coin_type: "0x1::joey::JOEY", symbol: "JOEY", icon_url: null, usd: 100 }] } as const;
  const card: SharedPnlReplay = {
    callsign: "nova", avatar_url: null, figures: { total_usd: "45.00", realized_usd: "0.00", unrealized_usd: "45.00" },
    cost_usd: "100.00", return_points: 4500, closed: false, wallet: false, trade: "all",
    coins: [{ coin_type: "0x1::joey::JOEY", symbol: "JOEY", icon_url: null }], read: { ...read, points: [...read.points], trades: [...read.trades] },
  };
  const page = async (replay: SharedPnlReplay) => {
    Object.assign(globalThis, { sharedCard: replay });
    return renderToStaticMarkup(await SharedPnlCard({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
  };
  t.after(() => { Reflect.deleteProperty(globalThis, "sharedCard"); });
  const playing = await page(card);
  assert.match(playing, /aria-label="Pause"/);
  assert.match(playing, /JOEY/);
  assert.ok(!playing.includes(`${path}/image`), "one card, not the picture beside it");
  const nameless = await page({ ...card, coins: [] });
  assert.ok(nameless.includes(`src="${path}/image"`), "without a name for its coin the picture stays");
});
