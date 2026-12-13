import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import { sharedControls } from './eslint/shared-controls.mjs';

function lint(code, filename = 'apps/web/src/components/NewFeature.tsx') {
  return new Linter().verify(code, [{
    files: ['**/*.tsx'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { 'blast-ui': { rules: { 'shared-controls': sharedControls } } },
    rules: { 'blast-ui/shared-controls': 'error' },
  }], { filename });
}
test('new features across the app must reuse controls; layout composition remains free', () => {
  assert.equal(lint('const x = <div><Button size="sm">Save</Button><Checkbox /><TextField /></div>').length, 0);
  assert.equal(lint('const x = <div><button>Save</button><input /><textarea /><select /></div>').length, 4);
  assert.equal(lint('const x = <Button style={{borderRadius:0}}>Save</Button>').at(0).messageId, 'style');
  assert.equal(lint('import {Button as Action} from \"#web/components/blast-ui/Button.tsx\"; const x = <Action style={{borderRadius:0}}>Save</Action>').at(0).messageId, 'style');
});
test('native elements belong in the shared primitive; feature imports do not', () => {
  const filename = 'apps/web/src/components/blast-ui/Button.tsx';
  assert.equal(lint('const x = <button />', filename).length, 0);
  assert.equal(lint('import x from "#web/modules/social/transaction";', filename).at(0).messageId, 'boundary');
  assert.equal(lint('import x from "../social/queries";', filename).at(0).messageId, 'boundary');
  assert.equal(lint('import x from "../../modules/trade";', filename).at(0).messageId, 'boundary');
});
test('only the documented grid adapter is exempt in the migrated workspace', () => {
  const file = 'apps/web/src/components/social/blast-mode/workspace/WorkspaceLayout.tsx';
  assert.equal(lint('const x = <button data-grid-resize="se" />', file).length, 0);
  assert.equal(lint('const x = <button />', file).at(0).messageId, 'native');
  assert.equal(lint('const x = <button data-grid-resize="se" />').at(0).messageId, 'native');
});

test('workspace disclosures use the shared chevron including aliased imports', () => {
  const file = 'apps/web/src/components/social/blast-mode/workspace/Example.tsx';
  const handBuilt = 'import {Button as Action} from "#web/components/blast-ui/Button.tsx"; import {ChevronIcon as Arrow} from "#web/components/blast-ui/Icons.tsx"; const x = <Action aria-expanded={true}>Details<Arrow /></Action>';
  assert.equal(lint(handBuilt, file).at(0)?.messageId, 'disclosure');
  assert.equal(lint('const x = <IconButton aria-label="Details"><ChevronIcon /></IconButton>', file).at(0)?.messageId, 'disclosure');
  assert.equal(lint('const x = <DisclosureButton aria-label="Details" iconOnly aria-expanded={true} />', file).length, 0);
  assert.equal(lint('const x = <IconButton aria-label="Next"><ArrowRightIcon /></IconButton>', file).length, 0);
});

test('select and disclosure geometry cannot be bypassed elsewhere in the website', () => {
  const file = 'apps/web/src/components/blast-ui/AccountBalance.tsx';
  assert.equal(lint('const x = <select />', file).at(0)?.messageId, 'native');
  assert.equal(lint('import {ChevIcon as Arrow} from "../profile/icons"; const x = <button aria-expanded={false}><span>More<Arrow /></span></button>', file).some(message => message.messageId === 'disclosure'), true);
  assert.equal(lint('const x = <DisclosureButton leadingIcon={<DotsIcon />}>More</DisclosureButton>', file).length, 0);
  assert.equal(lint('import {ChevronIcon} from "./Icons"; const x = <a href="/portfolio"><ChevronIcon /></a>', file).length, 0);
});

// Fails if an amount field is added that reads a comma keypad's `0,1` as 1, or refuses it (#1033).
const READER = 'import { decimalFieldProps, decimalText } from "#web/lib/decimal-input.ts"; ';

function decimalMessages(code, filename) {
  return lint(code, filename).filter((message) => message.messageId === 'decimal' || message.messageId === 'wrapper');
}

test('an amount field reads a typed comma as the decimal mark', () => {
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode="decimal" {...decimalFieldProps(setAmount)} />').length, 0);
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode="decimal" onChange={e => set(decimalText(e))} />').length, 0);
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode="decimal" onChange={e => set(e.target.value)} />').at(0).messageId, 'decimal');
  assert.equal(decimalMessages('const x = <input inputMode="decimal" value={a} />').at(0).messageId, 'decimal');
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode="numeric" onChange={e => set(e.target.value)} />').length, 0);
  // Handlers a helper in the same file builds are read through to the helper.
  const helper = 'const box = (key) => ({ onChange: (e) => set(key, decimalText(e)) }); ';
  assert.equal(decimalMessages(READER + helper + 'const x = <TextField inputMode="decimal" {...box("min")} />').length, 0);
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode="decimal" {...box("min")} />').at(0).messageId, 'decimal', 'a spread this file does not build proves nothing');
  assert.equal(decimalMessages('const x = <FieldInput inputMode="decimal" num placeholder="0" />', 'apps/web/src/components/blast-ui/kit/Field.example.tsx').length, 0, 'kit examples render no state');
  assert.equal(decimalMessages('const x = <AmountField label="Sell" onChange={e => set(e.target.value)} />', 'apps/web/src/components/blast-ui/kit/Field.example.client.tsx').length, 0);
});

// Every door the review of #567 found open in this rule. A new amount field must not slip through one.
test('the comma reader cannot be dodged', () => {
  const kit = 'apps/web/src/components/blast-ui/kit/Field.tsx';
  // A mode the rule cannot read as a plain literal is treated as an amount field.
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode={"decimal"} onChange={e => set(e.target.value)} />').at(0).messageId, 'decimal');
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode={mode} onChange={e => set(e.target.value)} />').at(0).messageId, 'decimal');
  // A kit wrapper that sets the mode for its call sites: the call site is the field.
  const panel = 'import { AmountField } from "#web/components/blast-ui/kit/Field.tsx"; ';
  assert.equal(decimalMessages(READER + panel + 'const x = <AmountField label="Sell" onChange={e => set(e.target.value)} />').at(0).messageId, 'decimal');
  assert.equal(decimalMessages(READER + panel + 'const x = <AmountField label="Sell" {...decimalFieldProps(set, { locked: busy })} />').length, 0);
  assert.equal(decimalMessages(READER + 'import { AmountField as Money } from "../../../kit/Field.tsx"; const x = <Money label="Sell" onChange={e => set(e.target.value)} />', 'apps/web/src/components/blast-ui/blocks/home/swap/SwapDialog.tsx').at(0).messageId, 'decimal', 'an alias, and a relative path, are the same panel');
  assert.equal(decimalMessages('function AmountField() { return <span />; } const x = <AmountField form={form} />').length, 0, 'a local component only shares the name');
  // A new wrapper has to register itself, because its call sites are checked by name.
  assert.equal(decimalMessages('export function MoneyField({ inputMode = "decimal", ...props }) { return <input {...props} inputMode={inputMode} />; }', kit).at(0).messageId, 'wrapper');
  assert.equal(decimalMessages('export function AmountField({ inputMode = "decimal", ...props }) { return <input {...props} inputMode={inputMode} />; }', kit).length, 0);
  // The mode arriving in a spread object instead of an attribute.
  const typing = 'const typing = (textual) => textual ? { spellCheck: false } : { inputMode: "decimal" }; ';
  assert.equal(decimalMessages(typing + 'const x = <TextField {...typing(false)} onChange={e => set(e.target.value)} />').at(0).messageId, 'decimal');
  assert.equal(decimalMessages(READER + typing + 'const x = <TextField {...typing(false)} onChange={e => set(decimalText(e))} />').length, 0);
  // A plain handler after the shared one replaces it; before it, the spread still wins.
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode="decimal" {...decimalFieldProps(set)} onChange={e => set(e.target.value)} />').at(0).messageId, 'decimal');
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode="decimal" onChange={e => set(e.target.value)} {...decimalFieldProps(set)} />').length, 0);
  // The name alone is not the reader: not in a handler, and not the shared import.
  assert.equal(decimalMessages(READER + 'const x = <TextField inputMode="decimal" data-reader={decimalText} onChange={e => set(e.target.value)} />').at(0).messageId, 'decimal');
  assert.equal(decimalMessages('const decimalText = (e) => e.target.value; const x = <TextField inputMode="decimal" onChange={e => set(decimalText(e))} />').at(0).messageId, 'decimal');
});

test('ButtonBase preserves shared style and disclosure checks for direct and aliased imports', () => {
  for (const name of ['ButtonBase', 'Action']) {
    const source = `import {ButtonBase as ${name}} from "#web/components/blast-ui/ButtonBase.tsx";`;
    assert.equal(lint(`${source} const x = <${name} style={{padding:0}} />`)[0]?.messageId, 'style');
    assert.equal(lint(`${source} const x = <${name}><ChevronIcon /></${name}>`)[0]?.messageId, 'disclosure');
  }
});
