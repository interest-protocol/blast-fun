import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, testEvent, setInputValue } from "../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act, createRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ButtonBase } = await import("./ButtonBase");
const { KitButton } = await import("./kit/KitButton");
const { DisclosureButton } = await import("./kit/DisclosureButton");
const { FieldGroup, TextField } = await import("./TextField");

test("buttons keep native refs, handlers and safe form defaults; disabled and busy prevent duplicate activation", async t => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const ref = createRef<HTMLButtonElement>(); let clicks = 0, submits = 0, captures = 0;
  const render = async (loading = false, unavailable: { disabled?: boolean; "aria-disabled"?: boolean } = {}) => {
    await act(async () => root.render(<form onSubmit={event => { event.preventDefault(); submits++; }}>
      <KitButton ref={ref} loading={loading} loadingLabel="Saving preferences" {...unavailable} onClickCapture={() => captures++} onClick={() => clicks++}>Save preferences</KitButton>
    </form>));
  };
  await render();
  assert.equal(ref.current?.type, "button");
  await act(async () => ref.current!.click());
  assert.equal(clicks, 1); assert.equal(captures, 1); assert.equal(submits, 0);
  await render(true);
  assert.equal(ref.current?.disabled, true);
  assert.equal(ref.current?.getAttribute("aria-busy"), "true");
  assert.equal(container.querySelector('[role="status"]')?.getAttribute("aria-label"), "Saving preferences");
  assert.match(container.textContent!, /Save preferences/);
  await act(async () => { ref.current!.click(); ref.current!.dispatchEvent(testEvent("click")); });
  assert.equal(clicks, 1);
  await render(false, { disabled: true });
  ref.current!.focus(); assert.notEqual(document.activeElement, ref.current);
  // A form's one action keeps the focus while it waits, on and off.
  await render(true, { "aria-disabled": false });
  ref.current!.focus(); assert.equal(document.activeElement, ref.current);
  assert.equal(ref.current!.getAttribute("aria-busy"), "true");
  await act(async () => ref.current!.click()); assert.equal(clicks, 1);
  await render(false, { "aria-disabled": true });
  assert.equal(document.activeElement, ref.current);
  for (const key of ["Enter", " "]) assert.equal(ref.current!.dispatchEvent(testEvent("keydown", { key })), false);
  await act(async () => ref.current!.click());
  assert.equal(clicks, 1); assert.equal(captures, 1);
  await render(); await act(async () => ref.current!.click()); assert.equal(clicks, 2);
});

test("fields retain exact drafts and validation associations", async t => {
  const container = document.createElement("div"); document.body.append(container); const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const input = createRef<HTMLInputElement>(); let draft = "";
  await act(async () => root.render(<>
    <FieldGroup><span aria-hidden="true">$</span><TextField ref={input} aria-label="Amount" aria-describedby="amount-help" aria-invalid="true" inputMode="decimal" defaultValue="0.000000000000000001" onInput={event => { draft = event.currentTarget.value; }} /></FieldGroup>
    <p id="amount-help">Review the amount</p>
  </>));
  assert.equal(input.current!.value, "0.000000000000000001");
  setInputValue(input.current!, "00012.340000"); await act(async () => input.current!.dispatchEvent(testEvent("input")));
  assert.equal(draft, "00012.340000"); assert.equal(input.current!.getAttribute("aria-describedby"), "amount-help");
  assert.equal(input.current!.getAttribute("aria-invalid"), "true");
});

test("shared disclosures own their chevron and keep refs, expansion and labelled or icon-only semantics", async t => {
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const ref = createRef<HTMLButtonElement>(); let clicks = 0;
  await act(async () => root.render(<>
    <DisclosureButton aria-label="Chart details" iconOnly ref={ref} size="sm" aria-expanded={false} aria-controls="chart-detail" onClick={() => clicks++} />
    <DisclosureButton aria-label="Trade details" aria-expanded={true}>Details</DisclosureButton>
  </>));
  assert.equal(ref.current!.getAttribute("data-ui-icon"), "");
  assert.equal(ref.current!.getAttribute("aria-expanded"), "false");
  assert.equal(ref.current!.getAttribute("aria-controls"), "chart-detail");
  assert.equal(ref.current!.textContent, "");
  assert.ok(ref.current!.querySelector('[data-ui-chevron][aria-hidden="true"] svg'));
  await act(async () => ref.current!.click()); assert.equal(clicks, 1);
  const labelled = container.querySelector('[aria-label="Trade details"]')!;
  assert.equal(labelled.textContent, "Details");
  assert.equal(labelled.getAttribute("aria-expanded"), "true");
});

test("selects retain native labels, refs, form values and change handling with a separate decorative chevron", async t => {
  const { SelectField } = await import("./TextField");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container), ref = createRef<HTMLSelectElement>(); let value = "";
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<form>
    <label htmlFor="slippage">Slippage</label>
    <SelectField ref={ref} id="slippage" name="slippage" defaultValue="50" aria-describedby="slippage-help" onChange={event => { value = event.currentTarget.value; }}>
      <option value="50">0.5%</option><option value="100">1%</option>
    </SelectField><span id="slippage-help">Allowed price movement</span>
  </form>));
  assert.equal(ref.current!.tagName, "SELECT");
  assert.equal(ref.current!.labels![0]!.textContent, "Slippage");
  assert.equal(ref.current!.getAttribute("aria-describedby"), "slippage-help");
  const wrapper = ref.current!.parentElement!;
  assert.ok(wrapper.hasAttribute("data-ui-select"));
  assert.equal(wrapper.querySelectorAll('[data-ui-chevron][aria-hidden="true"]').length, 1);
  ref.current!.value = "100";
  await act(async () => ref.current!.dispatchEvent(testEvent("change")));
  assert.equal(value, "100");
  assert.equal(new document.defaultView!.FormData(container.querySelector("form")!).get("slippage"), "100");
});

test("the switch is a native role=switch button: it toggles by click and label, names itself, and stays put when disabled", async t => {
  const { Switch } = await import("./kit/Switch");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container), ref = createRef<HTMLButtonElement>();
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let checked = false, calls = 0;
  const render = async (disabled = false) => act(async () => root.render(<>
    <Switch ref={ref} aria-label="Sound" checked={checked} disabled={disabled} onCheckedChange={next => { calls++; checked = next; }} />
    <label><Switch aria-label="Celebrations" checked={false} onCheckedChange={() => { calls++; }} />Celebrations</label>
  </>));
  await render();
  assert.equal(ref.current!.tagName, "BUTTON");
  assert.equal(ref.current!.type, "button");
  assert.equal(ref.current!.getAttribute("role"), "switch");
  assert.equal(ref.current!.getAttribute("aria-checked"), "false");
  assert.equal(ref.current!.textContent, "", "the knob is decorative");
  await act(async () => ref.current!.click());
  assert.equal(checked, true); assert.equal(calls, 1);
  await render();
  assert.equal(ref.current!.getAttribute("aria-checked"), "true");
  await act(async () => container.querySelector("label")!.click());
  assert.equal(calls, 2, "the label's text toggles its switch");
  await render(true);
  await act(async () => ref.current!.click());
  assert.equal(calls, 2); assert.equal(checked, true);
});

test("a picker keeps its chevron, a sized field frame its size, and a pager stays when asked", async t => {
  const { Pager } = await import("./Pager");
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let page = 0;
  await act(async () => root.render(<>
    <DisclosureButton aria-haspopup="dialog" leadingIcon={<span />} variant="picker">SUI</DisclosureButton>
    <FieldGroup size="lg"><TextField aria-label="Amount" /></FieldGroup>
    <FieldGroup><TextField aria-label="Search" /></FieldGroup>
    <Pager what="traders" page={1} pages={1} onPage={next => { page = next; }} alwaysShow />
    <Pager what="coins" page={1} pages={1} onPage={next => { page = next; }} />
  </>));
  assert.ok(container.querySelector('[data-ui-variant="picker"] [data-ui-chevron]'));
  const [sized, plain] = container.querySelectorAll("[data-ui-field]");
  assert.equal(sized!.getAttribute("data-ui-size"), "lg");
  assert.equal(plain!.hasAttribute("data-ui-size"), false, "an unsized group still follows its input");
  assert.equal(container.querySelectorAll("nav").length, 1, "one page renders nothing unless asked");
  const pager = container.querySelector('nav[aria-label="Pages of traders"]')!;
  assert.equal((pager.querySelector('[aria-label="Previous page"]') as HTMLButtonElement).disabled, true);
  assert.equal((pager.querySelector('[aria-label="Next page"]') as HTMLButtonElement).disabled, true);
  assert.equal(pager.querySelector('[aria-current="page"]')?.textContent, "1");
  assert.equal(page, 0);
});

test("System board geometry: disclosure, field, checkbox and switch read the board's values", async () => {
  const { readFileSync } = await import("#web/test/css-design-px.ts");
  const css = readFileSync(new URL("./Controls.module.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // Every top-level rule written with exactly this selector, joined.
  const rule = (selector: string) => {
    const bodies = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, head]) => head!.trim() === selector).map(([, , body]) => body!);
    assert.ok(bodies.length > 0, selector);
    return bodies.join(" ");
  };
  assert.match(rule(':is(.button,.input,.fieldGroup)[data-ui-size="sm"]'), /--control-height:32px; --control-radius:8px;/);
  assert.match(rule('.button[data-ui-size="chip"]'), /--control-height:36px;/);
  assert.match(rule('.button[data-ui-size="lg"]'), /--control-height:52px; --control-radius:var\(--rd-l\);/);
  // A field is taller in a form and otherwise the same box: one corner, at every size, and the same edge on a picker.
  assert.equal(rule(':is(.input,.fieldGroup)[data-ui-size="lg"]').trim(), "--control-height:44px;");
  const picker = rule('.button[data-ui-disclosure][data-ui-variant="field"]');
  for (const box of [rule(".input"), rule(".fieldGroup"), picker]) {
    assert.match(box, /background:var\(--control-field\);/);
    assert.match(box, /box-shadow:var\(--control-field-edge\);/);
    assert.doesNotMatch(box, /radius/);
  }
  assert.match(picker, /--control-height:44px;/);
  // A tall picker would take the big button's rounder corner.
  assert.equal(rule('.button[data-ui-disclosure][data-ui-variant="field"][data-ui-size="lg"]').trim(), "--control-height:56px; --control-coarse-height:56px; --control-radius:var(--rd-m);");
  assert.match(rule(".button"), /--control-pad:16px;[\s\S]*font:600 14px\/20px var\(--font\)/);
  assert.match(rule('.button[data-ui-size="sm"]'), /--control-pad:12px; font-size:13px;/);
  assert.match(rule('.button[data-ui-size="lg"]'), /--control-pad:24px; font-size:16px;/);
  assert.match(rule('.button[data-ui-disclosure]:not([data-ui-icon])'), /--control-pad-start:12px; --control-pad-end:12px;/);
  assert.match(rule(".fieldGroup[data-ui-size] .input"), /align-self:stretch/, "a sized field's input fills its frame, so the frame is its touch target");
  assert.match(rule(".checkbox"), /width:20px !important; height:20px !important;[\s\S]*box-shadow:inset 0 0 0 1.5px var\(--muted\)/);
  const kit = readFileSync(new URL("./kit/kit.css", import.meta.url), "utf8");
  assert.match(kit, /\.k-sw\{[^}]*width:56px;height:32px/);
  assert.match(kit, /\.k-sw\.sm\{[^}]*width:44px;height:26px/);

});

test("chip segments, a plain disclosure and a fixed text area", async t => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { Segmented, SegmentedLinks } = await import("./Segmented");
  const { TextArea } = await import("./TextField");
  const segmented = (size?: "sm" | "md" | "chip") => renderToStaticMarkup(<Segmented label="Coin sources" onChange={() => {}} options={[["discover", "Discover"], ["following", "Following"]]} size={size} tabs value="discover" />);
  assert.match(segmented("chip"), /class="seg" data-size="chip"[^>]*role="tablist"/);
  assert.match(segmented("sm"), /data-size="sm"/);
  assert.doesNotMatch(segmented(), /data-size/, "md stays the unmarked default");
  assert.doesNotMatch(segmented("md"), /data-size/);
  assert.match(renderToStaticMarkup(<SegmentedLinks items={[{ href: "/a", label: "A", current: true }]} label="Views" size="chip" />), /class="seg" data-size="chip"/);

  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let toggles = 0;
  await act(async () => root.render(<>
    <DisclosureButton aria-controls="filters" aria-expanded={false} chevron={false} leadingIcon={<svg />} onClick={() => toggles++} size="chip">Filters</DisclosureButton>
    <DisclosureButton aria-expanded={false} size="chip">24h</DisclosureButton>
    <TextArea aria-label="Bio" />
    <TextArea aria-label="Post" resize="none" />
  </>));
  const plain = container.querySelector('[aria-controls="filters"]') as HTMLButtonElement;
  assert.equal(plain.getAttribute("data-ui-disclosure"), "plain");
  assert.equal(plain.querySelector("[data-ui-chevron]"), null, "no trailing chevron");
  assert.ok(plain.querySelector("[data-ui-leading] svg"));
  assert.equal(plain.getAttribute("aria-expanded"), "false");
  await act(async () => plain.click()); assert.equal(toggles, 1);
  const chevroned = [...container.querySelectorAll("[data-ui-disclosure]")].find(node => node.textContent === "24h")!;
  assert.equal(chevroned.getAttribute("data-ui-disclosure"), "", "the default keeps its chevron");
  assert.ok(chevroned.querySelector("[data-ui-chevron]"));
  const [bio, post] = container.querySelectorAll("textarea");
  assert.equal(bio!.hasAttribute("data-ui-resize"), false, "the default resizes as before");
  assert.equal(post!.getAttribute("data-ui-resize"), "none");
});

test("board additions read the boards' values: chip segments 32 / 12, plain chip 15px glyph", async () => {
  const { readFileSync } = await import("#web/test/css-design-px.ts");
  const strip = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "");
  const controls = strip(readFileSync(new URL("./Controls.module.css", import.meta.url), "utf8"));
  const shared = strip(readFileSync(new URL("./blast-ui.css", import.meta.url), "utf8"));
  const rule = (css: string, selector: string) => {
    const bodies = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, head]) => head!.trim() === selector).map(([, , body]) => body!);
    assert.ok(bodies.length > 0, selector);
    return bodies.join(" ");
  };
  assert.match(rule(shared, '[data-blast-ui] .seg[data-size="chip"] :is(button, a)'), /height: 32px; padding: 0 12px;/);
  // The track around them keeps a 4px inset and 8px corners, so the chip row is 40px.
  assert.match(rule(shared, "[data-blast-ui] .seg"), /padding: 4px; border-radius: var\(--rd-m\);/);
  assert.match(rule(controls, '.button[data-ui-disclosure="plain"]:not([data-ui-icon])[data-ui-size]'), /--control-pad-end:var\(--control-pad-start\);/);
  assert.match(rule(controls, '.button[data-ui-disclosure="plain"]:not([data-ui-icon])[data-ui-size="chip"]'), /--control-icon:15px;/);
  assert.match(rule(controls, '.button[data-ui-disclosure]:not([data-ui-icon])[data-ui-size="chip"]'), /--control-pad-start:12px; --control-pad-end:12px; --control-gap:8px;/);
  assert.match(rule(controls, '.textarea[data-ui-resize="none"]'), /resize:none;/);
});

test("custom actions keep native focus and form behavior and compose the shared appearance", async t => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const ref = createRef<HTMLButtonElement>();
  let clicks = 0;
  await act(async () => root.render(<form>
    <ButtonBase ref={ref} className="row" data-charge-level={2} onClick={() => clicks++}>Details</ButtonBase>
    <ButtonBase type="submit" disabled onClick={() => clicks++}>Submit</ButtonBase>
  </form>));
  const [details, submit] = host.querySelectorAll("button");
  assert.equal(details, ref.current);
  assert.equal(details.type, "button");
  assert.equal(details.className, "row");
  assert.equal(details.dataset.chargeLevel, "2");
  assert.equal(submit.type, "submit");
  details.focus();
  assert.equal(document.activeElement, details);
  details.click();
  submit.click();
  assert.equal(clicks, 1);
});

test("kit actions block repeat clicks and allow a focused explanation only when unavailable", async t => {
  const { IconButton: KitIcon } = await import("./kit/IconButton.tsx");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let actions = 0, hints = 0;
  const click = () => { actions++; };
  const explain = () => { hints++; };
  await act(async () => root.render(<>
    <KitButton status="busy" onClick={click} onUnavailablePress={explain}>Save</KitButton>
    <KitButton status="done" onClick={click}>Sent</KitButton>
    <KitIcon aria-label="Refresh" busy onClick={click}><svg /></KitIcon>
    <KitButton aria-disabled onClick={click} onUnavailablePress={explain}>Check form</KitButton>
  </>));
  const buttons = [...container.querySelectorAll("button")];
  assert.equal(buttons.length, 4);
  for (const button of buttons) {
    assert.equal(button.type, "button");
    assert.equal(button.disabled, false);
    assert.equal(button.getAttribute("aria-disabled"), "true");
    await act(async () => button.click());
  }
  assert.equal(actions, 0);
  assert.equal(hints, 1);
  await act(async () => root.render(<KitButton onClick={click}>Save</KitButton>));
  await act(async () => container.querySelector("button")!.click());
  assert.equal(actions, 1);
});
