import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Page } from "playwright-core";

import { installTestDom } from "./fixtures/social/test-dom.ts";
import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

installTestDom();
// Next's bundler unwraps the picture component; here a plain one stands in.
const picture = `import { createElement } from ${JSON.stringify(import.meta.resolve("react"))}; export default ({ unoptimized, ...props }) => createElement("img", props);`;
registerHooks({ resolve: (specifier, context, next) => specifier === "next/image"
  ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(picture)}` } : next(specifier, context) });

const { default: Link } = await import("next/link");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
/** One load for the file: a module gives its sheet up once. */
const { styles, parts: [{ AppShell }, { HelmetMark }, { BackLink }, { DesktopHeader, DesktopMoney }, { DesktopWalletExample }, { DesktopBalance, DesktopServedBalance }] } = await withStyles(() => Promise.all([
  import("../src/components/blast-ui/AppShell.tsx"),
  import("../src/components/blast-ui/Icons.tsx"),
  import("../src/components/blast-ui/PageBack.tsx"),
  import("../src/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx"),
  import("../src/components/blast-ui/blocks/home/desktop/DesktopHeader.example.client.tsx"),
  import("../src/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx"),
]));
const { blastModeSwitch } = await import("../src/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts");

const none = () => {};
const router = { push: none, replace: none, refresh: none, back: none, forward: none, prefetch: none, bfcacheId: "" };
const tokens = { SUI: "140", USDC: "1,930" };
const wallet = <DesktopWalletExample wallets="paired" />;
const small = { value: "$562", today: { text: "+<1%", dir: "up" } } as const;
const large = { value: "$999,999", today: { text: "+1,234%", dir: "up" }, hasUnpricedAssets: true } as const;
const owned = { today: null, coins: [], page: null, onPage: none, onSell: none, onBuy: none };

/** What can stand in the balance's place, the wait for it first. */
const LOADING = "a loading wallet", LARGE = "a large balance";
const MONEY: Readonly<Record<string, ReactNode>> = {
  [LOADING]: undefined,
  "a small balance": <DesktopMoney balance={<DesktopBalance header={small} onWallet={none} portfolio={{ ...owned, total: "$562.10" }} tokens={tokens} />} wallet={wallet} />,
  [LARGE]: <DesktopMoney balance={<DesktopBalance header={large} onWallet={none} portfolio={{ ...owned, total: "$999,999.10" }} tokens={tokens} />} wallet={wallet} />,
  "the balance that came with the page": <DesktopMoney balance={<DesktopServedBalance header={small} onOpen={none} tokens={tokens} />} wallet={wallet} />,
  "no valuation": <DesktopMoney balance={<DesktopBalance header={{ value: null, today: null }} onWallet={none} portfolio={null} tokens={tokens} />} wallet={wallet} />,
};

const BLAST_MODE = "a coin page with Blast mode on";
/** The pages, and how many parts each one's header has. Blast mode kept on adds its button beside the bell. */
const PLACES = { "Home": 5, "a coin page": 6, [BLAST_MODE]: 7 } as const;
type Place = keyof typeof PLACES;

function draw(place: Place, money: ReactNode, failed = false, guest = false) {
  const home = place === "Home";
  const header = <DesktopHeader account={guest ? null : { menu: [] }} accountFailure={failed ? { retry: none } : undefined} buy={null} money={money}
    lead={<><Link aria-label="Blast home" href="/"><HelmetMark /></Link>{home ? null : <BackLink header href="/" label="Trending" />}</>} />;
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={router}><PathnameContext.Provider value={home ? "/" : "/coin/moon"}>
      <AppShell aside={null} desktopHeader={header} home={home} notificationsHref="#signals" phoneChrome={null} signedIn={!guest} unreadCount={guest ? 0 : 12} viewer={null}>Rows</AppShell>
    </PathnameContext.Provider></AppRouterContext.Provider>,
  );
}

/** The header's parts from left to right at this text size, and what the balance still shows. */
function readHeader(textSize: number) {
  const root = document.documentElement;
  root.style.fontSize = `${textSize}%`;
  const parts = [...document.querySelectorAll('header :is([aria-label="Blast home"], [aria-label="Turn off Blast mode"], [data-page-return], [href="#signals"], [data-header-balance], [data-header-launch], [data-header-wallet]):not([data-header-wallet] *)')]
    .filter((part) => part.getClientRects().length)
    .map((part) => part.getBoundingClientRect());
  const total = document.querySelector<HTMLElement>("header [data-total]");
  return {
    room: {
      covered: parts.some((part, index) => index > 0 && part.left < parts[index - 1]!.right),
      outside: root.scrollWidth - Math.round(root.getBoundingClientRect().width),
      parts: parts.length,
    },
    balance: Math.round(document.querySelector("header [data-header-balance]")!.getBoundingClientRect().width),
    cut: Boolean(total && total.scrollWidth > total.clientWidth),
    moveHidden: total?.nextElementSibling?.getClientRects().length === 0,
  };
}

function readGuest(textSize: number) {
  const root = document.documentElement;
  root.style.fontSize = `${textSize}%`;
  const parts = [...document.querySelectorAll("header [aria-label='Blast home'], header [data-page-return], header [data-header-actions] :is(a, button)")]
    .filter((part) => part.getClientRects().length).map((part) => part.getBoundingClientRect());
  return {
    covered: parts.some((part, index) => index > 0 && part.left < parts[index - 1]!.right),
    outside: root.scrollWidth - Math.round(root.getBoundingClientRect().width),
    launch: document.querySelector("header [data-header-launch]")!.getClientRects().length > 0,
  };
}

/** Checks one state at one size, then remembers a loading balance's width for the state that replaces it. */
async function checkAt(page: Page, place: Place, state: string, html: string, css: string, textSize: number, width: number, reserved: Map<string, number>) {
  await page.setViewportSize({ width, height: 600 });
  const { room, balance, cut, moveHidden } = await page.evaluate(readHeader, textSize);
  const at = `${state} on ${place} at ${width} px, text ${textSize}%`;
  // Launch gives its place to a page's way back.
  const wayBack = place !== "Home" && textSize === 200 && width <= 860;
  assert.deepEqual(room, { covered: false, outside: 0, parts: PLACES[place] - (wayBack ? 1 : 0) }, at);
  const tight = place !== "Home" && textSize === 200 && width <= 768;
  const narrowest = tight && place === BLAST_MODE && width === 761;
  if (!narrowest && !((tight || (textSize === 200 && width === 761)) && state === LARGE)) assert.equal(cut, false, `the whole figure: ${at}`);
  if (textSize === 100 || (place === "Home" && textSize === 150)) assert.equal(moveHidden, false, `the 24h move: ${at}`);
  const size = `${width} ${textSize}`;
  if (state === LOADING) reserved.set(size, balance);
  else if (state !== LARGE) assert.equal(balance, reserved.get(size), `as wide as the wait for it: ${at}`);
}

const SIZES = [[100, 761], [100, 1414], [125, 761], [125, 910], [150, 768], [200, 761], [200, 768], [200, 860], [200, 960], [200, 1054], [200, 1190], [200, 1380], [200, 1414]] as const;

/** On 2026-12-25 text twice as large pushed the account out of a 768 px window and laid the balance over the logo and the bell. */
test("large text keeps the logo, the way back, the bell and the account clear in a narrow window: the balance gives way", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ reducedMotion: "reduce" });
  for (const place of Object.keys(PLACES) as Place[]) {
    // Markup made for the server reads the switch's first state.
    t.mock.method(blastModeSwitch, "getInitialState", () => ({ on: place === BLAST_MODE, wallet: "" }));
    const states = [...Object.entries(MONEY).map(([state, money]) => [state, draw(place, money)] as const), ["an account that did not load", draw(place, undefined, true)] as const];
    for (const css of cssOrders(styles)) {
      const reserved = new Map<string, number>();
      for (const [state, html] of states) {
        await showMarkup(page, html, css);
        for (const [textSize, width] of SIZES) await checkAt(page, place, state, html, css, textSize, width, reserved);
      }
    }
  }
});

test("large text keeps Launch and Sign in clear for a guest, who has no balance to make room for", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ reducedMotion: "reduce" });
  for (const place of ["Home", "a coin page"] as const) {
    const html = draw(place, undefined, false, true);
    for (const css of cssOrders(styles)) {
      await showMarkup(page, html, css);
      for (const [textSize, width] of [...SIZES, [225, 1024]] as const) {
        await page.setViewportSize({ width, height: 600 });
        assert.deepEqual(await page.evaluate(readGuest, textSize), { covered: false, outside: 0, launch: true }, `${place} at ${width} px, text ${textSize}%`);
      }
    }
  }
});
