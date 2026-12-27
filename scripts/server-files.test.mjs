// A page and a catalog example are drawn on the server. A function that lives in a "use client" file has no body there,
// and one handed to such a component cannot cross over: types and unit tests pass, and `next build` or the page fails.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import parser from '@typescript-eslint/parser';
import { Linter } from 'eslint';
import { trackedFiles } from './eslint/git-env.mjs';

const WEB = fileURLToPath(new URL('../apps/web/', import.meta.url));

const isClient = (code) => /^(?:\s|\/\/.*\n|\/\*[\s\S]*?\*\/)*['"]use client['"]/.test(code);

function clientFile(from, source) {
  if (!/^(#web\/|\.)/.test(source)) return false;
  const path = source.startsWith('#web/') ? join(WEB, 'src', source.slice(5)) : join(dirname(from), source);
  const file = [path, `${path}.tsx`, `${path}.ts`].find((each) => /\.tsx?$/.test(each) && existsSync(each));
  return file !== undefined && isClient(readFileSync(file, 'utf8'));
}

const acrossTheLine = (from) => ({
  create(context) {
    const theirs = new Set();
    return {
      ImportDeclaration({ source, specifiers }) {
        if (clientFile(from, source.value)) for (const { local } of specifiers) theirs.add(local.name);
      },
      CallExpression(node) {
        if (theirs.has(node.callee.name)) context.report({ node, message: `it calls ${node.callee.name}, which only runs in the browser` });
      },
      JSXAttribute(node) {
        const tag = node.parent.name;
        const name = tag.name ?? tag.object?.name;
        if (/Function/.test(node.value?.expression?.type) && (theirs.has(name) || /^[a-z]/.test(name))) context.report({ node, message: `it hands ${name} a function: ${node.name.name}` });
      },
    };
  },
});

function faults(file, code) {
  const messages = new Linter().verify(code, [{
    files: ['**/*.tsx'],
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { server: { rules: { line: acrossTheLine(file) } } },
    rules: { 'server/line': 'error' },
  }], { filename: 'file.tsx', allowInlineConfig: false });
  return messages.map(({ line, message }) => `${file.replace(WEB, '')}:${line} ${message}`);
}

test('nothing of the browser is called on the server', () => {
  const files = trackedFiles(WEB, ['src/app/**/page.tsx', 'src/app/**/layout.tsx', 'src/**/*.example.tsx']);
  assert.ok(files.length > 100, `only ${files.length} files: the search finds nothing`);
  const found = files.flatMap((name) => {
    const file = join(WEB, name);
    const code = readFileSync(file, 'utf8');
    // The catalog collects its examples on the server; what needs the browser goes to an `.example.client.tsx`.
    if (isClient(code)) return name.endsWith('.example.tsx') ? [`${name} is a client file`] : [];
    return faults(file, code);
  });
  assert.deepEqual(found, []);
});

test('the check sees a call and a function that cross over', () => {
  const file = join(WEB, 'src/components/blast-ui/kit/New.example.tsx');
  const from = 'import { AvatarBall, buyerTone } from "./AvatarBall.tsx";';
  assert.equal(faults(file, `${from} export const tone = buyerTone("a");`).length, 1);
  assert.equal(faults(file, `${from} export const one = <AvatarBall onClick={() => {}} />;`).length, 1);
  assert.deepEqual(faults(file, `${from} export const one = <AvatarBall name="a" />;`), []);
});
