import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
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

function numericProperty(object, name) {
  const property = object.properties.find((item) => ts.isPropertyAssignment(item) && ts.isIdentifier(item.name) && item.name.text === name);
  return property && ts.isNumericLiteral(property.initializer) ? Number(property.initializer.text) : undefined;
}

/**
 * Every example in the catalog: each object with a literal id and frame, which the generator requires.
 * `path` is its file and `height` the frame's height, when it names one. `web` is the app's folder.
 */
export function catalogExamples(web) {
  const files = [
    ...readdirSync(join(web, "src/components/blast-ui"), { recursive: true })
      .map(String).filter((name) => name.endsWith(".example.tsx")).sort().map((name) => "src/components/blast-ui/" + name),
    "src/app/dev/ui/screens/screens.dev.tsx",
  ];
  return files.flatMap((path) => {
    const found = [];
    function visit(node) {
      if (ts.isObjectLiteralExpression(node)) {
        const id = literalProperty(node, "id");
        const frame = literalProperty(node, "frame");
        if (id && frame) found.push({ id, frame, path, height: numericProperty(node, "height") });
      }
      ts.forEachChild(node, visit);
    }
    visit(ts.createSourceFile(path, readFileSync(join(web, path), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
    return found;
  });
}
