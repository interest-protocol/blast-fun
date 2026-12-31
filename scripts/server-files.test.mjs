// A page, a catalog example and every file they bring in without a "use client" line are drawn on the server.
// Such a file calls nothing that lives in a client file and hands no function to a client component.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import parser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import { trackedFiles } from './eslint/git-env.mjs';

const WEB = fileURLToPath(new URL('../apps/web/', import.meta.url));

const isClient = (code) => /^(?:\s|\/\/.*\n|\/\*[\s\S]*?\*\/)*['"]use client['"]/.test(code);

function fileOf(from, source) {
  if (!/^(#web\/|\.)/.test(source)) return undefined;
  const path = source.startsWith('#web/') ? join(WEB, 'src', source.slice(5)) : join(dirname(from), source);
  return [path, `${path}.tsx`, `${path}.ts`].find((each) => /\.tsx?$/.test(each) && existsSync(each) && statSync(each).isFile());
}

const isFunction = (node) => /^(Arrow)?Function/.test(node?.type);

/** The first function in a value on its way to a component. An element inside it is asked about by itself. */
function functionIn(node, scopeOf) {
  if (!node || /^JSX(Element|Fragment)$/.test(node.type)) return false;
  if (isFunction(node)) return true;
  if (node.type === 'Identifier') {
    let scope = scopeOf(node);
    while (scope && !scope.set.has(node.name)) scope = scope.upper;
    const definition = scope?.set.get(node.name).defs[0];
    if (!definition) return typeof globalThis[node.name] === 'function';
    return definition.type === 'FunctionName' || (definition.type === 'Variable' && isFunction(definition.node.init));
  }
  const parts = { JSXExpressionContainer: [node.expression], ObjectExpression: node.properties, Property: [node.value],
    ArrayExpression: node.elements, ConditionalExpression: [node.consequent, node.alternate], LogicalExpression: [node.left, node.right] };
  return (parts[node.type] ?? []).some((part) => functionIn(part, scopeOf));
}

const acrossTheLine = (from, brought) => ({
  create(context) {
    const theirs = new Set();
    const scopeOf = (node) => context.sourceCode.getScope(node);
    return {
      ImportDeclaration({ source, specifiers, importKind }) {
        const file = importKind === 'type' ? undefined : fileOf(from, source.value);
        if (!file) return;
        if (isClient(readFileSync(file, 'utf8'))) for (const { local } of specifiers) theirs.add(local.name);
        else brought.add(file);
      },
      CallExpression(node) {
        if (theirs.has(node.callee.name)) context.report({ node, message: `it calls ${node.callee.name}, which only runs in the browser` });
      },
      JSXElement({ openingElement: { name: tag, attributes }, children }) {
        const name = tag.name ?? tag.object?.name;
        if (!theirs.has(name) && !/^[a-z]/.test(name)) return;
        for (const node of [...attributes, ...children]) {
          if (functionIn(node.type === 'JSXAttribute' ? node.value : node, scopeOf)) {
            context.report({ node, message: `it hands ${name} a function: ${node.name?.name ?? 'children'}` });
          }
        }
      },
    };
  },
});

function faults(file, code, brought = new Set()) {
  const messages = new Linter().verify(code, [{
    files: ['**/*.ts', '**/*.tsx'],
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { server: { rules: { line: acrossTheLine(file, brought) } } },
    rules: { 'server/line': 'error' },
  }], { filename: file.endsWith('.tsx') ? 'file.tsx' : 'file.ts', allowInlineConfig: false });
  return messages.map(({ line, message }) => `${file.replace(WEB, '')}:${line} ${message}`);
}

function walk(files) {
  const found = [];
  // A set also walks what is added on the way.
  for (const file of files) {
    const code = readFileSync(file, 'utf8');
    if (!isClient(code)) found.push(...faults(file, code, files));
    // The catalog collects its examples on the server; what needs the browser goes to an `.example.client.tsx`.
    else if (file.endsWith('.example.tsx')) found.push(`${file.replace(WEB, '')} is a client file`);
  }
  return found;
}

test('nothing of the browser is called on the server', () => {
  const names = trackedFiles(WEB, ['src/app/**/page.tsx', 'src/app/**/layout.tsx', 'src/**/*.example.tsx']);
  assert.ok(names.length > 100, `only ${names.length} files: the search finds nothing`);
  const files = new Set(names.map((name) => join(WEB, name)));
  const found = walk(files);
  assert.ok(files.size > names.length, 'no file brings in another: the walk finds nothing');
  assert.deepEqual(found, []);
});

test('the check sees a call and a function that cross over', () => {
  const file = join(WEB, 'src/components/blast-ui/kit/New.example.tsx');
  const from = 'import { AvatarBall, buyerTone } from "./AvatarBall.tsx"; const act = () => {}; function press() {}';
  const seen = (code) => faults(file, `${from} export const one = ${code};`).length;
  assert.equal(seen('buyerTone("a")'), 1);
  for (const code of ['onClick={() => {}}', 'onClick={act}', 'onClick={press}', 'itemKey={String}', 'news={{ list: [1], show: act }}']) {
    assert.equal(seen(`<AvatarBall ${code} />`), 1, code);
  }
  assert.equal(seen('<AvatarBall>{() => null}</AvatarBall>'), 1);
  assert.equal(seen('<AvatarBall name="a" face={<b>1</b>} />'), 0);
});

test('the server walk follows a TypeScript helper into a client import', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'blast-server-walk-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const page = join(dir, 'page.tsx');
  writeFileSync(page, "import { label } from './helper'; export default () => <b>{label}</b>;");
  writeFileSync(join(dir, 'helper.ts'), "import { caption } from './client.ts'; export const label = <string>caption();");
  writeFileSync(join(dir, 'client.ts'), "'use client'; export function caption() { return 'Coin'; }");
  assert.deepEqual(walk(new Set([page])), [join(dir, 'helper.ts') + ':1 it calls caption, which only runs in the browser']);
});
