import { dirname, relative, resolve } from 'node:path';
import legacy from './shared-controls-legacy.json' with { type: 'json' };

const nativeControls = new Set(['button', 'input', 'textarea', 'select']);
const primitives = /components\/blast-ui\/(Button|ButtonBase|Checkbox|TextField|Segmented|kit\/[A-Z]\w*)\.tsx$/;

function importedControls(body) {
  const controlNames = new Set(['Button','ButtonBase','ButtonLink','IconButton','DisclosureButton','DisclosureSummary','Checkbox','TextField','TextArea','SelectField','FieldGroup']);
  const buttons = new Set(['Button', 'ButtonBase', 'IconButton']);
  const chevrons = new Set(['ChevronIcon']);
  for (const node of body) {
    if (node.type === 'ImportDeclaration') recordAliases(node, controlNames, buttons, chevrons);
  }
  return { controlNames, buttons, chevrons };
}

function recordAliases(node, controlNames, buttons, chevrons) {
  const icons = /blast-ui\/Icons(\.tsx)?$/.test(node.source.value);
  const controls = /(?:blast-ui|\.)\/(Button|ButtonBase|Checkbox|TextField)(\.tsx)?$/.test(node.source.value);
  for (const { imported, local } of node.specifiers.filter(specifier => specifier.type === 'ImportSpecifier')) {
    if (icons && /^(Chevron|Chev).*Icon$/.test(imported.name)) chevrons.add(local.name);
    if (/^(Chevron|Chev).*(Icon)?$/.test(imported.name)) chevrons.add(local.name);
    if (controls && controlNames.has(imported.name)) controlNames.add(local.name);
    if (controls && buttons.has(imported.name)) buttons.add(local.name);
  }
}

function isDisclosureChevron(node, buttons, chevrons) {
  if (!chevrons.has(node.name.name)) return false;
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type !== 'JSXElement') continue;
    const opening = parent.openingElement;
    const name = opening.name.type === 'JSXIdentifier' ? opening.name.name : '';
    const expanded = opening.attributes.some(attr => ['aria-expanded', 'aria-haspopup'].includes(attr.name?.name));
    if (name === 'summary' || name.endsWith('Trigger') || buttons.has(name) || (name === 'button' && expanded)) return true;
  }
  return false;
}

/** The shared comma readers, and the module they must come from: a local function of the same name is not one. */
const commaReaders = new Set(['decimalFieldProps', 'decimalText', 'pasteDecimal', 'dropDecimal']);
const readerModule = /lib\/decimal-input(\.ts)?$/;
/** Kit components whose own `inputMode` defaults to `decimal`: every call site of one is an amount field. */
const amountWrappers = new Set(['AmountField']);
const wrapperModule = /blast-ui\/kit\/Field(\.tsx)?$/;
/** A handler that owns the field's new text, so a later one replaces the reader instead of adding to it. */
const writeHandlers = new Set(['onChange', 'onInput']);

/** An import's path as this repository names it, so a relative and a `#web/` import of one module match. */
function importTarget(source, context) {
  const text = String(source);
  if (text.startsWith('#web/')) return `apps/web/src/${text.slice(5)}`;
  if (!text.startsWith('.')) return text;
  return relative(context.cwd, resolve(dirname(context.filename), text)).replaceAll('\\', '/');
}

/** Whether `name` was imported from a module this rule owns, under its own name or an alias. */
function importedFrom(node, name, context, module, exported) {
  const variable = scopeVariable(context.sourceCode.getScope(node), name);
  return Boolean(variable) && variable.defs.some((def) => def.type === 'ImportBinding'
    && module.test(importTarget(def.parent.source.value, context))
    && def.node.type === 'ImportSpecifier' && exported.has(def.node.imported.name));
}

function scopeVariable(scope, name) {
  for (let current = scope; current; current = current.upper) {
    const found = current.set.get(name);
    if (found) return found;
  }
  return null;
}

/** What a name was declared as, to look inside: a variable's value or a function's body. */
function declaredAs(def) {
  if (def.type === 'Variable') return def.node.init;
  if (def.type === 'FunctionName') return def.node;
  return null;
}

function nodesOf(value, visit, seen) {
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((child) => nodesOf(child, visit, seen));
  if (typeof value.type !== 'string') return false;
  if (visit(value)) return true;
  return Object.entries(value).some(([key, child]) => key !== 'parent' && nodesOf(child, visit, seen));
}

/**
 * Whether `node`, or a name declared in this file that it reads, holds something the
 * check is looking for: `{...capBox("mcMin")}` and `{...fieldTypingAttributes(…)}` are
 * read through to the helper they call. Two hops, so a helper of a helper still counts.
 */
function reaches(node, context, wanted, depth = 0) {
  if (depth > 2) return false;
  return nodesOf(node, (child) => {
    if (wanted(child, context)) return true;
    if (child.type !== 'Identifier') return false;
    const variable = scopeVariable(context.sourceCode.getScope(child), child.name);
    return Boolean(variable) && variable.defs.some((def) => {
      const declared = declaredAs(def);
      return Boolean(declared) && declared !== child && reaches(declared, context, wanted, depth + 1);
    });
  }, new Set());
}

/** A string literal, through a TypeScript `as const`. */
function literalText(node) {
  const inner = node?.type === 'TSAsExpression' ? node.expression : node;
  return inner?.type === 'Literal' ? inner.value : undefined;
}

function isReader(node, context) {
  return node.type === 'Identifier' && commaReaders.has(node.name) && importedFrom(node, node.name, context, readerModule, commaReaders);
}

function givesDecimalMode(node) {
  return node.type === 'Property'
    && (node.key?.name === 'inputMode' || node.key?.value === 'inputMode')
    && literalText(node.value) === 'decimal';
}

/** An `inputMode` that is, or could be, `decimal`: the rule cannot see what a dynamic one holds. */
function decimalMode(value) {
  const expression = value?.type === 'JSXExpressionContainer' ? value.expression : value;
  if (!expression) return false;
  const text = literalText(expression);
  return text === undefined ? true : text === 'decimal';
}

/** A kit amount panel, under its own name or an alias; a local component of the same name is not one. */
function isAmountWrapper(node, context) {
  const name = node.name.type === 'JSXIdentifier' ? node.name.name : '';
  return Boolean(name) && importedFrom(node, name, context, wrapperModule, amountWrappers);
}

/** Whether this element is an amount field: its own `inputMode`, a kit wrapper's default, or a spread one. */
function isDecimalField(node, context) {
  if (isAmountWrapper(node, context)) return true;
  const own = node.attributes.find((attr) => attr.type === 'JSXAttribute' && attr.name.name === 'inputMode');
  if (own) return decimalMode(own.value);
  return node.attributes.some((attr) => attr.type === 'JSXSpreadAttribute' && reaches(attr.argument, context, givesDecimalMode));
}

/**
 * Whether an amount field reads its text through a shared comma reader, in a handler or
 * through a spread, with no plain `onChange` or `onInput` after it to replace it.
 */
function readsCommaDecimal(node, context) {
  let readerAt = -1;
  let replacedAt = -1;
  node.attributes.forEach((attr, index) => {
    if (attr.type === 'JSXSpreadAttribute') {
      if (reaches(attr.argument, context, isReader)) readerAt = index;
      return;
    }
    const handler = attr.name?.name;
    if (typeof handler !== 'string' || !handler.startsWith('on')) return;
    if (reaches(attr.value, context, isReader)) readerAt = index;
    else if (writeHandlers.has(handler)) replacedAt = index;
  });
  return readerAt >= 0 && replacedAt < readerAt;
}

/** The function a default argument belongs to, by name. */
function enclosingName(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'FunctionDeclaration' || parent.type === 'FunctionExpression') return parent.id?.name ?? parent.parent?.id?.name ?? '';
    if (parent.type === 'ArrowFunctionExpression') return parent.parent?.id?.name ?? '';
  }
  return '';
}

/** Existing screens may migrate gradually; new screens cannot start another control system. */
export const sharedControls = {
  meta: {
    type: 'problem', schema: [],
    messages: {
      native: 'Use the shared Button/IconButton, Checkbox, TextField/TextArea or SelectField. Existing native-control counts may only decrease; specialized adapters require a documented exception.',
      style: 'Shared controls own geometry and focus. Use a size/variant and a layout class instead of inline styles.',
      disclosure: 'Use DisclosureButton for an expandable chevron control; it owns glyph size, inset and expansion direction.',
      boundary: 'UI primitives must not import feature, data or transaction logic. Pass presentation props and callbacks.',
      decimal: 'An amount field must read the comma a comma keypad types as the decimal mark: spread decimalFieldProps(apply), or pass the text through decimalText. Without it `0,1` is refused or read as 1.',
      wrapper: 'A control that defaults inputMode to decimal is an amount field. Add its name to amountWrappers in scripts/eslint/shared-controls.mjs, so every call site is checked for the shared comma reader.',
    },
  },
  create(context) {
    const file = relative(context.cwd, context.filename).replaceAll('\\', '/');
    const native = [];
    const example = /\.example(\.[\w-]+)*\.tsx$/.test(file);
    const inPrimitive = primitives.test(file);
    const { controlNames, buttons, chevrons } = importedControls(context.sourceCode.ast.body);
    return {
      JSXOpeningElement(node) {
        const name = node.name.type === 'JSXIdentifier' ? node.name.name : null;
        // A UI primitive cannot import `lib/`, so its own fields are checked by `AssignmentPattern` and its call sites here.
        if (!example && !inPrimitive && isDecimalField(node, context) && !readsCommaDecimal(node, context)) context.report({ node, messageId: 'decimal' });
        if (!inPrimitive && isDisclosureChevron(node, buttons, chevrons)) context.report({ node, messageId: 'disclosure' });
        // Select migration is complete; a legacy allowance cannot reintroduce browser arrows.
        if (name === 'select' && !inPrimitive) { context.report({ node, messageId: 'native' }); return; }
        if (nativeControls.has(name) && !inPrimitive) {
          // The grid library owns this drag adapter's hit geometry and ref contract.
          const resize = file.endsWith('/workspace/WorkspaceLayout.tsx') && node.attributes.some(attr => attr.name?.name === 'data-grid-resize');
          if (!resize) native.push(node);
        }
        if (controlNames.has(name)) {
          const style = node.attributes.find(attr => attr.name?.name === 'style');
          if (style) context.report({ node: style, messageId: 'style' });
        }
      },
      AssignmentPattern(node) {
        if (!inPrimitive || node.left.type !== 'Identifier' || node.left.name !== 'inputMode') return;
        if (literalText(node.right) === 'decimal' && !amountWrappers.has(enclosingName(node))) context.report({ node, messageId: 'wrapper' });
      },
      ImportDeclaration(node) {
        if (!inPrimitive) return;
        if (/^apps\/web\/src\/(modules|lib|components\/(?:social|launchpad))(?:\/|$)/.test(importTarget(node.source.value, context))) {
          context.report({ node, messageId: 'boundary' });
        }
      },
      'Program:exit'() {
        const allowance = legacy[file] ?? 0;
        for (const node of native.slice(allowance)) context.report({ node, messageId: 'native' });
      },
    };
  },
};
