import { posix as path } from 'node:path';
import colors from 'color-name';
import postcss from 'postcss';
import ts from 'typescript';

const ui = 'apps/web/src/components/blast-ui/';
const kit = ui + 'kit/';
export const themeFiles = [ui + 'blast-ui.css', kit + 'kit.css'];

export function themeProperties(sources) {
  const tokens = new Set();
  for (const source of sources) {
    postcss.parse(source).walkDecls(/^--/, decl => {
      if (decl.parent.selector === ':root' || /\[data-blast-ui\]\)?(?::not\([^)]+\)|\[data-theme[^\]]+\])?$/.test(decl.parent.selector)) tokens.add(decl.prop);
    });
  }
  return tokens;
}

const palette = 'Use a semantic color or tint from blast-ui.css.';
const variant = 'Use a kit variant instead of restyling the control.';
const theme = 'Define theme values and modes only in blast-ui.css.';
const control = 'Use a shared component from blast-ui/kit.';
const rawColor = /#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})\b|\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color(?:-mix)?|light-dark|device-cmyk)\(/i;
const appearance = /color|background|border|shadow|outline|fill|stroke|gradient|decoration|caret|filter/i;
const kitClass = /(?:^|\s|\.)(?:btn(?:-[\w-]+)?|k-(?:btn|field|sw|switch|seg|check|ib|ico-btn|ibtn|qbuy|chip|sheet|dialog|tooltip|popover))(?=\s|$|[.:)])/;
const role = /^(?:button|switch|checkbox|radio|textbox|combobox|tab|tablist|slider|spinbutton|searchbox)$/;
const radiusMessage = 'Use a shared --rd-* corner, circle or pill.';
const sharedRadius = /^(?:0|50%|62\.4375rem|var\(--rd-[\w-]+\))$/;
const native = /^(?:button|input|textarea|select|dialog|summary)$/;
const typeSizes = new Set([12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 28, 32, 36, 40, 48]);
const typeWeights = new Set(['400', '500', '550', '600', '650', '700']);
const sizeMessage = 'Use a size from the type scale: ' + [...typeSizes].join(' ') + ' px. Nothing under 12.';
const pressMessage = 'Press a control to scale(.97), a full-width row or card to .99 and a bare glyph to .94.';
const weightMessage = 'Use a weight from the type scale: ' + [...typeWeights].join(' ') + '.';

function hasColor(value, prop) {
  const clean = value.replace(/url\([^)]*\)/gi, '');
  return rawColor.test(clean) || (appearance.test(prop) || prop.startsWith('--')) &&
    clean.split(/[\s,()]+/).some(word => Object.hasOwn(colors, word.toLowerCase()));
}

/** The sizes and weight a declaration sets. A fluid size (`clamp()`, `max()`) must start and end on the scale too. */
function typeIssues(prop, value) {
  if (!/^font(?:-size|-weight)?$/.test(prop)) return [];
  const clean = value.replace(/\s*!important$/, '').trim();
  const weight = prop === 'font-size' ? null : /^(?:(?:italic|normal)\s+)?(\d+|bold(?:er)?|lighter)(?=\s|$)/.exec(clean)?.[1];
  // In the shorthand, the size ends at the line height or the family.
  const size = prop === 'font' ? /(?:clamp|max|min|calc)\((?:[^()]|\([^()]*\))*\)|[\d.]+(?:px|rem)\b/.exec(clean)?.[0] : prop === 'font-size' ? clean : '';
  const steps = [...(size ?? '').matchAll(/(?<![\w.-])([\d.]+)(px|rem)\b/g)].map(([, amount, unit]) => Math.round(amount * (unit === 'rem' ? 16 : 1) * 100) / 100);
  return [
    ...(steps.some(step => step && !typeSizes.has(step)) ? [sizeMessage] : []),
    ...(weight && !typeWeights.has(weight) ? [weightMessage] : []),
  ];
}

function cssIssues(file, code, tokens, report) {
  if (themeFiles.includes(file)) return;
  const sheet = postcss.parse(code, { from: file });
  sheet.walkAtRules('media', at => {
    if (/prefers-color-scheme/i.test(at.params)) report(at.source.start.line, theme, at.params);
  });
  sheet.walkRules(rule => {
    if (/\[data-theme\b/.test(rule.selector)) report(rule.source.start.line, theme, rule.selector);
  });
  sheet.walkDecls(decl => {
    const { prop, value } = decl;
    const selector = decl.parent.selector ?? '';
    const flag = message => report(decl.source.start.line, message, selector + ' ' + prop + ': ' + value);
    if (tokens.has(prop) || prop === 'color-scheme') flag(theme);
    if (hasColor(value, prop)) flag(palette);
    if (!file.startsWith(kit) && (kitClass.test(selector) || /\[data-ui-(?:input|button|switch|field|select)\b/.test(selector))
      && (appearance.test(prop) || /^(?:font.*|padding.*|opacity|height|min-height|block-size|--.*)$/.test(prop))) flag(variant);
    if (/^(?:box-shadow|text-shadow|font-family)$/.test(prop) && !/^(?:inherit|none|var\()/.test(value) && !value.includes('var(--')) {
      flag('Choose a shared shadow or font token.');
    }
    if (/^border.*radius$/.test(prop) && !sharedRadius.test(value)) flag(radiusMessage);
    for (const message of typeIssues(prop, value)) flag(message);
    if (prop === 'transform' && /:active/.test(selector) && [...value.matchAll(/scale\(([\d.]+)\)/g)].some(([, size]) => ![.94, .97, .99].includes(Number(size)))) flag(pressMessage);
  });
}

function restricted(file, specifier) {
  const target = specifier.startsWith('.') ? path.join(path.dirname(file), specifier) :
    path.normalize(specifier.replace(/^#web\//, 'apps/web/src/'));
  return /^@(?:base-ui\/react|radix-ui\/react-)/.test(target) ||
    target.startsWith(ui) && /^(?:Button|ButtonBase|TextField|Checkbox|Segmented|Sheet|Popover|Tooltip|kit\/ActionButton|Controls\.module\.css)(?:\.[jt]sx?)?$/.test(target.slice(ui.length));
}

function jsIssues(file, code, tokens, report) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const internal = (file.startsWith(kit) && !file.includes('.example.')) ||
    file === ui + 'Button.tsx' || file === ui + 'ButtonBase.tsx';
  const imports = new Set();
  const flag = (node, message, value) => report(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, message, value);

  function recordImport(node) {
    if (!node.moduleSpecifier || !restricted(file, node.moduleSpecifier.text)) return;
    const target = node.moduleSpecifier.text;
    flag(node, control, target);
    const clause = node.importClause;
    if (clause?.name) imports.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) imports.add(bindings.name.text);
    else for (const binding of bindings?.elements ?? []) {
      imports.add(binding.name.text);
      flag(binding, control, target + ' / ' + (binding.propertyName ?? binding.name).text);
    }
  }

  function recordBinding(name) {
    if (ts.isIdentifier(name)) imports.add(name.text);
    else for (const element of name.elements) {
      if (ts.isBindingElement(element)) recordBinding(element.name);
    }
  }

  function bindingRoot(value) {
    while (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value) ||
           ts.isAwaitExpression(value) || ts.isAsExpression(value) || ts.isParenthesizedExpression(value)) {
      value = value.expression;
    }
    return value;
  }

  function restrictedInitializer(initializer) {
    const value = bindingRoot(initializer);
    if (!ts.isCallExpression(value)) return false;
    const arg = value.arguments[0];
    return arg && ts.isStringLiteralLike(arg) && ['require', 'import'].includes(value.expression.getText(source).split('.').at(-1)) &&
      restricted(file, arg.text);
  }

  function checkElement(node, arg) {
    if (ts.isStringLiteralLike(arg)) {
      if (native.test(arg.text)) flag(node, control, arg.text);
    } else if (imports.has(bindingRoot(arg).getText(source))) {
      flag(node, control, arg.getText(source));
    }
  }

  function checkCall(node) {
    const callee = node.expression.getText(source).split('.').at(-1);
    const arg = node.arguments[0];
    if (!arg) return;
    if (!internal && callee === 'createElement') checkElement(node, arg);
    if (!ts.isStringLiteralLike(arg)) return;
    if (!internal && restrictedInitializer(node)) flag(node, control, arg.text);
    if (callee === 'setProperty' && tokens.has(arg.text)) flag(node, theme, arg.text);
    if (callee === 'setAttribute' && arg.text === 'data-theme') flag(node, theme, arg.text);
  }

  function checkValue(node) {
    let parent = node.parent;
    while (ts.isConditionalExpression(parent) || ts.isParenthesizedExpression(parent) ||
           ts.isAsExpression(parent) || ts.isJsxExpression(parent) || ts.isBinaryExpression(parent)) {
      parent = parent.parent;
    }
    const name = parent.name?.getText(source).replace(/['"]/g, '') ?? '';
    if (!internal && name === 'role' && role.test(node.text)) flag(node, control, 'role=' + node.text);
    if (!internal && kitClass.test(node.text)) flag(node, variant, node.text);
    if (file === ui + 'artwork-colors.ts' || ['href', 'id', 'htmlFor', 'aria-controls'].includes(name)) return;
    // Keep fragment URLs and copy such as "Order #123" out of the paint check.
    const paint = appearance.test(name) || name.startsWith('--') || /(?:fill|stroke|color|background)\s*[:=]/i.test(node.text);
    const value = paint || /^#[a-f\d]+$/i.test(node.text) ? node.text : node.text.replace(/#[a-f\d]+/gi, '');
    if (hasColor(value, name)) flag(node, palette, node.text);
  }

  function checkRadius(value) {
    if (ts.isConditionalExpression(value)) {
      checkRadius(value.whenTrue);
      checkRadius(value.whenFalse);
      return;
    }
    if (ts.isParenthesizedExpression(value) || ts.isAsExpression(value)) return checkRadius(value.expression);
    const radius = ts.isStringLiteralLike(value) ? value.text : value.getText(source);
    if (!sharedRadius.test(radius)) flag(value, radiusMessage, radius);
  }

  function checkAttribute(node) {
    const name = node.name.text;
    if (name === 'data-theme') flag(node, theme, name);
    if (!internal && /^data-ui-(?:input|button|switch|field|select|variant)$/.test(name)) flag(node, variant, name);
  }

  // Bind names before checking JSX, including imports below their first use.
  function collectBindings(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) recordImport(node);
    if (ts.isVariableDeclaration(node) && node.initializer && restrictedInitializer(node.initializer)) {
      recordBinding(node.name);
    }
    ts.forEachChild(node, collectBindings);
  }
  if (!internal) collectBindings(source);

  function visit(node) {
    if (!internal && (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node))) {
      const tag = node.tagName.getText(source);
      if (native.test(tag) || imports.has(tag.split('.')[0])) flag(node, control, '<' + tag + '>');
    }
    if (ts.isCallExpression(node)) checkCall(node);
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) checkValue(node);
    if (ts.isPropertyAssignment(node)) {
      if (tokens.has(node.name.text)) flag(node, theme, node.name.text);
      if (/^border.*radius$/i.test(node.name.text)) checkRadius(node.initializer);
    }
    if (ts.isJsxAttribute(node)) checkAttribute(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
}

// Match individual occurrences within the same file. Moving lines is free, copying
// one old control or swapping one literal for another is a new violation.
export function newIssues(file, before, after, tokens) {
  const scan = file.endsWith('.css') ? cssIssues : jsIssues;
  const old = new Map();
  const issues = [];
  scan(file, before, tokens, (_line, message, value) => {
    const key = message + value;
    old.set(key, (old.get(key) ?? 0) + 1);
  });
  scan(file, after, tokens, (line, message, value) => {
    const key = message + value;
    if (old.get(key)) old.set(key, old.get(key) - 1);
    else issues.push({ line, message, value });
  });
  return issues;
}
