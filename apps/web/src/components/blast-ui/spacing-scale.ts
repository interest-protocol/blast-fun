/**
 * The 8-point spacing guard's checker (Jose, 2026-12-09). Home V2 spaces on 4, 8, 12, 16,
 * 24, 32, 48 and 64 px: 12 only inside a component, 1 and 2 only for hairlines and stacked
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
  [/^--blast-(space-\d+|gutter)$/, "spacing"],
  [/^--(pad|px|py|gap|sheet-px|page-gutter|control-pad(-start|-end|-block)?|control-gap|field-pad-(start|end)|card-pad|header-gap|page-title-top|page-title-gap|stick-top|lead|rail-footer-(padding|control-gap|glyph-inset))$/, "spacing"],
  [/^--(pop-[rltb]|pin-top)$/, "offset"],
  [/^--(rail|aside|page-max|rail-open)$/, "layout"],
  // Control, icon and column sizes; grid tracks (`--tr*`, `--t-*`) are column widths.
  [/^--(h|s|k-s|ic|btn|blast-control-height|control-height|control-icon|control-chevron|header-action-height|header-actions|header-balance-width|rail-row|shell-header-height|shell-phone-nav-height|toolbar-control-height|quick-trade-height|tr|tr-main-columns|t-[\w-]+)$/, "size"],
  [/^--(rd-[a-z]+|k-r|r|control-radius|lp-radius)$/, "radius"],
  [/^--(fs|lh|text-[\w-]+|font[\w-]*|display-[\w-]+|amount-font-size|amount-max-size)$/, "font"],
  // Shadows, blurs, rings, motion distances and the retired tokens' own definitions.
  [/^--(thumb-sh|field-focus|control-action-inset|control-field-edge|nav-on-edge|rail-action-(edge|ring)|blast-border-[\w-]+|blast-shadow-[\w-]+|sh-[\w-]+|shadow[\w-]*|[\w-]*shadow|blur[\w-]*|ring[\w-]*|focus[\w-]*|glow[\w-]*|ball[\w-]*|lift|rise|shift|nudge|travel|dx|dy|x|y|s[1-7]|r-(xs|sm|md|lg|button|button-lg|inner))$/, "ignore"],
];

const RETIRED = /var\(--(s[1-7]|r-(?:xs|sm|md|lg|button|button-lg|inner))\)/;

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
const CORNERS: Readonly<Record<string, number>> = { xs: 4, s: 6, m: 8, l: 12, f: 16 };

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

function checkDeclaration(selector: string, property: string, value: string): string | null {
  if (RETIRED.test(value)) return "retired token: use --blast-space-* for spacing or --rd-* for corners";
  const kind = kindOf(property);
  const found = lengths(value);
  if (kind === null) return found.length ? "custom property with a length has no kind: add it to CUSTOM_KINDS" : null;
  // Exempt only when every selector in the list draws a ::before or ::after.
  const pseudo = selectorList(selector).every((part) => /::?(before|after)\b/.test(part));
  switch (kind) {
    case "ignore":
      return null;
    case "layout": {
      const bad = found.find((px) => !onLine(px));
      return bad === undefined ? null : `layout length ${bad}px is off the 4 grid: use ${nearest(bad, onLine)}`;
    }
    case "spacing": {
      // Hit slop and decorations on ::before/::after are derived from the 44px target and the box they draw.
      if (pseudo && /^(margin|inset)/.test(property)) return null;
      const bad = found.find((px) => !onSpacing(px));
      return bad === undefined ? null : `spacing ${bad}px is off the scale: use ${nearest(bad, onSpacing)}`;
    }
    case "offset": {
      if (pseudo) return null;
      const bad = found.find((px) => px <= 64 && !onOffset(px));
      return bad === undefined ? null : `offset ${bad}px is off the scale: use ${nearest(bad, onOffset)}`;
    }
    case "size": {
      const bad = found.find((px) => !onSize(px));
      return bad === undefined ? null : `size ${bad}px is off the 4 grid: use ${nearest(bad, onSize)}`;
    }
    case "line-height":
      return lineHeight(value);
    case "font": {
      if (property !== "font") return null;
      const slash = value.match(/\/\s*([^\s,]+)/);
      return slash ? lineHeight(slash[1]) : null;
    }
    case "radius": {
      const drawn = cornerOf(value);
      if (drawn !== null) return onRadius(drawn) ? null : `corner ${drawn}px (from ${value}) is off the corner scale: use 4, 6, 8, 12, 16 or a pill`;
      const bad = found.find((px) => !onRadius(px));
      return bad === undefined ? null : `corner ${bad}px is off the corner scale: use 4, 6, 8, 12, 16 or a pill`;
    }
  }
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

/** A small CSS walker: style rules with the at-rule preludes around them. Keyframes and font faces are skipped. */
export function rules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const walk = (src: string, media: string[]) => {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf("{", i);
      if (open < 0) break;
      const head = src.slice(i, open).trim().replace(/^[;\s]+/, "");
      let depth = 1;
      let j = open + 1;
      while (j < src.length && depth > 0) {
        if (src[j] === "{") depth++;
        else if (src[j] === "}") depth--;
        j++;
      }
      const body = src.slice(open + 1, j - 1);
      if (head.startsWith("@")) {
        if (!/^@(keyframes|-webkit-keyframes|font-face|property|counter-style)\b/.test(head)) {
          walk(body, /^@(media|supports|container)\b/.test(head) ? [...media, head] : media);
        }
      } else if (body.includes("{")) {
        // Nested rules (CSS nesting): resolve `&` against the parent selector.
        const own = body.replace(/[^;{}]*\{[^{}]*\}/g, "");
        out.push({ media, selector: head, body: own });
        for (const nested of rules(body)) {
          out.push({ media: [...media, ...nested.media], selector: nested.selector.replace(/&/g, head), body: nested.body });
        }
      } else {
        out.push({ media, selector: head, body });
      }
      i = j;
    }
  };
  walk(text, []);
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
