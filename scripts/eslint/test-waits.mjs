const isWait = (node) => (node.callee.name ?? node.callee.property?.name) === 'waitFor';

/** `client.isFetching() === 0`, alone or with `client.isMutating() === 0`: it asks the cache and nothing else. */
function asksOnlyTheCache(node) {
  if (node?.type === 'LogicalExpression') return [node.left, node.right].every((side) => side.type === 'Literal' || asksOnlyTheCache(side));
  return node?.type === 'BinaryExpression' && node.operator === '===' && node.right.type === 'Literal' && node.right.value === 0
    && ['isFetching', 'isMutating'].includes(node.left.callee?.property?.name);
}

/** What a callback answers, written as `() => x` or `() => { return x; }`. */
const answerOf = ({ body } = {}) => body?.type === 'BlockStatement' ? body.body.length === 1 && body.body[0].argument : body;

/** An idle cache says nothing of the screen: React draws the answer on a later turn. `settleQueries` waits for both. */
export const screenWait = {
  meta: {
    type: 'problem', schema: [],
    messages: { cache: 'Wait for what the screen shows, or `await act(async () => settleQueries(client))`: the cache is idle before React draws its answer.' },
  },
  create: (context) => ({
    CallExpression(node) {
      if (isWait(node) && asksOnlyTheCache(answerOf(node.arguments[0]))) context.report({ node, messageId: 'cache' });
    },
  }),
};

const isAllButTheLast = (node) => node?.type === 'CallExpression' && node.callee.property?.name === 'slice'
  && node.arguments[0]?.value === 0 && node.arguments[1]?.operator === '-' && node.arguments[1].argument?.value === 1;
const LAST_LETTER = /\bendsWith\(|\bat\(-1\)|\bslice\(-1\)|\.length - 1\]/;
const isOneLetter = ({ value }) => typeof value === 'string' && value.length === 1;

/** The last letter of an encoded text can hold unused bits, so another one there can say the same. */
export const editInTheMiddle = {
  meta: {
    type: 'problem', schema: [],
    messages: { last: 'Change a letter in the middle: another last letter can stand for the same bytes.' },
  },
  create(context) {
    const picksByLastLetter = (node) => node?.type === 'ConditionalExpression' && isOneLetter(node.consequent) && isOneLetter(node.alternate)
      && LAST_LETTER.test(context.sourceCode.getText(node.test));
    const check = (node, parts) => {
      if (parts.some((part, at) => isAllButTheLast(part) && picksByLastLetter(parts[at + 1]))) context.report({ node, messageId: 'last' });
    };
    return {
      // The text between two parts is a part of its own, so only neighbours count.
      TemplateLiteral: (node) => check(node, node.expressions.flatMap((part, at) => at && node.quasis[at].value.raw ? [null, part] : [part])),
      'BinaryExpression[operator="+"]': (node) => check(node, [node.left, node.right]),
    };
  },
};
