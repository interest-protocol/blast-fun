// The site's own API paths, read from the code that asks for them. `api-paths.test.ts` compares them
// with the route tables: a path no table lists answers 404, and a page's server read of a route
// without `ssrRead` is refused, and either way the page only shows its fallback.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { parseForESLint } from "@typescript-eslint/parser";

/** Stands for a value known only at run time. */
export const HOLE = "\0";
const SOURCE = /\.tsx?$/;
const NOT_SHIPPED = /\.(test|spec|d)\.tsx?$|(^|\/)(test|tests|fixtures?|testing)(\/|\.)|fixtures?\.tsx?$/;
/** The two functions through which a page rendered on the server reads the API. */
const SERVER_READS = new Set(["readPrivateBackendPage", "socialRead"]);
const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

const parse = (file) => parseForESLint(readFileSync(file, "utf8"), { ecmaFeatures: { jsx: file.endsWith("x") }, loc: true, sourceType: "module" });

function walk(node, keys, { enter, exit }) {
  enter(node);
  for (const key of keys[node.type] ?? []) {
    for (const child of [node[key]].flat()) if (child?.type) walk(child, keys, { enter, exit });
  }
  exit?.(node);
}

export function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && SOURCE.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !NOT_SHIPPED.test(relative(directory, file)));
}

/** The names one top-level statement brings, each with what it stands for: a value, a function, or an import. */
function namesIn(statement) {
  if (statement.type === "ImportDeclaration") {
    return statement.specifiers.map(({ local, imported }) => [local.name, { from: statement.source.value, name: imported?.name }]);
  }
  if (statement.type === "ExportNamedDeclaration" && statement.source) {
    return statement.specifiers.map(({ local, exported }) => [exported.name, { from: statement.source.value, name: local.name }]);
  }
  const declaration = statement.declaration ?? statement;
  if (declaration.type === "FunctionDeclaration") return [[declaration.id?.name, { node: declaration }]];
  if (declaration.type !== "VariableDeclaration") return [];
  return declaration.declarations.filter(({ id }) => id.type === "Identifier").map(({ id, init }) => [id.name, { node: init }]);
}
const namesOf = (program) => new Map(program.body.flatMap(namesIn));

export function apiPathReader(root) {
  const modules = new Map();
  const moduleAt = (file) => {
    let module = modules.get(file);
    if (!module) {
      const { ast: program, visitorKeys } = parse(file);
      modules.set(file, module = { file, program, visitorKeys, names: namesOf(program) });
    }
    return module;
  };
  const imported = (from, specifier) => {
    if (!/^(\.|#web\/|@blast\/)/.test(specifier) || !SOURCE.test(specifier)) return null;
    return moduleAt(createRequire(from).resolve(specifier));
  };

  /** The values an expression can have, each with a HOLE where only the running page knows, and no query. */
  const values = (...from) => [...new Set(everyValue(...from).map((text) => text.replace(/\?.+$/s, "?")))];

  function everyValue(node, module, locals = new Map(), depth = 0) {
    const read = (next, scope = locals) => values(next, module, scope, depth + 1);
    if (!node || depth > 12) return [HOLE];
    switch (node.type) {
      case "Literal":
        return typeof node.value === "string" ? [node.value] : [HOLE];
      case "TemplateLiteral":
        return node.quasis.reduce((texts, { value }, index) => {
          const holes = index < node.expressions.length ? read(node.expressions[index]) : [""];
          return texts.flatMap((text) => holes.map((hole) => text + value.cooked + hole));
        }, [""]);
      case "BinaryExpression":
        return node.operator === "+" ? read(node.left).flatMap((left) => read(node.right).map((right) => left + right)) : [HOLE];
      case "ConditionalExpression":
        return [...read(node.consequent), ...read(node.alternate)];
      case "LogicalExpression":
        return [...read(node.left), ...read(node.right)];
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSNonNullExpression":
        return read(node.expression);
      case "Identifier": {
        if (locals.has(node.name)) return locals.get(node.name);
        const [value, owner] = named(node.name, module);
        return value && !FUNCTIONS.has(value.type) ? values(value, owner, new Map(), depth + 1) : [HOLE];
      }
      case "CallExpression":
        return node.callee.type === "Identifier" ? returned(node, module, locals, depth) : [HOLE];
      default:
        return [HOLE];
    }
  }

  function named(name, module, depth = 0) {
    const found = module?.names.get(name);
    if (!found || depth > 5) return [];
    if (!found.from) return [found.node, module];
    return found.name ? named(found.name, imported(module.file, found.from), depth + 1) : [];
  }

  /** What a path builder such as `socialProfilePath(callsign)` returns for these arguments. */
  function returned(call, module, locals, depth) {
    const [builder, owner] = named(call.callee.name, module);
    if (!builder || !FUNCTIONS.has(builder.type)) return [HOLE];
    const scope = new Map();
    builder.params.forEach((parameter, index) => {
      const target = parameter.type === "AssignmentPattern" ? parameter.left : parameter;
      const argument = call.arguments[index] ?? (parameter.type === "AssignmentPattern" ? parameter.right : null);
      if (target.type === "Identifier") scope.set(target.name, values(argument, module, locals, depth + 1));
    });
    if (builder.body.type !== "BlockStatement") return values(builder.body, owner, scope, depth + 1);
    const results = [];
    walk(builder.body, owner.visitorKeys, { enter(node) {
      if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && node.init) scope.set(node.id.name, values(node.init, owner, scope, depth + 1));
      if (node.type === "ReturnStatement") results.push(...values(node.argument, owner, scope, depth + 1));
    } });
    return results.length ? results : [HOLE];
  }

  const mentions = (file, name) => name.test(readFileSync(file, "utf8"));
  const at = (module, node) => `${relative(root, module.file)}:${node.loc.start.line}`;

  return {
    /** Every `/api/…` text of a file. */
    paths(file) {
      if (!mentions(file, /["'`]\/api\//)) return [];
      const module = moduleAt(file);
      const found = [];
      walk(module.program, module.visitorKeys, { enter(node) {
        if (node.type !== "Literal" && node.type !== "TemplateLiteral") return;
        const text = node.type === "Literal" ? node.value : node.quasis[0].value.cooked;
        if (typeof text !== "string" || !text.startsWith("/api/")) return;
        for (const path of new Set(values(node, module))) found.push({ path, at: at(module, node) });
      } });
      return found;
    },
    /** Every path a file reads while a page renders on the server. */
    serverReads(file) {
      if (!mentions(file, /\b(readPrivateBackendPage|socialRead)\b/)) return [];
      const module = moduleAt(file);
      const found = [];
      const enclosing = [];
      walk(module.program, module.visitorKeys, {
        enter(node) {
          if (FUNCTIONS.has(node.type)) enclosing.push({ name: node.id?.name, locals: new Map() });
          const scope = enclosing.at(-1);
          if (scope && node.type === "VariableDeclarator" && node.id.type === "Identifier" && node.init) {
            scope.locals.set(node.id.name, values(node.init, module, scope.locals));
          }
          if (node.type !== "CallExpression" || !SERVER_READS.has(node.callee.name) || SERVER_READS.has(scope?.name)) return;
          for (const path of new Set(values(node.arguments[0], module, scope?.locals))) found.push({ path, at: at(module, node) });
        },
        exit(node) { if (FUNCTIONS.has(node.type)) enclosing.pop(); },
      });
      return found;
    },
  };
}
