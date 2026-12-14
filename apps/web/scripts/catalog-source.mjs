import ts from "@typescript/typescript6";

export function unwrap(node) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isTypeAssertionExpression(node))) {
    node = node.expression;
  }
  return node;
}

/** The array the file default-exports: `export default [...]` or `export default name` with `const name = [...]`. */
export function exportedArray(source) {
  const assignment = source.statements.find((statement) => ts.isExportAssignment(statement) && !statement.isExportEquals);
  if (!assignment) return null;
  let value = unwrap(assignment.expression);
  if (ts.isIdentifier(value)) {
    const declaration = source.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => statement.declarationList.declarations)
      .find((item) => ts.isIdentifier(item.name) && item.name.text === value.text);
    value = unwrap(declaration?.initializer);
  }
  return value && ts.isArrayLiteralExpression(value) ? value : null;
}

export function literalProperty(object, name) {
  const property = object.properties.find((item) => ts.isPropertyAssignment(item) && (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) && item.name.text === name);
  const value = property && unwrap(property.initializer);
  return value && (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) ? value.text : null;
}
