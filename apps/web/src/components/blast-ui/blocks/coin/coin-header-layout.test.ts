import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import postcss from "postcss";

const read = (path: string) => postcss.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const css = read("./bonding-coin.module.css");
const mediaOf = (rule: postcss.Rule) => (rule.parent as postcss.AtRule).params;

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
  assert.deepEqual(kept, ["coin-actions (width < 26rem) inline-size: 1.5rem", "coin-actions (width >= 26rem) inline-size: 11rem"]);
  const picture: string[] = [];
  css.walkRules(/\.headerMetadata \.creator > a$/, (rule) => rule.walkDecls("--s", ({ value }) => { picture.push(value); }));
  assert.deepEqual(picture, ["1.5rem"], "the picture's button is as wide as the room kept for it");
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

/** A figure's place in the header, by the media it is in: `[label, grid-area or its column and rows]`. */
const placesIn = (media: string) => {
  const places: string[] = [];
  css.walkRules(/\.headerPrice/, (rule) => {
    if (mediaOf(rule) !== media) return;
    const label = rule.selector.includes(":not(:has(") ? undefined : /(quoteLabel|marketPrice > \.capPrice|\[data-market-fact="[^"]*"\])$/.exec(rule.selector)?.[1];
    if (label) rule.walkDecls("grid-area", ({ value }) => { places.push(`${label.replace(/.*"(.*)".*/, "$1").replace(/.*\./, "")} ${value}`); });
  });
  return places;
};

/** On 2026-12-23 a coin with no volume or high spread its three figures over the width another coin gave to five. */
test("every coin's figures stand in the same seven places, sized without their figures", () => {
  assert.deepEqual(placesIn("(min-width: 761px)"), ["quoteLabel 1 / 1", "capPrice 1 / 2 / 3", "24h volume 1 / 3 / 3", "Liquidity 1 / 4 / 3", "Holders 1 / 5 / 3", "ATH 1 / 6 / 3", "Supply 1 / 7 / 3"]);
  const columns: string[] = [];
  css.walkRules(/\.headerPrice \.marketPrice$/, (rule) => rule.walkDecls(/^(grid-template-columns|--lead)$/, ({ value }) => { columns.push(value); }));
  assert.ok(columns.length >= 3, "a phone's, a wider screen's and the lead's");
  for (const value of columns) assert.doesNotMatch(value, /auto|content|flex/, "a figure that lands late moves nothing");
});

/** Jose, 2026-12-30: nobody counts the holders of an old listed coin, so its header has no place for them rather than a dash for good. */
test("a coin whose holders nobody counts closes the gap, and the supply keeps the edge", () => {
  const without: string[] = [];
  css.walkRules(/:not\(:has\(\[data-market-fact="Holders"\]\)\)/, (rule) => rule.walkDecls(/^(--figures|--supply-column|grid-column)$/, ({ prop, value }) => {
    without.push(`${mediaOf(rule)} ${/"(\w+)"\]$/.exec(rule.selector)?.[1] ?? "row"} ${prop}: ${value}`);
  }));
  assert.deepEqual(without, [
    "(min-width: 761px) row --figures: 4", "(min-width: 761px) ATH grid-column: 5", "(min-width: 761px) Supply grid-column: 6",
    "(max-width: 760px) row --supply-column: 3", "(max-width: 760px) and (max-device-height: 43.75rem), (max-width: 359px) row --supply-column: 7",
  ]);
});

/** A phone's figures are reserved with the header, so the chart stands still, and each one that opens something keeps a full press area. */
test("on a phone the header's figures hold their reserved lines and full press areas", () => {
  const found: string[] = [];
  css.walkRules((rule) => {
    if (mediaOf(rule) !== "(max-width: 760px)" || !/header-facts|headerFacts/.test(rule.selector)) return;
    rule.walkDecls(/^(--phone-facts-height|block-size|inset)$/, ({ prop, value }) => { found.push(`${prop}: ${value}`); });
  });
  assert.deepEqual(found, [
    // Two pairs of lines (4rem) and the gap between them (.25rem).
    "--phone-facts-height: 4.25rem",
    "block-size: 1rem",
    // Its label above and the gap below, clear of the chips: 1rem + 1rem + .75rem is 44px.
    "inset: -1rem -.5rem -.75rem",
  ]);
});

/** On 2026-12-30 the chips took 44px in a 28px line, so a press on "Market cap" or under Follow could open the risk instead. */
test("under a finger every control of the header is 44px high and no row takes another's press", () => {
  const found: string[] = [];
  css.walkRules(/\[data-coin-page\] (\.terminalHeader )?\.(headerChips|terminalHeader)$/, (rule) => {
    if (!/pointer: coarse|^\(max-width: 760px\)$/.test(mediaOf(rule))) return;
    rule.walkDecls(/^(block-size|align-self|margin-block|grid-template-rows)$/, ({ prop, value }) => { found.push(`${prop}: ${value}`); });
  });
  // The chips' 44px reach 6px over the rows beside them, which stand above them there and answer.
  assert.deepEqual(found, ["block-size: 2.75rem", "grid-template-rows: 2.75rem 2rem auto", "align-self: center"]);
});

/** On 2026-12-30 the hidden words of a copy button at the end of the line made a 320px phone's page 443px wide. */
test("the header's scrolling line holds its hidden words too", () => {
  const positions: string[] = [];
  css.walkRules(".headerChips", (rule) => rule.walkDecls(/^(position|overflow-x)$/, ({ value }) => { positions.push(value); }));
  assert.deepEqual(positions, ["relative", "auto"]);
});

/** Jose, 2026-12-26: a late price turns the status icon yellow and puts no word beside the figures. */
test("a late price changes nothing beside the figures", () => {
  assert.doesNotMatch(css.toString(), /data-delayed|Delayed/);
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
  assert.match(value(css, header, "padding", wide), /^0 0 /);
  assert.equal(value(css, `${header} > [data-recent-coins]:not(:empty)`, "margin-block-end", wide), ".5rem");
  assert.equal(value(sale, ":global([data-blast-ui]) .sale-top", "padding-block", ""), "0 .5rem");
  // One size of picture and name, at every width.
  assert.equal(value(css, `${header} .heroMark > span`, "width", ""), value(css, ".presaleHead .identity .heroMark > span", "inline-size", ""));
  assert.equal(value(css, `${header} .identity h1`, "font-size", ""), value(css, ".presaleHead .identity h1", "font-size", ""));
  const phone = "(max-width: 760px)";
  assert.equal(value(css, `${header} .identity h1`, "font-size", phone), value(css, ".presaleHead .identity h1", "font-size", phone));
  // A long name is cut, never a second line: the page arrives at the height its loading frame held.
  const wider = "not all and (max-width: 760px)";
  assert.equal(value(css, ".presaleTitle", "flex-wrap", wider), "nowrap");
  assert.equal(value(css, ".presaleHead .identity .coinName", "flex-wrap", wider), "nowrap");
  assert.equal(value(css, ".presaleHead .identity .coinNameText", "text-overflow", wider), "ellipsis");
});

/** On 2026-12-25 the 24h move beside the price made the header 1px taller, "Delayed" 4px, and the chart under it moved. */
test("the price's line has one height, whatever stands beside the price", () => {
  const lines: string[] = [];
  css.walkRules(/\.capPrice:not\(:empty\)/, (rule) => rule.walkDecls(/^(grid-template|block-size)$/, ({ prop, value }) => { lines.push(`${mediaOf(rule)} ${prop}: ${value}`); }));
  assert.deepEqual(lines, ["(min-width: 761px) grid-template: 1rem 1.5rem / auto minmax(0, 1fr)"]);
  // A phone sets the move under the market cap, in a line that is always there.
  const phone: string[] = [];
  css.walkRules(/\.headerPrice \.priceChange$/, (rule) => rule.walkDecls("grid-area", ({ value }) => { phone.push(`${mediaOf(rule)} ${value}`); }));
  // A short phone has one row, with the move after the market cap.
  assert.deepEqual(phone, ["(max-width: 760px) 5 / 1", "(max-width: 760px) and (max-device-height: 43.75rem), (max-width: 359px) 2 / 2"]);
});

/** The server's page sizes a tablet's plot before anything is measured: 1rem too much below it, and the plot grew 15px on waking. */
test("a tablet's plot leaves room for what stands around it, and no more", () => {
  const estimates: string[] = [];
  css.walkRules(".marketChart", (rule) => {
    if (mediaOf(rule) === "(761px <= width <= 1024px)") rule.walkDecls("--coin-plot-estimate", ({ value }) => { estimates.push(value); });
  });
  // The header 8.5rem (its two rows, the figures and their padding), the price status 1.5rem, the returns 2rem, the actions 3rem, Buy and Sell 2.75rem with .25rem under them, and .5rem.
  assert.equal(estimates.length, 1);
  assert.match(estimates[0]!, new RegExp(` - ${8.5 + 1.5 + 2 + 3 + 2.75 + .25 + .5}rem - `));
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

test("a short phone's swiped figures hold what they place off screen, so the page never grows sideways", () => {
  let held = false;
  css.walkRules(/\.headerPrice \.marketPrice$/, (rule) => {
    const declared = new Map(rule.nodes.flatMap((node) => node.type === "decl" ? [[node.prop, node.value] as const] : []));
    if (declared.get("overflow") === "auto hidden") held = declared.get("position") === "relative";
  });
  assert.ok(held);
});
