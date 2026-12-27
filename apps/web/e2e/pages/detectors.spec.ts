// The faults themselves, put on an empty page: a detector that stops seeing its fault would let every screen pass.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium, type Browser } from "playwright-core";

import { choicesThatMove, layoutFaults, motionThatStays, smallTargets, strangeFocusRings } from "../../scripts/layout-faults.ts";

let browser: Browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true }); });
after(() => browser.close());

async function open(body: string) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.setContent(`<!doctype html><style>body{margin:16px;font:16px/1.4 sans-serif}@keyframes turn{to{transform:rotate(1turn)}}@keyframes fade{to{opacity:.4}}</style>${body}`);
  return page;
}

const FAULTS: Readonly<Record<string, string>> = {
  "the page scrolls sideways": '<div style="width:600px;height:20px;background:red"></div>',
  "a list slides a little sideways": '<div style="width:200px;overflow:auto"><div style="width:206px;height:20px"></div></div>',
  "words are cut": '<div style="width:60px;overflow:hidden;white-space:nowrap">A long coin name</div>',
  "words have no room": '<div style="width:30px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">MOONSHOT</div>',
  "a figure is cut": '<div style="width:48px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">$12,400.55</div>',
  "a figure breaks over two lines": '<div style="width:50px">1,170 JOEY</div>',
  "a button's words break over two lines": '<button style="width:60px;padding:4px">Buy now</button>',
  "words touch the edge of their button": '<button style="width:max-content;padding:4px 0;border:0;background:#ccc;height:36px">Connect</button>',
  "words lie over words": '<div style="position:relative;height:30px"><span style="position:absolute">First words</span><span style="position:absolute;left:4px">Other words</span></div>',
  "a picture lies over words": '<div style="position:relative">Price of the coin<img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="position:absolute;left:0;top:0;width:180px;height:24px"></div>',
  "a control is covered": '<div style="position:relative;height:40px"><button style="width:80px;height:36px">Sell</button><div style="position:absolute;left:0;top:0;width:90px;height:40px"></div></div>',
  "a value is no value": "<p>$NaN</p>",
  "a label breaks over two lines": '<dl style="width:60px"><dt>Top 10 hold</dt><dd>12%</dd></dl>',
  "two choices read as one word": '<div role="tablist" style="display:flex"><span role="tab">Launches</span><span role="tab">Trending</span></div>',
  "a labelled figure is blank": "<dl><div><dt>Volume</dt><dd></dd></div></dl>",
};
for (const [fault, body] of Object.entries(FAULTS)) {
  test(`sees that ${fault}`, async () => {
    const seen = await layoutFaults(await open(body));
    assert.ok(seen.some((each) => each.startsWith(`${fault}: `)), `saw ${JSON.stringify(seen)}`);
  });
}

test("what a list has scrolled out of sight lies over nothing", async () => {
  const page = await open('<div style="height:40px;overflow:auto"><p style="margin:0 0 20px">First</p><button>Second coin</button></div><div style="height:60px;background:#ccc">You get 12 SUI</div>');
  assert.deepEqual(await layoutFaults(page), []);
});

test("a figure that slides in a box of its own is cut", async () => {
  assert.deepEqual(await layoutFaults(await open('<output style="display:block;width:80px;overflow:auto">0.12345678912345678</output>')), ['a figure is cut: output "0.12345678912345678"']);
});

test("a figure in a box that slides is cut, also inside an element of its own; a list may slide", async () => {
  const box = (inside: string) => open(`<div style="width:80px;overflow:auto;white-space:nowrap">${inside}</div>`);
  assert.deepEqual(await layoutFaults(await box("<b>0.12345678912345678</b>")), ['a figure is cut: b "0.12345678912345678"']);
  assert.deepEqual(await layoutFaults(await box("<b>1,234.56</b> <b>1,234.57</b> <b>1,234.58</b>")), []);
});

test("a label in two elements breaks like one; one written as two lines, or with smaller letters, does not", async () => {
  const label = (inside: string, width: number) => open(`<dl style="width:${width}px"><dt>${inside}</dt><dd>12%</dd></dl>`);
  assert.equal((await layoutFaults(await label("Top 10 <span>hold</span>", 60))).filter((fault) => fault.startsWith("a label breaks")).length, 1);
  assert.deepEqual(await layoutFaults(await label("Top 10<br>hold", 60)), []);
  assert.deepEqual(await layoutFaults(await label('Top 10 <small style="font-size:9px">hold</small>', 200)), []);
});

test("choices are compared as they stand on the screen, not as they are written", async () => {
  const tabs = (style: string) => open(`<div role="tablist" style="display:flex;${style}"><span role="tab">Launches</span><span role="tab">Trending</span></div>`);
  assert.equal((await layoutFaults(await tabs("flex-direction:row-reverse;justify-content:flex-end"))).length, 1);
  assert.deepEqual(await layoutFaults(await tabs("flex-direction:column-reverse;align-items:flex-start")), []);
  assert.deepEqual(await layoutFaults(await tabs("flex-direction:column;align-items:center")), []);
});

test("a plain page has no fault", async () => {
  const page = await open('<h1>Coins</h1><p>MOON <b>$12.40</b></p><button style="padding:8px 16px">Buy</button><div style="animation:fade 1s infinite">Live</div>');
  assert.deepEqual([...await layoutFaults(page), ...await choicesThatMove(page), ...await motionThatStays(page)], []);
});

test("sees a choice that moves when pressed", async () => {
  const seen = await choicesThatMove(await open('<button aria-pressed="false" onclick="this.style.marginTop=\'20px\'">1h</button>'));
  assert.equal(seen.length, 1);
});

test("sees motion that Reduce Motion does not end", async () => {
  assert.equal((await motionThatStays(await open('<div style="animation:turn 1s infinite">Hot</div>'))).length, 1);
  const flame = '<style>.f{animation:turn 1s infinite}</style><svg width="20" height="20"><path class="f" d="M0 0h20v20z"/></svg>';
  assert.equal((await motionThatStays(await open(flame))).length, 1);
  const calm = "<style>@media (prefers-reduced-motion:reduce){.hot{animation:none!important}}</style>";
  assert.deepEqual(await motionThatStays(await open(`${calm}<div class="hot" style="animation:turn 1s infinite">Hot</div>`)), []);
});

test("sees the browser's own focus ring", async () => {
  const ours = "<style>:focus-visible{outline:2px solid red}</style><button>Buy</button>";
  assert.deepEqual(await strangeFocusRings(await open(ours)), []);
  assert.equal((await strangeFocusRings(await open(`${ours}<div tabindex="0" style="outline:auto">Results</div>`))).length, 1);
});

test("sees a control too small for a finger, and counts the room around it", async () => {
  const page = await open('<style>button{border:0;padding:0;display:block;margin:40px;height:36px;width:60px;position:relative}.pad::after{content:"";position:absolute;inset:-8px}</style><button>Copy</button><button style="height:44px;width:24px">Max</button><button class="pad">Sell</button>');
  assert.deepEqual(await smallTargets(page), ["Copy", "Max"].map((name) => `a control is too small for a finger: button "${name}"`));
});
