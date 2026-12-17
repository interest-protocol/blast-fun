import ts from 'typescript';
import { exportedArray, literalProperty, unwrap } from '../apps/web/scripts/catalog-source.mjs';

const root = 'apps/web/src/components/';
const ui = root + 'blast-ui/';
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

// Private helpers are exercised by their owner's stories.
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

function propsType(node) {
  if (!node) return;
  if (ts.isCallExpression(node)) return propsType(node.arguments[0]) ?? node.typeArguments?.at(-1);
  if (ts.isClassDeclaration(node)) return node.heritageClauses?.[0]?.types[0]?.typeArguments?.[0];
  return node.parameters?.[0]?.type;
}

function literals(source, exports) {
  const found = new Set();
  const types = new Map();
  for (const node of source.statements) {
    if (ts.isTypeAliasDeclaration(node)) types.set(node.name.text, node.type);
    if (ts.isInterfaceDeclaration(node)) types.set(node.name.text, node);
  }
  for (const [name, declaration] of exports) {
    const seen = new Set();
    function visit(node, field) {
      if (!node) return;
      if (ts.isTypeReferenceNode(node)) {
        const ref = node.typeName.getText();
        const key = name + ':' + field + ':' + ref;
        if (types.has(ref) && !seen.has(key)) {
          seen.add(key);
          visit(types.get(ref), field);
        }
      }
      if (ts.isPropertySignature(node)) {
        const prop = node.name.getText();
        if (signature.has(prop)) visit(node.type, prop);
        return;
      }
      if (field && ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) {
        found.add(name + ' ' + field + '=' + node.literal.text);
      }
      ts.forEachChild(node, child => visit(child, field));
    }
    visit(propsType(declaration));
  }
  return found;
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

function removedStates(previous, current) {
  const ids = exampleIds(current);
  const issues = [...exampleIds(previous)].filter(id => !ids.has(id)).map(id =>
    'Restore removed Storybook state ' + id + ' or migrate its coverage explicitly.');
  const currentUsage = exampleUsage(current);
  for (const pair of exampleUsage(previous).values) {
    if (!currentUsage.values.has(pair)) {
      issues.push('Restore removed Storybook variant ' + pair + '.');
    }
  }
  return issues;
}

const EXAMPLE = /\.example(?:\.client)?\.tsx$/;

// A component removed from the catalog takes its examples with it; while it exists they stay.
function exampleIssues(file, previous, current, after, read) {
  if (!after && !read(file.replace(EXAMPLE, '.tsx'))) return [];
  return removedStates(previous, current);
}

export function storyIssues(file, before, after, read) {
  if (before === after || !file.startsWith(root) || !file.endsWith('.tsx') || /\.(test|spec)\.|\/example-/.test(file)) return [];
  const previous = parse(file, before);
  const current = parse(file, after);
  const issues = [];
  if (EXAMPLE.test(file)) return exampleIssues(file, previous, current, after, read);
  const controls = components(current);
  const names = [...controls.keys()];
  if (!names.length) return [];
  const oldNames = components(previous);
  const existing = literals(previous, oldNames);
  const added = [...literals(current, controls)].filter(value => !existing.has(value));
  const newNames = names.filter(name => !oldNames.has(name));
  if (!file.startsWith(ui)) {
    if (newNames.length || added.length) issues.push('Move reusable UI into blast-ui with an example. Extract presentation from feature logic: ' + names.join(', '));
    return issues;
  }
  const fixture = file.replace(/\.tsx$/, '.example.tsx');
  const example = read(fixture);
  if (!example) return ['Missing Storybook examples for ' + names.join(', ') + '. Add ' + fixture];
  const code = example + '\n' + read(file.replace(/\.tsx$/, '.example.client.tsx'));
  const { tags, values } = exampleUsage(parse(fixture, code));
  for (const name of newNames) if (!tags.has(name)) issues.push('Exercise ' + name + ' in its example.');
  for (const pair of added) if (!values.has(pair)) issues.push('Add an example for the new variant ' + pair + '.');
  return issues;
}
