// A statement the database guard refuses fails only when it first runs: the read throws, its caller
// shows "unavailable", and unit tests with a fake database stay green. This rule hands each statement
// to the guard itself while linting, so there is one definition of what a read accepts.
//
// It follows literals, templates, `throughViews(...)` and `const`s of the same file. An imported
// fragment inside a statement becomes a plain name. A statement that is imported whole, built by a
// function or opened by a fragment from elsewhere is left to the guard at run time.
import { assertReadOnlyStatement } from "../../packages/core/src/modules/database/transaction.ts";

const UNKNOWN = "unseen_sql";

function constantOf(node, scope) {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(node.name);
    if (!variable) continue;
    const [definition] = variable.defs;
    return definition?.type === "Variable" && definition.parent.kind === "const" ? definition.node.init : null;
  }
  return null;
}

/** The text of a statement, or null when the file does not hold it. */
function textOf(node, scope, seen = new Set()) {
  if (!node || seen.has(node)) return null;
  seen.add(node);
  switch (node.type) {
    case "Literal":
      return typeof node.value === "string" ? node.value : null;
    case "TemplateLiteral":
      return node.quasis.map(({ value }, index) => value.cooked
        + (index < node.expressions.length ? textOf(node.expressions[index], scope, new Set(seen)) ?? UNKNOWN : "")).join("");
    case "Identifier":
      return textOf(constantOf(node, scope), scope, seen);
    case "TSAsExpression":
    case "TSSatisfiesExpression":
      return textOf(node.expression, scope, seen);
    case "CallExpression":
      return node.callee.type === "Identifier" && node.callee.name === "throughViews" ? textOf(node.arguments[0], scope, seen) : null;
    default:
      return null;
  }
}

function refusal(text) {
  try {
    assertReadOnlyStatement(text);
    return null;
  } catch (error) {
    return error.message;
  }
}

export const guardedReads = {
  meta: {
    type: "problem",
    schema: [],
    messages: { refused: "The database refuses this read: {{reason}} A WITH goes inside: `SELECT * FROM (WITH … SELECT …) rows`." },
  },
  create(context) {
    function check(node, argument) {
      const text = textOf(argument, context.sourceCode.getScope(node))?.trim();
      // One word is another kind of `read`, such as a cache's key.
      if (!text || !/\s/.test(text) || text.startsWith(UNKNOWN)) return;
      const reason = refusal(text);
      if (reason) context.report({ node: argument, messageId: "refused", data: { reason } });
    }
    return {
      // Any receiver: `db.read`, `tx.read`, `social.read`.
      "CallExpression[callee.property.name='read']": (node) => check(node, node.arguments[0]),
      "CallExpression[callee.name='batchedRead']": (node) => check(node, node.arguments[2]),
    };
  },
};
