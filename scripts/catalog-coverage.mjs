import { posix } from 'node:path';
import ts from 'typescript';
import { exportedArray, literalProperty, unwrap } from '../apps/web/scripts/catalog-source.mjs';

const ui = 'apps/web/src/components/blast-ui/';
const parse = (file, code) => ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const signature = new Set(['variant', 'size', 'tone', 'surface', 'status', 'state', 'look', 'mode', 'kind', 'form', 'weight']);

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

// The text an attribute is written with, or null when it is a switch or a computed value.
function writtenText(attribute) {
  const init = attribute.initializer;
  const value = init && ts.isJsxExpression(init) ? init.expression : init;
  return value && ts.isStringLiteral(value) ? value.text : null;
}

function exampleUsage(source) {
  const tags = new Set();
  const values = new Set();
  const switches = new Set();
  function record(node) {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const tag = node.tagName.getText();
      tags.add(tag);
      for (const attribute of node.attributes.properties.filter(ts.isJsxAttribute)) {
        const field = attribute.name.getText();
        const text = writtenText(attribute);
        if (!attribute.initializer) switches.add(tag + ' ' + field);
        if (signature.has(field) && text !== null) values.add(tag + ' ' + field + '=' + text);
      }
    }
    ts.forEachChild(node, record);
  }
  record(source);
  return { tags, values, switches };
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

// The props type a component exported from this file declares, false when it takes none, or null when it is written another way.
function propsOf(tree, name) {
  for (const statement of tree.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement.parameters.length > 0 && (statement.parameters[0].type ?? null);
    if (!ts.isVariableStatement(statement)) continue;
    const declared = statement.declarationList.declarations.find(item => item.name.getText() === name)?.initializer;
    if (declared && (ts.isArrowFunction(declared) || ts.isFunctionExpression(declared))) return declared.parameters.length > 0 && (declared.parameters[0].type ?? null);
  }
  return null;
}

const localType = (tree, name) => tree.statements.find(item =>
  (ts.isTypeAliasDeclaration(item) || ts.isInterfaceDeclaration(item)) && item.name.text === name);

// The strings a type allows, or null when it is not a plain list of them.
function strings(type, tree) {
  if (ts.isParenthesizedTypeNode(type)) return strings(type.type, tree);
  if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) return [type.literal.text];
  if (ts.isUnionTypeNode(type)) {
    const parts = type.types.map(part => strings(part, tree));
    return parts.every(Boolean) ? parts.flat() : null;
  }
  const alias = ts.isTypeReferenceNode(type) && !type.typeArguments && localType(tree, type.typeName.getText());
  return alias && ts.isTypeAliasDeclaration(alias) ? strings(alias.type, tree) : null;
}

// Our words for a look: neither an HTML element nor a Base UI part takes one of these.
const ownWords = new Set(['variant', 'tone', 'surface', 'look', 'status', 'card']);

// The props of a native element or of a Base UI part, taken over whole or without a few.
function borrowedProps(type, tree) {
  const name = type.typeName.getText();
  const [first] = type.typeArguments ?? [];
  if (name === 'Omit') return ts.isTypeReferenceNode(first) && borrowedProps(first, tree);
  if (/^(?:React\.)?ComponentProps(?:WithRef|WithoutRef)?$/.test(name)) return Boolean(first) && ts.isLiteralTypeNode(first);
  return tree.statements.some(item => ts.isImportDeclaration(item) && item.moduleSpecifier.text.startsWith('@base-ui/react') &&
    item.importClause?.namedBindings?.elements?.some(element => element.name.text === name.split('.')[0]));
}

const SAME_FIELDS = new Set(['Readonly', 'Partial', 'Required']);

function memberStrings(type, field, tree) {
  const member = type.members.find(item => ts.isPropertySignature(item) && item.name.getText() === field);
  if (member) return member.type ? strings(member.type, tree) : null;
  return type.heritageClauses ? null : undefined;
}

// The type a reference stands for in this file, or null when it is kept elsewhere.
function referred(type, tree) {
  const name = type.typeName.getText();
  if (SAME_FIELDS.has(name)) return type.typeArguments[0];
  // A type parameter has no declaration of its own, so a field written with one stays unknown.
  const local = localType(tree, name);
  return local && ts.isTypeAliasDeclaration(local) ? local.type : local ?? null;
}

// Whether a `Pick` names the fields it takes over and this one is not among them.
function leftOut(type, field, tree) {
  const keys = type.typeName.getText() === 'Pick' && strings(type.typeArguments[1], tree);
  return Boolean(keys) && !keys.includes(field);
}

// What a props type allows for one field: a list of strings, null when that cannot be told, undefined when the field is not in it.
function allowed(type, field, tree) {
  if (!type) return null;
  if (ts.isParenthesizedTypeNode(type)) return allowed(type.type, field, tree);
  if (ts.isTypeLiteralNode(type) || ts.isInterfaceDeclaration(type)) return memberStrings(type, field, tree);
  if (ts.isTypeReferenceNode(type) && ownWords.has(field) && borrowedProps(type, tree)) return undefined;
  if (ts.isTypeReferenceNode(type) && leftOut(type, field, tree)) return undefined;
  if (ts.isTypeReferenceNode(type)) return allowed(referred(type, tree), field, tree);
  if (!ts.isIntersectionTypeNode(type) && !ts.isUnionTypeNode(type)) return null;
  const parts = type.types.map(part => allowed(part, field, tree)).filter(part => part !== undefined);
  if (parts.length === 0) return undefined;
  // One closed list closes an intersection; every branch of a union has to be known.
  if (ts.isIntersectionTypeNode(type)) return parts.find(Boolean) ?? null;
  return parts.includes(null) ? null : parts.flat();
}

// Whether a component a story imported is gone from its file. A file that cannot be read proves nothing.
function componentGone(file, source, tag, read) {
  const component = importOf(file, source, tag);
  if (!component?.path.startsWith(ui)) return false;
  const code = read(component.path);
  return Boolean(code) && !components(parse(component.path, code)).has(component.name);
}

// Whether the component is gone, dropped the prop, or lists its values and no longer lists this one, so nothing can draw it.
function retired(file, source, pair, read) {
  const [tag, field, value] = pair.split(/[ =]/);
  const component = importOf(file, source, tag);
  if (!component) return false;
  if (componentGone(file, source, tag, read)) return true;
  const tree = parse(component.path, read(component.path));
  const props = propsOf(tree, component.name);
  if (props === false) return true;
  const values = props && allowed(props, field, tree);
  return values === undefined || Boolean(values) && !values.includes(value);
}

// Whether a state drew a component or a variant that no longer exists, so the state goes with it.
function stateRetired(file, source, id, read) {
  const item = exportedArray(source).elements.map(unwrap).find(object =>
    ts.isObjectLiteralExpression(object) && literalProperty(object, 'id') === id);
  const { tags, values, switches } = exampleUsage(item);
  return [...tags].some(tag => componentGone(file, source, tag, read)) || [...values, ...switches].some(pair => retired(file, source, pair, read));
}

// A state may move between an example file and its `.client` sibling; both together are the coverage.
// A borrowed component's variant may leave a story while that component's own examples still draw it, and a variant the
// component no longer offers leaves with it.
function removedStates(file, previous, current, read) {
  const sibling = read(siblingOf(file));
  const ids = exampleIds(current);
  const issues = [...exampleIds(previous)].filter(id => !ids.has(id) && !stateRetired(file, previous, id, read)).map(id =>
    'Restore removed catalog state ' + id + ' or migrate its coverage explicitly.');
  const currentUsage = exampleUsage(sibling ? parse('sibling.tsx', current.getFullText() + '\n' + sibling) : current);
  for (const pair of exampleUsage(previous).values) {
    if (!currentUsage.values.has(pair) && !shownByItsOwn(file, previous, pair, read) && !retired(file, previous, pair, read)) {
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
