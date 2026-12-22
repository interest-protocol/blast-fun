import { posix } from 'node:path';
import ts from 'typescript';
import { exportedArray, literalProperty, unwrap } from '../apps/web/scripts/catalog-source.mjs';

const ui = 'apps/web/src/components/blast-ui/';
const parse = (file, code) => ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const signature = new Set(['variant', 'size', 'tone', 'surface', 'status', 'state', 'look', 'mode', 'kind', 'form']);

function callable(init) {
  if (!init) return false;
  return ts.isArrowFunction(init) || ts.isFunctionExpression(init) ||
    (ts.isCallExpression(init) && /^(?:React\.)?(?:forwardRef|memo)$/.test(init.expression.getText()));
}

function collectExports(statement, names, aliases) {
  if (ts.isExportAssignment(statement)) {
    const value = statement.expression;
    if (ts.isIdentifier(value)) aliases.set(value.text, value.text);
    else if (callable(value)) names.add('AnonymousComponent');
    return;
  }
  if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier || statement.isTypeOnly) return;
  if (!statement.exportClause || !ts.isNamedExports(statement.exportClause)) return;
  for (const item of statement.exportClause.elements) {
    if (item.isTypeOnly) continue;
    const name = (item.propertyName ?? item.name).text;
    aliases.set(name, item.name.text === 'default' ? name : item.name.text);
  }
}

function declarations(statement) {
  if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
    return [[statement.name?.text ?? 'AnonymousComponent', statement]];
  }
  if (!ts.isVariableStatement(statement)) return [];
  return statement.declarationList.declarations
    .filter(decl => callable(decl.initializer))
    .map(decl => [decl.name.getText(), decl.initializer]);
}

// Private helpers are exercised by their owner's examples.
function components(source) {
  const names = new Set();
  const local = new Map();
  const aliases = new Map();
  for (const statement of source.statements) {
    collectExports(statement, names, aliases);
    const exported = ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Export;
    for (const [name, node] of declarations(statement)) {
      local.set(name, node);
      if (exported) names.add(name);
    }
  }
  for (const [name, alias] of aliases) {
    if (!local.has(name)) continue;
    names.add(alias);
    local.set(alias, local.get(name));
  }
  const visible = [...names].filter(name => /^[A-Z][a-zA-Z0-9]*$/.test(name) && /[a-z]/.test(name));
  return new Map(visible.map(name => [name, local.get(name)]));
}

function exampleIds(source) {
  const ids = new Set();
  for (const item of exportedArray(source)?.elements ?? []) {
    const object = unwrap(item);
    if (!ts.isObjectLiteralExpression(object)) continue;
    const id = literalProperty(object, 'id');
    if (id) ids.add(id);
  }
  return ids;
}

function exampleUsage(source) {
  const tags = new Set();
  const values = new Set();
  function record(node) {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText();
      tags.add(tag);
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute)) continue;
        const init = attribute.initializer;
        const value = init && ts.isJsxExpression(init) ? init.expression : init;
        const field = attribute.name.getText();
        if (signature.has(field) && value && ts.isStringLiteral(value)) {
          values.add(tag + ' ' + field + '=' + value.text);
        }
      }
    }
    ts.forEachChild(node, record);
  }
  record(source);
  return { tags, values };
}

// What a local name stands for: its module (`#web/…` or relative) and the name that module exports.
function importOf(file, source, name) {
  for (const statement of source.statements.filter(ts.isImportDeclaration)) {
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const item = bindings.elements.find(element => element.name.text === name);
    if (!item) continue;
    const from = statement.moduleSpecifier.text;
    const path = from.startsWith('#web/') ? 'apps/web/src/' + from.slice('#web/'.length) : posix.join(posix.dirname(file), from);
    return { path, name: (item.propertyName ?? item.name).text };
  }
  return null;
}

// Whether the component a story borrowed still shows this variant in its own examples, whatever either file calls it.
function shownByItsOwn(file, source, pair, read) {
  const [tag, variant] = pair.split(/ (.*)/s);
  const borrowed = importOf(file, source, tag);
  if (!borrowed) return false;
  return ['.example.tsx', '.example.client.tsx'].some(suffix => {
    const path = borrowed.path.replace(/\.tsx$/, suffix);
    const own = parse(path, read(path));
    return [...exampleUsage(own).values].some(value => {
      const [ownTag, ownVariant] = value.split(/ (.*)/s);
      const shown = ownVariant === variant && importOf(path, own, ownTag);
      return shown && shown.path === borrowed.path && shown.name === borrowed.name;
    });
  });
}

// A state may move between an example file and its `.client` sibling; both together are the coverage.
// A borrowed component's variant may leave a story while that component's own examples still draw it.
function removedStates(file, previous, current, read) {
  const sibling = read(siblingOf(file));
  const ids = exampleIds(current);
  const issues = [...exampleIds(previous)].filter(id => !ids.has(id)).map(id =>
    'Restore removed catalog state ' + id + ' or migrate its coverage explicitly.');
  const currentUsage = exampleUsage(sibling ? parse('sibling.tsx', current.getFullText() + '\n' + sibling) : current);
  for (const pair of exampleUsage(previous).values) {
    if (!currentUsage.values.has(pair) && !shownByItsOwn(file, previous, pair, read)) {
      issues.push('Restore removed catalog variant ' + pair + '.');
    }
  }
  return issues;
}

const EXAMPLE = /\.example(?:\.client)?\.tsx$/;
const siblingOf = file => file.endsWith('.example.client.tsx') ? file.replace(/\.client\.tsx$/, '.tsx') : file.replace(/\.tsx$/, '.client.tsx');

// A component removed from the catalog takes its examples with it; while it exists they stay.
function exampleIssues(file, previous, current, after, read) {
  if (!after && !read(file.replace(EXAMPLE, '.tsx'))) return [];
  return removedStates(file, previous, current, read);
}

export function catalogIssues(file, before, after, read) {
  if (before === after || !file.startsWith(ui) || !file.endsWith('.tsx') || /\.(test|spec)\.|\/example-/.test(file)) return [];
  const previous = parse(file, before);
  const current = parse(file, after);
  if (EXAMPLE.test(file)) return exampleIssues(file, previous, current, after, read);
  const oldNames = components(previous);
  const newNames = [...components(current).keys()].filter(name => !oldNames.has(name));
  if (!newNames.length) return [];
  const fixture = file.replace(/\.tsx$/, '.example.tsx');
  const example = read(fixture);
  if (!example) return ['Missing catalog examples for ' + newNames.join(', ') + '. Add ' + fixture];
  const code = example + '\n' + read(file.replace(/\.tsx$/, '.example.client.tsx'));
  const { tags } = exampleUsage(parse(fixture, code));
  return newNames.filter(name => !tags.has(name)).map(name => 'Exercise ' + name + ' in its example.');
}
