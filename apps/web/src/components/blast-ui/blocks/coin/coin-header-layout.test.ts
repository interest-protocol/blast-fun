import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import postcss from "postcss";

const read = (path: string) => postcss.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const css = read("./bonding-coin.module.css");

/** On 2026-12-22 the last trade shared the tablet's one line with the figures and broke a letter per line, 252px tall. */
test("no width forces the last trade and the position onto the figures' line", () => {
  const forced: string[] = [];
  css.walkRules(/\.headerPrice \.marketPrice$/, (rule) => {
    rule.walkDecls("flex-wrap", ({ value }) => { if (value === "nowrap") forced.push(rule.selector); });
  });
  assert.deepEqual(forced, []);
});

/** While the figures loaded, their narrow column broke "Sell 78.18 SUI" over two lines and pushed a tablet's chart down 18px. */
test("the last trade's amount keeps one line from a tablet up", () => {
  const widths: string[] = [];
  css.walkRules(/^\.page\[data-coin-page\] \.headerPrice \[data-chart-last-trade="headline"\] > \[data-solid-activity\]$/, ({ parent, nodes }) => {
    if (nodes.some((node) => node.type === "decl" && node.prop === "white-space" && node.value === "nowrap")) widths.push((parent as postcss.AtRule).params);
  });
  assert.deepEqual(widths, ["(min-width: 761px)"]);
});

/** A card that hides its overflow is a scroller, so the action inside it stops sticking above the bottom bar. */
test("the trade card clips, so Buy sticks above the bottom bar on a short window", () => {
  const values = (selector: string, prop: string, sheet = css): string[] => {
    const found: string[] = [];
    sheet.walkRules(selector, (rule) => rule.walkDecls(prop, ({ value }) => { found.push(value); }));
    return found;
  };
  assert.deepEqual(values(".action", "position", read("./coin-trade-card.module.css")), ["sticky"]);
  assert.deepEqual(values(".pinZone > .card", "overflow"), ["clip"]);
  assert.match(values(".pinZone [data-trade-action]", "bottom").join(), /--shell-dock-clearance/);
});

/** On 2026-12-23 the ticket faded to the page above Buy, and the band behind the button took the page's colour, so Buy sat outside its card. */
test("the action's band is the card's colour, never the page's", () => {
  const bands: string[] = [];
  for (const sheet of [css, read("./coin-trade-card.module.css")]) {
    sheet.walkRules(/\[data-trade-action\]$|^\.action$/, (rule) => rule.walkDecls(/^background/, ({ value }) => { bands.push(value); }));
  }
  assert.deepEqual(bands, ["linear-gradient(transparent, var(--card) .5rem)", "var(--card)"]);
  assert.match(readFileSync(new URL("./CoinTerminal.tsx", import.meta.url), "utf8"), /aria-label="Trade" data-coin-surface="" className=\{clsx\(styles\.card, fade\.solid\)\}/);
});

/** The faded paint and `solid` weigh the same, so only their order keeps a card with a button in one colour. */
test("a solid card outranks the fade it is built on", () => {
  const rules: string[] = [];
  read("../../FadeCard.module.css").walkRules((rule) => {
    if (rule.parent?.type === "root" && rule.nodes.some((node) => node.type === "decl" && /^background/.test(node.prop))) rules.push(rule.selector);
  });
  const solid = rules.indexOf("[data-blast-ui] .surface.solid");
  assert.ok(solid > rules.findIndex((selector) => selector.includes(".surface:global(.k-card)")));
});

/** On 2026-12-23 the dev's name and picture landed after the page and pushed the Coin button up to 36px aside. */
test("a dev's late profile has its room from the start, with and without its name in view", () => {
  const kept: string[] = [];
  css.walkRules(/\.(lateProfile:last-child|pictureRoom:last-child::after)$/, (rule) => rule.walkDecls("inline-size", ({ prop, value }) => {
    kept.push(`${(rule.parent as postcss.AtRule).params} ${prop}: ${value}`);
  }));
  // An empty picture where only the label shows; the byline's widest where the name shows too.
  assert.deepEqual(kept, ["coin-actions (width < 32rem) inline-size: 2rem", "coin-actions (width >= 32rem) inline-size: 11rem"]);
  const picture: string[] = [];
  css.walkRules(/\.headerMetadata \.creator > a$/, (rule) => rule.walkDecls("--s", ({ value }) => { picture.push(value); }));
  assert.deepEqual(picture, ["2rem"], "the picture's button is as wide as the room kept for it");
});

/** On 2026-12-23 the row's tabs grew while the row drawn before them did not: the amounts dropped 12px when the card came. */
test("the order-type row is one thumb high, drawn or not", () => {
  const decl = (path: string, selector: string, prop: string) => {
    let found = "";
    read(path).walkRules(selector, (rule) => rule.walkDecls(prop, ({ value }) => { found ||= value; }));
    return found;
  };
  assert.equal(decl("./coin-trade-card.module.css", ".modes", "min-block-size"), "2.75rem");
  assert.equal(decl("./CoinLoading.module.css", ".ticket", "grid-template-rows").split(" ")[1], "2.75rem");
});

/** On 2026-12-23 a coin with no volume or high spread its three figures over the width another coin gave to five. */
test("every coin's desktop figures stand in the same five places, sized without their figures", () => {
  const places: string[] = [];
  const columns: string[] = [];
  css.walkRules(/\.headerPrice/, (rule) => {
    const parent = rule.parent as postcss.AtRule;
    if (parent.type !== "atrule" || parent.params !== "(min-width: 761px)") return;
    rule.walkDecls("grid-area", ({ value }) => { if (value.startsWith("1 / ")) places.push(`${/([\w-]+|\[data-market-fact=".*"\])$/.exec(rule.selector)![1]} ${value}`); });
    if (/\.marketPrice$/.test(rule.selector)) rule.walkDecls("grid-template-columns", ({ value }) => { columns.push(value); });
  });
  assert.deepEqual(places, ["quote 1 / 1", "capPrice 1 / 2", '[data-market-fact="24h volume"] 1 / 3', '[data-market-fact="Holders"] 1 / 4', '[data-market-fact="USD high"] 1 / 5']);
  // A tablet groups the last three under the first two, beside the name.
  css.walkRules(/\.headerPrice \.marketPrice$/, (rule) => {
    if ((rule.parent as postcss.AtRule).params === "(761px <= width <= 1024px)") rule.walkDecls(/^(display|grid-template-columns)$/, ({ value }) => { columns.push(value); });
  });
  assert.equal(columns.length, 2);
  for (const value of columns) assert.doesNotMatch(value, /auto|content|flex/, "a figure that lands late moves nothing");
});

/** A phone's line of facts is reserved with the header, so the chart stands still, and each figure keeps a full press area. */
test("on a phone the header's facts hold one reserved line and full press areas", () => {
  const found: string[] = [];
  css.walkRules((rule) => {
    const params = (rule.parent as postcss.AtRule).params;
    if (params !== "(max-width: 760px)" && params !== "(width < 23.4375rem)") return;
    if (!/header-facts|headerFacts/.test(rule.selector)) return;
    rule.walkDecls(/^(--phone-facts-height|block-size|inset|display)$/, ({ prop, value }) => { found.push(`${params} ${prop}: ${value}`); });
  });
  assert.deepEqual(found, [
    "(max-width: 760px) --phone-facts-height: 1.5rem",
    "(max-width: 760px) block-size: 1.25rem",
    "(max-width: 760px) block-size: 1.25rem",
    // 1.25rem and .75rem on each side: 44px.
    "(max-width: 760px) inset: -.75rem -.5rem -.75rem -3.5rem",
    // The kit's own size for a finger's area is taken back, or that inset would be shifted.
    "(max-width: 760px) block-size: auto",

  ]);
});

/** The price once ended 46px short of the edge on a coin with no move: the move now comes before it. */
test("on a phone the price ends on the edge with or without a move", () => {
  const columns: string[] = [];
  css.walkRules(/^\.page\[data-coin-page\] \.terminalHeader$/, (rule) => {
    if ((rule.parent as postcss.AtRule).params !== "(max-width: 760px)") return;
    rule.walkDecls("grid-template-columns", ({ value }) => { columns.push(value); });
  });
  assert.deepEqual(columns, ["minmax(0, 1fr) auto"]);
  const orders: string[] = [];
  css.walkRules(/\.headerPrice \.capPrice \.priceChange$/, (rule) => rule.walkDecls("order", ({ value }) => { orders.push(`${(rule.parent as postcss.AtRule).params} ${value}`); }));
  assert.deepEqual(orders, ["(max-width: 760px) -1"]);
});

/** Jose, 2026-12-26: a late price turns the status icon yellow and puts no word beside the figures. */
test("a late price changes nothing beside the figures", () => {
  assert.doesNotMatch(css.toString(), /data-delayed|Delayed/);
});

test("the narrowest phone drops only the period a tile names too", () => {
  const dropped: string[] = [];
  css.walkRules(/\.priceChange > span/, (rule) => rule.walkDecls("clip-path", () => { dropped.push(rule.selector.split(" ").at(-1)!); }));
  assert.deepEqual(dropped, ["span:not([data-short-period])"]);
});

/** On 2026-12-24 an open presale's name stood 75px further in and 18px lower than a coin's, and jumped when it became one. */
test("a presale's picture and name stand where a coin's do", () => {
  const sale = read("../../../presale-pages/presales.module.css");
  const value = (sheet: postcss.Root, selector: string, prop: string, media: string) => {
    const found: string[] = [];
    sheet.walkRules((rule) => {
      if (rule.selector !== selector || ((rule.parent as postcss.AtRule).params ?? "") !== media) return;
      rule.walkDecls(prop, (decl) => { found.push(decl.value.replace(/\b0\./g, ".")); });
    });
    return found.join();
  };
  const header = ".page[data-coin-page] .terminalHeader";
  const wide = "(min-width: 761px)";
  // From the left: the chart's own inset, which is the presale's.
  assert.match(value(css, ".page[data-coin-page] .marketChart", "padding", wide), /^0 1rem /);
  assert.equal(value(sale, ":global([data-blast-ui]) .sale-page", "padding-inline", "not all and (max-width: 760px)"), "1rem");
  // From the top: the same padding, one row of recent coins, the same gap under it.
  assert.match(value(css, header, "padding", wide), /^\.125rem 0 /);
  assert.equal(value(css, `${header} > [data-recent-coins]:not(:empty)`, "margin-block-end", wide), ".5rem");
  assert.equal(value(sale, ":global([data-blast-ui]) .sale-top", "padding-block", ""), ".125rem .5rem");
  // One size of picture and name.
  assert.equal(value(css, `${header} .heroMark > span`, "width", wide), value(css, ".presaleHead .identity .heroMark > span", "inline-size", ""));
  assert.equal(value(css, `${header} .identity h1`, "font-size", wide), value(css, ".presaleHead .identity h1", "font-size", ""));
  for (const width of [760, 410, 360]) {
    const phone = `(max-width: ${width}px)`;
    assert.equal(value(css, `${header} .heroMark > span`, "width", phone), value(css, ".presaleHead .identity .heroMark > span", "inline-size", phone), phone);
    assert.equal(value(css, `${header} .identity h1`, "font-size", phone), value(css, ".presaleHead .identity h1", "font-size", phone), phone);
  }
  // A long name is cut, never a second line: the page arrives at the height its loading frame held.
  const wider = "not all and (max-width: 760px)";
  assert.equal(value(css, ".presaleTitle", "flex-wrap", wider), "nowrap");
  assert.equal(value(css, ".presaleHead .identity .coinName", "flex-wrap", wider), "nowrap");
  assert.equal(value(css, ".presaleHead .identity .coinNameText", "text-overflow", wider), "ellipsis");
});

const mediaOf = (rule: postcss.Rule) => (rule.parent as postcss.AtRule).params;

/** On 2026-12-25 the 24h move beside the price made the header 1px taller, "Delayed" 4px, and the chart under it moved. */
test("the price's line has one height, whatever stands beside the price", () => {
  const lines: string[] = [];
  css.walkRules(/\.capPrice:not\(:empty\)$/, (rule) => rule.walkDecls(/^(grid-template|block-size)$/, ({ prop, value }) => { lines.push(`${mediaOf(rule)} ${prop}: ${value}`); }));
  assert.deepEqual(lines, ["(min-width: 761px) grid-template: 1rem 1.5rem / auto 1fr", "(max-width: 760px) block-size: 1.25rem"]);
});

/** The server's page sizes a tablet's plot before anything is measured: 1rem too much below it, and the plot grew 15px on waking. */
test("a tablet's plot leaves room for what stands around it, and no more", () => {
  const estimates: string[] = [];
  css.walkRules(".marketChart", (rule) => {
    if (mediaOf(rule) === "(761px <= width <= 1024px)") rule.walkDecls("--coin-plot-estimate", ({ value }) => { estimates.push(value); });
  });
  // The header 3.25rem plus 2.75rem for the facts, the price status 1.5rem, the returns 2rem, the actions 3rem, Buy and Sell 2.75rem with .25rem under them, and .5rem.
  assert.equal(estimates.length, 1);
  assert.match(estimates[0]!, new RegExp(` - ${3.25 + 2.75 + 1.5 + 2 + 3 + 2.75 + .25 + .5}rem - `));
});

test("the header keeps every market fact at phone and tablet widths without repeating it below", () => {
  css.walkRules(/headerFacts/, (rule) => rule.walkDecls("display", ({ value }) => {
    assert.notEqual(value, "none", rule.selector);
  }));
  const hidden: string[] = [];
  css.walkRules(/\[data-in-header\]$/, (rule) => rule.walkDecls("display", ({ value }) => {
    assert.equal(rule.parent?.type, "root");
    hidden.push(value);
  }));
  assert.deepEqual(hidden, ["none"]);
});

/** On 2026-12-25 the Risk card outgrew its place by 20px while a check was on its way, and pushed Holders and Trades down and back. */
test("on a phone the Risk card and the place kept for it have one height, with room for its usual checks", () => {
  const heights: string[] = [];
  css.walkRules((rule) => {
    if (!rule.selectors.includes(".market .phoneChecksPreview") || rule.selectors.length !== 2) return;
    assert.equal(rule.selectors[1], ".page[data-coin-page] .market .checks");
    rule.walkDecls("min-block-size", ({ value }) => { heights.push(`${mediaOf(rule)} ${value}`); });
  });
  assert.deepEqual(heights, ["(max-width: 760px) 19.5rem", "(width < 23rem) 21rem"]);
});

/** Without a chart history the DEX moves up beside the price. The header's figures stand hidden in the row, and left a 32px empty card. */
test("a coin without a chart history has no figures' card when nothing but its DEX is left to show", () => {
  const shown = (width: "header" | "tablet", ...cells: string[]): boolean => {
    const facts = cells.map((cell) => `<div data-market-fact="${cell.replace("*", "")}"${cell.endsWith("*") ? " data-in-header" : ""}></div>`).join("");
    const card = JSDOM.fragment(`<div class="marketChart"><i data-empty-history></i><i class="emptyVenue"></i><section class="marketStats"><dl class="stats">${facts}</dl></section></div>`).querySelector("section")!;
    let hidden = false;
    css.walkDecls("display", ({ value, parent }) => {
      const rule = parent as postcss.Rule;
      const media = rule.parent?.type === "atrule" ? mediaOf(rule) : null;
      if (value !== "none" || (media !== null && !(media === "(width > 1024px), (max-width: 760px)" && width === "header"))) return;
      hidden ||= rule.selectors.some((selector) => selector.includes(".marketStats") && card.matches(selector));
    });
    return !hidden;
  };
  assert.equal(shown("header", "DEX"), false);
  assert.equal(shown("tablet", "DEX"), false);
  for (const inHeader of [["Holders*"], ["24h volume*"], ["24h volume*", "Holders*"]]) assert.equal(shown("header", ...inHeader, "DEX"), false, inHeader.join());
  assert.equal(shown("header", "Holders*", "FDV", "DEX"), true);
  assert.equal(shown("header", "Holders*", "FDV"), true);
  assert.equal(shown("tablet", "Holders*", "DEX"), false);
});

test("the cap explanation covers the visible phone label even when its text is abbreviated", () => {
  const targets: string[] = [];
  css.walkRules(/\.quoteLabel\[data-cap-label\] \.explained$/, rule => {
    rule.walkDecls("min-inline-size", ({ value }) => { targets.push(value); });
  });
  assert.ok(targets.includes("2.75rem"));
});
