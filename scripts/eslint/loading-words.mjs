/**
 * A read on its way is drawn as a skeleton in the shape of what replaces it, never written
 * ("Loading trades…", "Checking…"). The same words stay as the spoken name of a wait: a label
 * attribute, a skeleton's `label`, or text in an element that is always sr-only.
 */
const verbs = 'Loading|Fetching|Checking|Searching|Finding|Getting|Reading|Looking|Refreshing|Restoring';
// In a string the ellipsis tells a wait from a sentence. An error that is being retried ("Couldn’t get
// a price. Checking again…") starts with the error, so it passes.
const wait = new RegExp(`^\\s*(?:${verbs})\\b[^.]*(?:…|\\.\\.\\.)\\s*$`, 'i');
// What an element shows needs no ellipsis: the verb alone, or "Loading trades" with no second sentence after it.
// "Checking balance" is short; "Checking this box means you accept the terms" is a sentence.
const drawnWait = new RegExp(`${wait.source}|^\\s*(?:${verbs})\\s*$|^\\s*(?:Loading|Fetching)\\b[^.]*\\.?\\s*$|^\\s*(?:Checking|Refreshing|Restoring)(?:\\s+[^\\s.]+){1,4}\\.?\\s*$`, 'i');
const ended = /\b(?:failed|stopped|paused)\b/i;
const spokenLabel = /^(?:Skeleton\w*|PendingPanel|PendingStatus|LoadingIndicator|SpinnerRow)$/;
const spokenClass = /(?:^|[\s.])(?:sr|sr-only|srOnly|vh)$/;

const propName = ({ name }) => name.type === 'JSXIdentifier' ? name.name : `${name.namespace.name}:${name.name.name}`;

function isSpokenProp(attribute, source) {
  const name = propName(attribute);
  if (name.startsWith('aria-') || name === 'loadingLabel') return true;
  const part = source.getText(attribute.parent.name);
  // The step of a press stands beside the ring on its button.
  if (part === 'MainAction') return name === 'working' || name === 'waiting';
  return name === 'label' && spokenLabel.test(part);
}

/** `"sr-only"`, `styles.srOnly`, or either as a plain argument of `clsx()`. A class that depends on something may leave the text in sight. */
function isHiddenClass(value, source) {
  switch (value?.type) {
    case 'Literal': return String(value.value).split(/\s+/).some((name) => spokenClass.test(name));
    case 'MemberExpression': return spokenClass.test(source.getText(value));
    case 'JSXExpressionContainer': return isHiddenClass(value.expression, source);
    case 'CallExpression': return value.arguments.some((argument) => isHiddenClass(argument, source));
    default: return false;
  }
}

function isSpokenElement({ openingElement }, source) {
  if (source.getText(openingElement.name) === 'SkeletonText') return true;
  return openingElement.attributes.some((attr) => attr.type === 'JSXAttribute' && attr.name.name === 'className' && isHiddenClass(attr.value, source));
}

function isSpoken(node, source) {
  for (let parent = node; parent; { parent } = parent) {
    // The nearest prop decides: `label` is spoken only on a part that speaks it.
    if (parent.type === 'JSXAttribute') return isSpokenProp(parent, source);
    if (parent.type === 'JSXElement' && isSpokenElement(parent, source)) return true;
    if (/Function/.test(parent.type)) return false;
  }
  return false;
}

/** The braces a string is shown through: `<p>{busy ? "Loading" : value}</p>`. Null for a string that is not an element's text. */
function shownThrough(node) {
  let { parent } = node;
  while (parent.type === 'ConditionalExpression' || parent.type === 'LogicalExpression') ({ parent } = parent);
  return parent.type === 'JSXExpressionContainer' && /^JSX(?:Element|Fragment)$/.test(parent.parent.type) ? parent : null;
}

/** Braces that show no words of their own: a comment, or `{busy && <Spinner />}`. */
function isWordless({ type, right }) {
  return type === 'JSXEmptyExpression' || type === 'JSXElement' || (type === 'LogicalExpression' && right.type === 'JSXElement');
}

/** An element's words as one line, with an x where a value goes: "Checking x…". `braces` reads as `text`, for one branch of what it shows. */
function lineOf({ children }, nested, braces, text) {
  return children.map((child) => {
    if (child === braces) return text;
    if (child.type === 'JSXText') return child.value;
    if (child.type === 'JSXElement') return nested(child);
    return child.type === 'JSXExpressionContainer' && !isWordless(child.expression) ? 'x' : '';
  }).join('').replace(/\s+/g, ' ');
}

export const loadingWords = {
  meta: {
    type: 'problem', schema: [],
    messages: { words: 'Draw a pending read as a skeleton (SkeletonRows, SkeletonText, SkeletonLine) in the shape of what replaces it, or put the ring on its button (KitButton `loading`). Words like "Loading…" are only for a screen reader.' },
  },
  create(context) {
    const { sourceCode } = context;
    const check = (node, text, pattern) => {
      if (pattern.test(text) && !isSpoken(node, sourceCode)) context.report({ node, messageId: 'words' });
    };
    // The parts inside an element can finish its line ("Loading <b>trades…</b>", "Loading <b>failed</b>") or stand beside it.
    const wordsOf = (child) => isSpokenElement(child, sourceCode) ? '' : lineOf(child, wordsOf);
    const checkLine = (node, element, braces, text) => {
      const line = lineOf(element, wordsOf, braces, text);
      if (ended.test(line)) return;
      check(node, drawnWait.test(line) ? line : lineOf(element, () => '', braces, text), drawnWait);
    };
    const checkString = (node, text) => {
      const braces = shownThrough(node);
      if (braces) checkLine(node, braces.parent, braces, text);
      else check(node, text, wait);
    };
    // An element with no words of its own leaves the report to the one inside it.
    const checkElement = (node) => {
      if (node.children.some((child) => child.type === 'JSXText' && child.value.trim())) checkLine(node, node);
    };
    return {
      Literal(node) { if (typeof node.value === 'string') checkString(node, node.value); },
      TemplateLiteral(node) { checkString(node, node.quasis.map(({ value }) => value.cooked ?? '').join('x')); },
      JSXElement: checkElement,
      JSXFragment: checkElement,
    };
  },
};
