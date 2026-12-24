import { relative } from 'node:path';
import legacy from './shared-patterns-legacy.json' with { type: 'json' };

const primitive = /^apps\/web\/src\/components\/blast-ui\//;
// The 16px disclosure chevron ("m6 9 6 6 6-6") belongs to ControlChevron, DisclosureButton and SelectField.
const chevronPath = /^\s*m\s*6\s+(?:9\s*6\s+6\s*6\s*-6|15\s+6\s*-6\s+6\s+6)\s*$/i;
// A 24-unit box is an icon: Icons.tsx draws every one, once. The ledger's `icon` counts are drawings that are not icons (a stage, a seal, a spinner).
const iconBox = /^\s*0[\s,]+0[\s,]+24[\s,]+24\s*$/;
const iconSource = 'apps/web/src/components/blast-ui/Icons.tsx';
const verticalChevrons = new Set(['ControlChevron', 'ChevronUpIcon', 'ChevronDownIcon']);

function inDisclosure(node) {
  for (let parent = node.parent.parent; parent; parent = parent.parent) {
    if (parent.type !== 'JSXElement') continue;
    const { name, attributes } = parent.openingElement;
    const tag = name.type === 'JSXIdentifier' ? name.name : '';
    if (tag === 'summary' || tag.endsWith('Trigger')) return true;
    if (attributes.some(attr => attr.name?.name === 'aria-expanded'
      || (attr.name?.name === 'aria-haspopup' && String(attr.value?.value ?? attr.value?.expression?.value) !== 'false'))) return true;
    if (tag === 'button' || tag.endsWith('Button') || tag === 'ButtonBase') return false;
  }
  return false;
}

function classTokens(attr) {
  const value = attr.value;
  if (!value) return [];
  if (value.type === 'Literal' && typeof value.value === 'string') return value.value.split(/\s+/);
  if (value.type !== 'JSXExpressionContainer') return [];
  const strings = [];
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'Literal' && typeof node.value === 'string') strings.push(node.value);
    if (node.type === 'TemplateElement') strings.push(node.value.cooked ?? '');
    for (const key of Object.keys(node)) if (key !== 'parent') {
      const child = node[key];
      if (Array.isArray(child)) child.forEach(visit); else if (child && typeof child.type === 'string') visit(child);
    }
  };
  visit(value.expression);
  return strings.flatMap((text) => text.split(/\s+/));
}

/** Design-system rule 30: beside a TransactionForm, a paragraph is the free text the form has no place for. */
function freeTextCheck(context) {
  const paragraphs = [];
  let transaction = false;
  // The form by the name it has here: `import { TransactionForm as Form }`, or `Kit.TransactionForm`.
  const names = new Set(['TransactionForm']);
  for (const statement of context.sourceCode.ast.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    for (const { imported, local } of statement.specifiers) if (imported?.name === 'TransactionForm') names.add(local.name);
  }
  return {
    JSXOpeningElement(node) {
      if (node.name.name === 'p') paragraphs.push(node);
      if (names.has(node.name.name) || node.name.property?.name === 'TransactionForm') transaction = true;
    },
    'Program:exit'() {
      if (transaction) for (const node of paragraphs) context.report({ node, messageId: 'formText' });
    },
  };
}

/** Page-level parts have one owner; new screens cannot start another tab, empty-state or chevron system. */
export const sharedPatterns = {
  meta: {
    type: 'problem', schema: [],
    messages: {
      formText: 'A transaction form has no free text. Make it a row in `facts`, the reason in `action.block`, or the `error` of TransactionForm.',
      seg: 'Use Seg, SegTabs or SegLinks from blast-ui/kit/Seg.tsx instead of hand-built `.k-seg` markup.',
      empty: 'Use EmptyState from blast-ui instead of the `.empty` class.',
      chevron: 'Use DisclosureButton or SelectField: the shared trigger owns the dropdown chevron.',
      chevronAction: 'Reserve vertical chevrons for disclosures and pickers. Use AlertCircleIcon for missing fields or a plain label for an action.',
      icon: 'Import the icon from blast-ui/Icons.tsx, or draw it there: one picture per meaning, in the middle of its box.',
      tablist: 'Use SegTabs or UnderlineTabs: a hand-built tablist repeats the track, thumb and keyboard model.',
    },
  },
  create(context) {
    const file = relative(context.cwd, context.filename).replaceAll('\\', '/');
    const freeText = freeTextCheck(context);
    const found = [];
    const reportFound = () => {
      const allowance = legacy[file] ?? {};
      const seen = {};
      for (const item of found) {
        seen[item.messageId] = (seen[item.messageId] ?? 0) + 1;
        if (seen[item.messageId] > (allowance[item.messageId] ?? 0)) context.report(item);
      }
    };
    const icons = file === iconSource ? {} : {
      [':matches(JSXAttribute[name.name="viewBox"], Property[key.name="viewBox"])'](node) {
        const value = node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value;
        const text = value?.type === 'TemplateLiteral' ? value.quasis[0].value.cooked : value?.value;
        if (iconBox.test(text)) found.push({ node, messageId: 'icon' });
      },
    };
    if (primitive.test(file)) return {
      ...icons,
      JSXOpeningElement: freeText.JSXOpeningElement,
      'Program:exit'() {
        freeText['Program:exit']();
        reportFound();
      },
    };
    const chevrons = new Set(verticalChevrons);
    for (const statement of context.sourceCode.ast.body) {
      if (statement.type !== 'ImportDeclaration') continue;
      for (const { imported, local } of statement.specifiers) {
        if (verticalChevrons.has(imported?.name)) chevrons.add(local.name);
      }
    }
    return {
      ...icons,
      JSXOpeningElement(node) {
        freeText.JSXOpeningElement(node);
        if (chevrons.has(node.name.name) && !inDisclosure(node)) context.report({ node, messageId: 'chevronAction' });
      },
      JSXAttribute(node) {
        const name = node.name?.name;
        if (name === 'className') {
          const tokens = classTokens(node);
          if (tokens.includes('k-seg') || tokens.includes('k-thumb')) found.push({ node, messageId: 'seg' });
          if (tokens.includes('empty')) found.push({ node, messageId: 'empty' });
        }
        if (name === 'd' && node.value?.type === 'Literal' && chevronPath.test(String(node.value.value))) found.push({ node, messageId: 'chevron' });
        if (name === 'role' && node.value?.type === 'Literal' && node.value.value === 'tablist') found.push({ node, messageId: 'tablist' });
      },
      'Program:exit'() {
        freeText['Program:exit']();
        reportFound();
      },
    };
  },
};
