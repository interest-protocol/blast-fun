/**
 * The 8-point spacing guard's checker (Jose, 2026-12-09). Home V2 spaces on 4, 8, 12, 16,
 * 24, 32, 48 and 64 px. A larger step of 8 (40, 80) leaves room for something else, such as a
 * bottom bar or a picture: 12 only inside a component, 1 and 2 only for hairlines and stacked
 * lines. Controls of 28 px and up size on 4 (44 is the touch minimum), line-heights sit
 * on 4, and corners follow 12/8/6/4 (16 for the sheet top, a pill or a circle).
 *
 * Lengths are read in design px: rem × 16, as `test/css-design-px.ts` reads them.
 * `spacing-scale.test.ts` runs this over every stylesheet Home V2 loads.
 */

export type Violation = {
  file: string;
  /** The @media/@supports preludes around the rule, outermost first, joined by " / ". */
  media: string;
  selector: string;
  property: string;
  value: string;
  reason: string;
};

type Kind = "spacing" | "offset" | "layout" | "size" | "line-height" | "radius" | "font" | "ignore";

/** Custom properties by kind. A custom property with a length that is not listed fails: give it a kind. */
const CUSTOM_KINDS: ReadonlyArray<readonly [RegExp, Kind]> = [
  [/^--coin-chart-heading-inset$/, "spacing"],
  [/^--(ticket-inset|box-p[xy])$/, "spacing"],
  [/^--coin-banner$/, "layout"],
  [/^--blast-(space-\d+|gutter)$/, "spacing"],
  [/^--(pad|px|py|gap|sheet-(px|top)|page-gutter|phone-gutter|feed-gutter|shell-page-inline|control-pad(-start|-end|-block)?|control-gap|card-gap|field-pad-(start|end)|card-pad|header-gap|header-slot-gap|page-title-top|page-title-gap|stick-top|(dock-)?lead|rail-footer-(padding|control-gap|glyph-inset)|amount-inset|address-(inset|outset))$/, "spacing"],
  [/^--(pop-[rltb]|pin-top|lane-header-top|held-news-(top|foot)|coin-post-quantum-(hit-block|link-margin))$/, "offset"],
  [/^--(rail|rail-track|aside|page-max|shell-dock-clearance|shell-gutter|shell-measure|dock-clear|toast-foot|toast-top|toast-beside|coin-plot-(top|estimate)|home-measure|home-gutter-(left|right)|header-gutter)$/, "layout"],
  // The pin measures the header stack above a card. Its fade stops measure distances down the card.
  [/^--(card-pin|fade-start|fade-end|home-board-fill|tabs-min|search-min)$/, "layout"],
  // The phone trade sheet's keypad, the room its tabs leave for Close, and what stands under its button.
  [/^--ticket-(keys|close)$/, "size"],
  // How tall the chart's line of candle prices is: one line, or two on the narrowest phones.
  [/^--readout-prices$/, "size"],
  [/^--(sheet-foot|coin-dock-gap)$/, "spacing"],
  // The room over and under a phone row's figures and buttons, in the row's own height.
  [/^--row-clear$/, "layout"],
  // What the dock covers of the columns that fill the screen.
  [/^--dock-room$/, "layout"],
  // What the row of chart controls takes under the plot beyond its first 48px.
  [/^--coin-row-rest$/, "size"],
  // Where the parts of the phone Home's top stand, and how tall its two moving lines are.
  [/^--home-(strip|lead|(bar|strip|tabs|filters)-top)$/, "layout"],
  // Where a window is held: half its usual height over the middle.
  [/^--dialog-top$/, "layout"],
  // What a chart's full screen holds beside its plot.
  [/^--full-chart-chrome$/, "size"],
  // The height every coin tab shares, a share of the screen.
  [/^--activity-block$/, "layout"],
  [/^--(coin-(heading|bar|dock|tabs)-height|coin-history-height|phone-(facts|history|status)-height|launch-height|plot-height)$/, "size"],
  // The shared list's row, its mark and its one action column, and the gap at a row's edges.
  [/^--list-(row|mark|action)$/, "size"],
  // A coin's logo in the Launch form and its currency marks, a wallet's tile, a post's rocket button and a window's title line.
  [/^--(logo-size|wallet-tile-height|face|title-line)$/, "size"],
  // A picture or an icon keeps the size it was drawn at.
  [/^--(artwork|qmark)$/, "ignore"],
  // A record's columns: an icon, two names, a share and its actions.
  [/^--cr-cols$/, "size"],
  // The presale's price line: how thick it is, and its labels' type size.
  [/^--(stroke|label)$/, "ignore"],
  // How far a coin page's smaller figures stand under their labels.
  [/^--figure-drop$/, "spacing"],
  // A coin's picture in Home's rows.
  [/^--(picture|art)$/, "size"],
  [/^--list-edge$/, "spacing"],
  // The width of a quick percent and of its Edit.
  [/^--pick(-edit)?$/, "size"],
  // The width of the "$" before a typed market cap.
  [/^--cap-sign$/, "size"],
  // The line under a phone's price, the width a ticket's dollar line asks for, and a row of a ring's legend.
  [/^--(suffix-line|dollars-basis|legend-row)$/, "size"],
  // Control, icon and column sizes; grid tracks (`--tr*`, `--t-*`) are column widths.
  [/^--(h|s|k-s|ic|btn|back-size|blast-control-height|control-(?:coarse-)?height|control-icon|control-chevron|header-action-height|header-actions|header-balance-width|header-address-inline|header-money-inline|rail-row|shell-header-height|shell-phone-nav-height|toolbar-control-height|lane-switch-height|quick-trade-height|trade-width|coin-post-quantum-(link|glyph)-size|tr|tr-main-columns|t-[\w-]+)$/, "size"],
  [/^--(rd-[a-z]+|k-r|r|control-radius|lp-radius)$/, "radius"],
  [/^--(fs|lh|text-[\w-]+|font[\w-]*|display-[\w-]+|amount-font-size|amount-max-size|amount-line)$/, "font"],
  // Shadows, blurs, rings, gradients, motion distances and the retired tokens' own definitions.
  [/^--(home-glass-edge|home-glass-filter|card-sheen|layer-sheen|field-focus|control-field-edge(-hover)?|rail-action-(edge|ring)|blast-border-[\w-]+|blast-shadow-[\w-]+|sh-[\w-]+|shadow[\w-]*|[\w-]*shadow|blur[\w-]*|ring[\w-]*|focus[\w-]*|glow[\w-]*|lift|toolbar-(lift|press)|rise|shift|nudge|travel|dx|dy|x|y|s[1-7]|r-(xs|sm|md|lg|button|button-lg|inner))$/, "ignore"],
];

/** A retired token read through var(), with or without a fallback. */
const RETIRED = /var\(\s*--(s[1-7]|r-(?:xs|sm|md|lg|button|button-lg|inner))\s*[,)]/;

const SPACING_PROP = /^(padding|margin|scroll-padding|scroll-margin)(-.+)?$|^(gap|row-gap|column-gap)$/;
const OFFSET_PROP = /^(inset(-.+)?|top|right|bottom|left)$/;
const SIZE_PROP = /^(min-|max-)?(height|width|block-size|inline-size)$|^flex-basis$/;
const RADIUS_PROP = /^border(-(top|bottom|start|end)-(left|right|start|end))?-radius$/;

export function kindOf(property: string): Kind | null {
  if (property.startsWith("--")) {
    for (const [pattern, kind] of CUSTOM_KINDS) if (pattern.test(property)) return kind;
    return null;
  }
  if (SPACING_PROP.test(property)) return "spacing";
  if (OFFSET_PROP.test(property)) return "offset";
  if (SIZE_PROP.test(property)) return "size";
  if (property === "line-height") return "line-height";
  if (property === "font") return "font";
  if (RADIUS_PROP.test(property)) return "radius";
  return "ignore";
}

/** Every px or rem literal in a value, in design px, absolute (negatives cancel a padding). */
export function lengths(value: string): number[] {
  const out: number[] = [];
  for (const match of value.matchAll(/(?<![\w.#-])-?(\d*\.?\d+)(px|rem)\b/g)) {
    const n = Number(match[1]);
    out.push(Number((match[2] === "rem" ? n * 16 : n).toFixed(3)));
  }
  return out;
}

const onSpacing = (px: number) => px <= 2 || px === 4 || px === 12 || px % 8 === 0;
const onSize = (px: number) => px < 28 || px % 4 === 0 || px === 44;
const onLine = (px: number) => px % 4 === 0;
const onRadius = (px: number) => px <= 2 || [4, 6, 8, 12, 16].includes(px) || px >= 99;
/** An offset may clear a 44px touch target. */
const onOffset = (px: number) => onSpacing(px) || px === 44;
// Exact Home token definitions. Arbitrary declarations still use the standard corner scale.
const HOME_CORNERS: Readonly<Record<string, number>> = { board: 22, toolbar: 10, inset: 7, display: 15 };
const CORNERS: Readonly<Record<string, number>> = { xs: 4, s: 6, m: 8, l: 12, f: 16, ...HOME_CORNERS };

/** `calc(var(--rd-f) - 4px)`: the corner it draws, when it is only corner tokens and lengths added or taken away. */
function cornerOf(value: string): number | null {
  const calc = value.trim().match(/^calc\((.*)\)$/);
  if (!calc) return null;
  const terms = calc[1]!.replace(/var\(--rd-([a-z]+)(?:,[^)]*)?\)/g, (_, name: string) => `${CORNERS[name] ?? NaN}px`);
  if (!/^[\d.\spxrem+-]+$/.test(terms)) return null;
  let total = 0;
  for (const [, sign, n, unit] of terms.matchAll(/([+-]?)\s*(\d*\.?\d+)(px|rem)/g)) total += (sign === "-" ? -1 : 1) * Number(n) * (unit === "rem" ? 16 : 1);
  return Number(total.toFixed(3));
}

function nearest(px: number, legal: (n: number) => boolean): string {
  let down = Math.floor(px);
  while (down > 0 && !legal(down)) down--;
  let up = Math.ceil(px);
  while (!legal(up)) up++;
  return down === up ? `${up}` : `${down} or ${up}`;
}

/** A selector list split at its top-level commas (not those inside `:where()` or `:is()`). */
function selectorList(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of selector) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  return [...parts, cur];
}

type Check = (found: number[], value: string, property: string, pseudo: boolean) => string | null;

function firstOff(found: number[], legal: (px: number) => boolean, label: string, scale = "the scale"): string | null {
  const bad = found.find((px) => !legal(px));
  return bad === undefined ? null : `${label} ${bad}px is off ${scale}: use ${nearest(bad, legal)}`;
}

const CORNER_HINT = "is off the corner scale: use 4, 6, 8, 12, 16 or a pill";

/** One rule per kind. `pseudo` is true when every selector in the list draws a ::before or ::after. */
const CHECKS: Readonly<Record<Exclude<Kind, "ignore">, Check>> = {
  layout: (found) => firstOff(found, onLine, "layout length", "the 4 grid"),
  // Hit slop and decorations on ::before/::after are derived from the 44px target and the box they draw.
  spacing: (found, _value, property, pseudo) => (pseudo && /^(margin|inset)/.test(property) ? null : firstOff(found, onSpacing, "spacing")),
  offset: (found, _value, _property, pseudo) => (pseudo ? null : firstOff(found.filter((px) => px <= 64), onOffset, "offset")),
  size: (found) => firstOff(found, onSize, "size", "the 4 grid"),
  "line-height": (_found, value) => lineHeight(value),
  font: (_found, value, property) => {
    if (property !== "font") return null;
    const slash = value.match(/\/\s*([^\s,]+)/);
    return slash ? lineHeight(slash[1]!) : null;
  },
  radius: (found, value, property) => {
    const role = property.startsWith("--rd-") ? HOME_CORNERS[property.slice(5)] : undefined;
    if (role !== undefined) return value.endsWith("rem") && Number(value.slice(0, -3)) * 16 === role ? null : `${property} must be ${role}px in rem`;
    const drawn = cornerOf(value);
    if (drawn !== null) return onRadius(drawn) ? null : `corner ${drawn}px (from ${value}) ${CORNER_HINT}`;
    const bad = found.find((px) => !onRadius(px));
    return bad === undefined ? null : `corner ${bad}px ${CORNER_HINT}`;
  },
};

function checkDeclaration(selector: string, property: string, value: string): string | null {
  if (RETIRED.test(value)) return "retired token: use --blast-space-* for spacing or --rd-* for corners";
  const kind = kindOf(property);
  const found = lengths(value);
  if (kind === null) return found.length ? "custom property with a length has no kind: add it to CUSTOM_KINDS" : null;
  if (kind === "ignore") return null;
  const pseudo = selectorList(selector).every((part) => /::?(before|after)\b/.test(part));
  return CHECKS[kind](found, value, property, pseudo);
}

function lineHeight(value: string): string | null {
  const v = value.trim();
  // 1 for figures and icons; 0 for a sub or sup that must not open its line.
  if (/^(normal|inherit|initial|unset|0|1|1\.0|var\(.+\))$/.test(v)) return null;
  if (/^\d*\.?\d+$/.test(v)) return `unitless line-height ${v}: use a px or rem value on the 4 grid`;
  if (/\d(em|%)/.test(v)) return `relative line-height ${v}: use a px or rem value on the 4 grid`;
  const bad = lengths(v).find((px) => !onLine(px));
  return bad === undefined ? null : `line-height ${bad}px is off the 4 grid: use ${nearest(bad, onLine)}`;
}

type Rule = { media: string[]; selector: string; body: string };

/** The index just past the `}` that closes the block opened at `open`. */
function blockEnd(src: string, open: number): number {
  let depth = 1;
  let j = open + 1;
  while (j < src.length && depth > 0) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") depth--;
    j++;
  }
  return j;
}

/** A block's own declarations: its text with every nested block removed. */
function ownText(src: string): string {
  let text = src;
  while (/\{[^{}]*\}/.test(text)) text = text.replace(/[^;{}]*\{[^{}]*\}/g, "");
  return text;
}

const SKIPPED_AT = /^@(keyframes|-webkit-keyframes|font-face|property|counter-style)\b/;
const CONDITIONAL_AT = /^@(media|supports|container)\b/;

/** A nested selector under its parent: `&` stands for the parent; without one, it is a descendant. */
function nestedSelector(head: string, parent: string | null): string {
  if (parent === null) return head;
  return head.includes("&") ? head.replace(/&/g, parent) : `${parent} ${head}`;
}

/**
 * A small CSS walker: style rules with the at-rule preludes around them. Keyframes and font faces are
 * skipped. Nested rules resolve against their parent, and declarations directly inside a nested
 * @media keep the selector that owns them.
 */
export function rules(css: string): Rule[] {
  const out: Rule[] = [];
  const walk = (src: string, media: string[], parent: string | null) => {
    if (parent !== null && /\S/.test(ownText(src))) out.push({ media, selector: parent, body: ownText(src) });
    let i = 0;
    for (let open = src.indexOf("{"); open >= 0; open = src.indexOf("{", i)) {
      const head = src.slice(i, open).replace(/^[^{}]*;/, "").trim();
      const end = blockEnd(src, open);
      const body = src.slice(open + 1, end - 1);
      if (!head.startsWith("@")) walk(body, media, nestedSelector(head, parent));
      else if (!SKIPPED_AT.test(head)) walk(body, CONDITIONAL_AT.test(head) ? [...media, head] : media, parent);
      i = end;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ""), [], null);
  return out;
}

function declarations(body: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let depth = 0;
  let cur = "";
  for (const ch of body + ";") {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === ";" && depth === 0) {
      const colon = cur.indexOf(":");
      if (colon > 0) out.push([cur.slice(0, colon).trim().toLowerCase(), cur.slice(colon + 1).replace(/!important/, "").trim()]);
      cur = "";
    } else cur += ch;
  }
  return out;
}

/** The two type roots keep their unitless ratio (`port-kit.py`, `blast-ui.css`): rules that set a size without a line-height inherit it. */
const ROOT_RATIO = /^\[data-blast-ui\]( \[data-kit\])?$/;

export function checkCss(css: string, file: string): Violation[] {
  const out: Violation[] = [];
  for (const rule of rules(css)) {
    for (const [property, value] of declarations(rule.body)) {
      if ((property === "line-height" || property === "font") && ROOT_RATIO.test(rule.selector)) continue;
      const reason = checkDeclaration(rule.selector, property, value);
      if (reason) out.push({ file, media: rule.media.join(" / "), selector: rule.selector, property, value, reason });
    }
  }
  return out;
}
