import ts from 'typescript';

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
    return [statement.name?.text ?? 'AnonymousComponent'];
  }
  if (!ts.isVariableStatement(statement)) return [];
  return statement.declarationList.declarations
    .filter(decl => callable(decl.initializer))
    .map(decl => decl.name.getText());
}

// Private helpers are exercised by their owner's stories.
function components(source) {
  const names = new Set();
  const local = new Set();
  const aliases = new Map();
  for (const statement of source.statements) {
    collectExports(statement, names, aliases);
    const exported = ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Export;
    for (const name of declarations(statement)) {
      local.add(name);
      if (exported) names.add(name);
    }
  }
  for (const [name, alias] of aliases) if (local.has(name)) names.add(alias);
  return [...names].filter(name => /^[A-Z][a-zA-Z0-9]*$/.test(name) && /[a-z]/.test(name));
}

function literals(source) {
  const found = new Set();
  const aliases = new Map(source.statements.filter(ts.isTypeAliasDeclaration).map(node => [node.name.text, node.type]));
  function visit(node) {
    if (ts.isPropertySignature(node) && node.type && signature.has(node.name.getText(source))) {
      const field = node.name.getText(source);
      const type = aliases.get(node.type.getText(source)) ?? node.type;
      const options = ts.isUnionTypeNode(type) ? type.types : [type];
      for (const option of options) {
        if (ts.isLiteralTypeNode(option) && ts.isStringLiteral(option.literal)) found.add(field + '=' + option.literal.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

function exampleIds(source) {
  const ids = new Set();
  function find(node) {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'id' && ts.isStringLiteral(node.initializer)) ids.add(node.initializer.text);
    ts.forEachChild(node, find);
  }
  find(source);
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

export function storyIssues(file, before, after, read) {
  if (before === after || !file.startsWith(root) || !file.endsWith('.tsx') || /\.(test|spec)\.|\/example-/.test(file)) return [];
  const previous = parse(file, before);
  const current = parse(file, after);
  const issues = [];
  if (/\.example(?:\.client)?\.tsx$/.test(file)) return removedStates(previous, current);
  const names = components(current);
  if (!names.length) return [];
  const oldNames = components(previous);
  const existing = literals(previous);
  const added = [...literals(current)].filter(value => !existing.has(value));
  const newNames = names.filter(name => !oldNames.includes(name));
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
  for (const pair of added) if (!names.some(name => values.has(name + ' ' + pair))) issues.push('Add an example for the new variant ' + pair + '.');
  return issues;
}
