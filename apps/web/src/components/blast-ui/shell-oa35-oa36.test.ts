import assert from "node:assert/strict";
import { readFileSync } from "#web/test/css-design-px.ts";
import test from "node:test";

const squash = (value: string) => value.replace(/\s+/g, " ").trim();

type Rule = Readonly<{ media: string | null; selector: string; body: string }>;

/** Flat rules with the `@media` they sit in (one level, as these files have). */
function rules(css: string): Rule[] {
  const out: Rule[] = [];
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let media: string | null = null;
  let depth = 0;
  let start = 0;
  let selector = "";
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    switch (c) {
    case "{": {
      const head = squash(source.slice(start, i));
      if (head.startsWith("@media")) {
        media = head.slice(6).trim();
        depth = 1;
      } else selector = head;
      start = i + 1;
      break;
    }
    case "}": {
      const body = squash(source.slice(start, i));
      if (selector) out.push({ media: depth ? media : null, selector, body });
      else if (depth) {
        media = null;
        depth = 0;
      }
      selector = "";
      start = i + 1;
      break;
    }
    }
  }
  return out;
}

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const base = rules(read("./blast-ui.css"));
const shell = rules(read("./AppShell.module.css"));
const find = (list: Rule[], selector: string, media: string | null = null) => {
  const found = list.filter((rule) => rule.selector === selector && rule.media === media);
  assert.ok(found.length, `no rule ${media ? `@media ${media} ` : ""}${selector}`);
  return found.map((rule) => rule.body).join(" ");
};
const has = (body: string, declaration: string) => assert.ok(body.includes(declaration), `${declaration} in { ${body} }`);

test("Home and the other phone pages share the same header height and navigation surface", () => {
  const header = rules(read("./blocks/home/phone/PhoneHeader.module.css"));
  const tabs = rules(read("./blocks/home/phone/PhoneTabBar.module.css"));
  has(find(shell, ".shell", "(max-width: 760px)"), "--shell-header-height: 48px;");
  has(find(header, "[data-blast-ui] .bar.bar"), "height: var(--shell-header-height, 48px);");
  has(find(tabs, "[data-blast-ui] .bar.bar"), "background: var(--home-control);");
  assert.doesNotMatch(read("../social/app-home/PhoneHome.module.css"), /--shell-header-height\s*:/);
});

test("the phone header draws Sign in and Retry 32px tall and keeps their 44px tap target", () => {
  const header = rules(read("./blocks/home/phone/PhoneHeader.module.css"));
  const button = "[data-blast-ui] .bar.bar .account > :global(.mp):not(:global(.num))";
  // The portfolio button clips its figures; clipping here would cut the tap target back to the drawn button.
  has(find(header, button), "position: relative; block-size: 32px; min-block-size: 0; overflow: visible;");
  has(find(header, `${button}::after`), "position: absolute; inset: calc((32px - var(--header-action-height)) / 2) 0;");
  has(find(header, ".account"), "--header-action-height: 44px;");
});

test("tools share the title typography in every palette and leave their width to the shell", () => {
  const create = read("../social/create/create.module.css");
  assert.doesNotMatch(create, /--page-title-top\s*:/);
  // The step bar pins under the top bar, whatever height that has.
  assert.match(create, /\.cr-steps-bar\s*\{[^}]*position: sticky; top: calc\([^}]*var\(--cr-header-height/);
  for (const page of ["./blocks/airdrop/Airdrop", "./blocks/leaderboard/Leaderboard", "./blocks/vesting/Creation", "../vesting/VestingHub"]) {
    const css = read(page + ".module.css");
    assert.doesNotMatch(css, /^\.(page|main)\s*\{[^}]*max-(width|inline-size)/m);
    assert.doesNotMatch(css, /data-page-head[^{}]*h1/);
  }
  const header = rules(read("./PageHeader.module.css"));
  has(find(header, ".phead h1"), "font-size: 36px; line-height: 40px; font-weight: 650; letter-spacing: -.04em;");
  has(find(header, ".phead h1", "(max-width: 760px)"), "font-size: 32px; line-height: 36px;");
});

test("the desktop track reserves the 64px rail and 12px inset beside the page", () => {
  has(find(base, "[data-blast-ui]"), "--rail: 64px; --aside: 300px; --gap: 24px; --page-gutter: 40px; --page-max: calc(1080px + 2 * var(--page-gutter));");
  // Proportional scale: the column keeps the board's width at every desktop size, so no wide-screen override is left.
  assert.ok(!base.some((rule) => rule.media === "(min-width: 1680px)" && /--aside/.test(rule.body)));
  // Every coin owns its ticket within the same full-width terminal, including graduated sales; the Trade page is one too.
  const terminal = find(shell, '.shell.shell:has(:global([data-coin-page=""]), :global([data-trade-page]))', "not all and (max-width: 760px)");
  has(find(shell, ".shell"), "--rail-track: calc(var(--rail) + 12px);");
  has(terminal, "grid-template-columns: calc(var(--rail-track) + var(--lead)) minmax(0, var(--page-max)) minmax(0, 1fr);");
  assert.ok(!shell.some(rule => rule.selector.includes("[data-sale-page]") && rule.body.includes("grid-template-columns")));
  const oldColumns = /\b(344|368|396|420|375\.6)px\b/;
  assert.doesNotMatch(read("./blast-ui.css"), oldColumns);
  assert.doesNotMatch(read("./AppShell.module.css"), oldColumns);
  // The column itself and its content take the token.
  has(find(shell, ".asideCards"), "width: var(--aside);");
  // The shell spaces the column's cards 16px apart (the Portfolio and Profile boards); pages pass their cards without a wrapper.
  has(find(shell, ".asideCards"), "gap: 16px;");
  // Settings has no right column of its own any more (the header's wallet opens the drawer).
  assert.doesNotMatch(read("./AppShell.module.css"), /data-shell-aside="settings"/);
});

test("a page is a centred reading page unless it is a board, and the rail stays put", () => {
  const desktop = find(shell, ".shell", "not all and (max-width: 760px)");
  has(desktop, "--lead: max(0px, (100% - var(--rail-track) - var(--page-max)) / 2);");
  // Only a list, a coin's terminal, the frame of one that is opening, a presale, which becomes one, and the Trade page take Home's whole workspace. Home draws its own grid.
  const media = "not all and (max-width: 760px)";
  has(find(base, "[data-blast-ui] [data-app-shell]", media), "--page-max: calc(1080px + 2 * var(--page-gutter));");
  const wide = base.filter((rule) => /--page-max: var\(--home-measure\)/.test(rule.body)).map((rule) => rule.selector);
  assert.deepEqual(wide, ['[data-blast-ui] [data-app-shell][data-list-page], [data-blast-ui] [data-app-shell]:has([data-coin-page=""], [data-sale-page=""], [data-trade-page]), [data-blast-ui] [data-opening-coin]']);
  has(find(shell, ".rail"), "justify-self: start;");
  has(find(shell, ".shell"), "grid-template-columns: calc(var(--rail-track) + var(--lead)) minmax(0, calc(var(--page-max) - var(--page-gutter) - var(--aside))) var(--aside) minmax(var(--page-gutter), 1fr);");
  has(find(shell, ".main"), "padding: 0 var(--gap) 64px var(--page-gutter);");
  has(find(shell, ".view"), "min-width: 0; margin: 0;");
  has(find(shell, ".shell[data-no-aside]"), "grid-template-columns: calc(var(--rail-track) + var(--lead)) minmax(0, var(--page-max)) minmax(0, 1fr);");
  has(find(shell, ".shell[data-no-aside] .main"), "padding-right: var(--page-gutter);");
  // Below 1220 the column goes and the page takes its place.
  has(find(shell, ".aside", "(max-width: 1219px)"), "display: none;");
  has(find(shell, ".main", "(max-width: 1219px)"), "padding-right: var(--page-gutter);");
});

test("the flush rail sits on the page's background, scrolls with no visible scrollbar and keeps 40px rows (48px on touch), the trading utilities in the dock", () => {
  for (const declaration of ["width: var(--rail);", "overflow-y: auto;", "scrollbar-width: none;"]) has(find(shell, ".rail"), declaration);
  for (const gone of ["backdrop-filter", "border-radius", "var(--float"]) assert.ok(!find(shell, ".rail").includes(gone), gone);
  assert.equal(find(shell, ".rail::-webkit-scrollbar"), "display: none;");
  has(find(shell, ".rail > *"), "flex-shrink: 0;");
  has(find(shell, ".navItem"), "width: 100%; height: var(--rail-row, 48px);");
  has(find(shell, ".rail"), "--rail-row: 40px;");
  has(find(shell, ".rail", "(pointer: coarse)"), "--rail-row: 48px;");
  assert.doesNotMatch(read("./AppShell.module.css"), /railFooter|railLaunch|rail\[data-open\]/);
  for (const gone of [".bal", ".cashRows", ".cashAdd", ".cashActs", ".fold", ".eye", ".railSpacer", ".railToggle"]) assert.ok(!shell.some((rule) => rule.selector.split(/[ ,:]/).includes(gone)), gone);
});
