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
const kitClass = /(?:^|\s|\.)(?:btn(?:-[\w-]*)?|icon-btn|k-(?:btn|field|sw|switch|seg|check|ib|ico-btn|ibtn|qbuy|chip|sheet|dialog|tooltip|popover))(?=\s|$|[.:)])/;
const role = /^(?:button|switch|checkbox|radio|textbox|combobox|tab|tablist|slider|spinbutton|searchbox)$/;
const fieldMessage = 'A field draws its own box: use FieldInput, FieldBox, TextArea or SelectField from blast-ui/kit.';
const mainMessage = 'A main button says why it is off: use MainAction from blast-ui/kit.';
const radiusMessage = 'Use a shared --rd-* corner, circle or pill.';
const sharedRadius = /^(?:0|50%|62\.4375rem|var\(--rd-[\w-]+\))$/;
const native = /^(?:button|input|textarea|select|dialog|summary)$/;
const typeSizes = new Set([12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 28, 32, 36, 40, 48]);
const typeWeights = new Set(['400', '500', '550', '600', '650', '700']);
const sizeMessage = 'Use a size from the type scale: ' + [...typeSizes].join(' ') + ' px. Nothing under 12.';
const pressMessage = 'Press a control to scale(.97), a full-width row or card to .99 and a bare glyph to .94.';
const widthMessage = 'The shell sets how wide a page is: leave the page at its reading width, or name it a board in blast-ui.css.';
/** The pages outside the app shell share this frame: it takes the same reading width. */
const pageFrame = /\/PublicPage\.module\.css$/;
const weightMessage = 'Use a weight from the type scale: ' + [...typeWeights].join(' ') + '.';

function hasColor(value, prop) {
  const clean = value.replace(/url\([^)]*\)/gi, '');
  return rawColor.test(clean) || (appearance.test(prop) || prop.startsWith('--')) &&
    clean.split(/[\s,()]+/).some(word => Object.hasOwn(colors, word.toLowerCase()));
}

const fontStyle = /^(?:normal|italic|oblique|small-caps|(?:ultra-|extra-|semi-)?(?:condensed|expanded))$/i;
const fontWeight = /^(?:\d+|bold(?:er)?|lighter)$/i;
const absoluteLength = /^([\d.]+)(px|rem|pt|pc|in|cm|mm|q)$/i;
const sizeWord = /^(?:(?:xx?|xxx)-)?(?:small|large)$|^medium$/i;
/** A word of the `font` shorthand that is its size: a length, a named size, or a function with a length in it. */
const isSize = word => sizeWord.test(word) || /^[\d.]+(?:[a-z]+|%)$/i.test(word) || /^(?:clamp|min|max|calc)\(.*\d(?:[a-z]|%)/is.test(word);
const beforeSlash = word => postcss.list.split(word, ['/'])[0] ?? '';

/**
 * The fixed sizes in px that a font size can be: itself, both ends of a `clamp()`, each length in a `min()` or
 * `max()`. NaN for one that hides its step (`11pt`, `small`, a sum of fixed lengths: write the step). A size that follows its
 * surroundings (`em`, `%`, a variable, a sum with `vw` in it) has none.
 */
function fixedSizes(size) {
  const call = /^(clamp|min|max|calc)\((.*)\)$/is.exec(size);
  if (!call) {
    if (sizeWord.test(size)) return [NaN];
    const [, amount, unit] = absoluteLength.exec(size) ?? [];
    if (!unit) return [];
    const px = { px: 1, rem: 16 }[unit.toLowerCase()] ?? NaN;
    return [Math.round(amount * px * 100) / 100];
  }
  const parts = postcss.list.comma(call[2]);
  if (call[1].toLowerCase() === 'clamp') return [parts[0], parts.at(-1)].flatMap(fixedSizes);
  if (call[1].toLowerCase() !== 'calc') return parts.flatMap(fixedSizes);
  const terms = call[2].split(/[\s()+*/-]+/).filter(term => term && !/^[\d.]+$/.test(term));
  return terms.every(term => absoluteLength.test(term)) ? [NaN] : [];
}

/** The size and weight a declaration sets, when they are off the scale. */
function typeIssues(prop, value) {
  if (!/^font(?:-size|-weight)?$/.test(prop)) return [];
  const clean = value.replace(/\s*!important$/, '').trim();
  let weight = prop === 'font-weight' ? clean : undefined;
  let size = prop === 'font-size' ? clean : '';
  if (prop === 'font') {
    // Style and weight come first, then the size, which a line height may follow after a slash.
    const words = postcss.list.space(clean);
    size = words.map(beforeSlash).find(isSize) ?? '';
    const lead = words.findIndex(word => word.includes('/') || isSize(word) || !fontStyle.test(word) && !fontWeight.test(word) && !word.startsWith('var('));
    weight = (lead < 0 ? words : words.slice(0, lead)).find(word => fontWeight.test(word));
  }
  return [
    ...(fixedSizes(size).some(step => step !== 0 && !typeSizes.has(step)) ? [sizeMessage] : []),
    ...(weight && fontWeight.test(weight) && !typeWeights.has(weight) ? [weightMessage] : []),
  ];
}

/** The numbers a declaration scales by: in `scale()`, `scaleX()`, `scale3d()` or the `scale` property. A sum or a variable is not read. */
function scalesOf(prop, value) {
  const args = prop === 'scale' ? postcss.list.space(value) : prop === 'transform' ? [...value.matchAll(/scale(?:x|y|3d)?\(([^()]*)\)/gi)].flatMap(([, list]) => list.split(',')) : [];
  return args.map(arg => arg.trim()).filter(arg => /^[+-]?[\d.]+(?:e[+-]?\d+)?%?$/i.test(arg)).map(arg => Math.abs(parseFloat(arg)) / (arg.endsWith('%') ? 100 : 1));
}

/** Whether a rule, or one it is nested in, draws a pressed control. */
function isPressed(rule) {
  return Boolean(rule) && (/:active/.test(rule.selector ?? '') || isPressed(rule.parent));
}

/** Whether a declaration draws a box: a fill, an edge or a ring, and not one that takes it away. */
function drawsBox(prop, value) {
  return /^(?:background(?:-color)?|border(?:-(?:color|width|style))?|box-shadow)$/.test(prop) &&
    !/^(?:none|0(?:px)?(?:\s+none)?|transparent|inherit|unset)$/.test(value.replace(/\s*!important$/, '').trim());
}

/** Whether a declaration caps a box wider than a phone: that is a page, and a page takes its width from the shell. */
function capsPage(prop, value) {
  if (!/^max-(?:width|inline-size)$/.test(prop) && !(/^(?:width|inline-size)$/.test(prop) && /\b(?:min|clamp)\(/.test(value))) return false;
  if (/var\(--(?:home-measure|page-max)\b/.test(value)) return true;
  // `100% - 50rem` leaves room beside the box; it does not cap it.
  return [...value.matchAll(/(?<!-\s*)(?<![\d.])([\d.]+)(px|rem)\b/g)].some(([, amount, unit]) => amount * (unit === 'rem' ? 16 : 1) > 760);
}

/** The element a selector ends on, when it is a field to type in or choose from. */
function typedField(selector) {
  const last = selector.trim().split(/[\s>+~]+(?![^([]*[)\]])/).at(-1) ?? '';
  return /^(?:input|textarea|select)(?![\w-])/.test(last) && !/type=["']?(?:checkbox|radio|range|file|color)/.test(last);
}

/**
 * The rules of a file that draw a field's box by hand: on the field itself, or on a wrapper whose input was made
 * see-through (`.name { background } .name input { background: transparent }`). A range or a checkbox is not a field.
 */
function handMadeFields(sheet) {
  const wrappers = new Set();
  sheet.walkDecls(/^(?:background(?:-color)?|border)$/, decl => {
    if (drawsBox(decl.prop, decl.value)) return;
    for (const selector of postcss.list.comma(decl.parent.selector ?? '')) {
      if (typedField(selector)) wrappers.add(selector.replace(/[\s>]+[^\s>]+$/, '').trim());
    }
  });
  return selector => postcss.list.comma(selector).some(one => typedField(one) || wrappers.has(one.trim()));
}

/** What is wrong with a declaration wherever it stands: a shadow, font, corner, type step or page width of its own. */
function valueIssues(prop, value) {
  const ownShadow = /^(?:box-shadow|text-shadow|font-family)$/.test(prop) && !/^(?:inherit|none|var\()/.test(value) && !value.includes('var(--');
  return [
    ...(ownShadow ? ['Choose a shared shadow or font token.'] : []),
    ...(/^border.*radius$/.test(prop) && !sharedRadius.test(value) ? [radiusMessage] : []),
    ...typeIssues(prop, value),
    ...(capsPage(prop, value) ? [widthMessage] : []),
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
  const isField = file.startsWith(kit) || file.endsWith('blast-ui/Controls.module.css') ? null : handMadeFields(sheet);
  sheet.walkDecls(decl => {
    const { prop, value } = decl;
    const selector = decl.parent.selector ?? '';
    const flag = message => report(decl.source.start.line, message, selector + ' ' + prop + ': ' + value);
    if (tokens.has(prop) || prop === 'color-scheme') flag(theme);
    if (hasColor(value, prop)) flag(palette);
    if (!file.startsWith(kit) && (kitClass.test(selector) || /\[data-ui-(?:input|button|switch|field|select)\b/.test(selector))
      && (appearance.test(prop) || /^(?:font.*|padding.*|opacity|height|min-height|block-size|--.*)$/.test(prop))) flag(variant);
    if (isField && (/var\(--control-field/.test(value) || drawsBox(prop, value) && isField(selector))) flag(fieldMessage);
    for (const message of valueIssues(prop, value)) if (message !== widthMessage || !pageFrame.test(file)) flag(message);
    if (scalesOf(prop, value).some(size => ![.94, .97, .99, 1].includes(size)) && isPressed(decl.parent)) flag(pressMessage);
  });
}

/** The head and foot of an older sheet a file already opens. They wear the kit's look; opening one in a new file still counts. */
const sheetPart = /^Sheet(?:Close|Heading|Cta|Dock)$/;

function restricted(file, specifier) {
  const target = specifier.startsWith('.') ? path.join(path.dirname(file), specifier) :
    path.normalize(specifier.replace(/^#web\//, 'apps/web/src/'));
  return /^@(?:base-ui\/react|radix-ui\/react-)/.test(target) ||
    target.startsWith(ui) && /^(?:ButtonBase|TextField|Checkbox|Sheet|Popover|Tooltip|kit\/ActionButton|Controls\.module\.css)(?:\.[jt]sx?)?$/.test(target.slice(ui.length));
}

function jsIssues(file, code, tokens, report) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const internal = (file.startsWith(kit) && !file.includes('.example.')) ||
    file === ui + 'ButtonBase.tsx';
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
      const name = (binding.propertyName ?? binding.name).text;
      if (sheetPart.test(name)) continue;
      imports.add(binding.name.text);
      flag(binding, control, target + ' / ' + name);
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

  /** A size or weight written in a `style` attribute. A number is px, as React reads it. */
  function checkStyleType(node) {
    const prop = { fontSize: 'font-size', fontWeight: 'font-weight', font: 'font' }[node.name.text];
    if (!prop) return;
    const value = node.initializer;
    const text = ts.isStringLiteralLike(value) ? value.text : ts.isNumericLiteral(value) ? value.text + (prop === 'font-size' ? 'px' : '') : null;
    for (const message of text === null ? [] : typeIssues(prop, text)) flag(value, message, node.name.text + ': ' + text);
  }

  /** The pink 48px button of a form, off without a word: `MainAction` draws the reason on it. */
  function checkMainButton(node) {
    if (node.tagName.getText(source) !== 'KitButton') return;
    const props = new Map(node.attributes.properties.filter(ts.isJsxAttribute).map(prop => [prop.name.getText(source), prop.initializer?.getText(source).replace(/[{}'"`\s]/g, '')]));
    if (props.get('variant') !== 'primary' || props.get('size') !== 'xl') return;
    if (['disabled', 'aria-disabled'].some(name => props.has(name) && props.get(name) !== 'false')) flag(node, mainMessage, 'KitButton');
  }

  function checkAttribute(node) {
    const name = node.name.text;
    const style = name === 'style' && node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression : undefined;
    if (style && ts.isObjectLiteralExpression(style)) style.properties.filter(ts.isPropertyAssignment).forEach(checkStyleType);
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
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) checkMainButton(node);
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

/** The messages about a part a page builds itself, or takes from beside the kit. The rest are about colours, corners and type. */
const partMessages = new Set([control, variant, fieldMessage, mainMessage]);

/**
 * Every place in a file that does not use the kit's part, new or old. One part counts once: not again for its import, and a
 * Base UI part (`Popover.Root`, `.Trigger`, `.Popup`) only for its root.
 */
export function kitGaps(file, code, tokens) {
  return newIssues(file, '', code, tokens).filter(({ message, value }) => partMessages.has(message) &&
    !/^(?:#web|@base-ui|\.{1,2})\//.test(value) && !/^<\w+\.(?!Root>)/.test(value) && !/^<\w+Surface>$/.test(value));
}
