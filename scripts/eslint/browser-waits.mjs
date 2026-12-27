import { relative } from 'node:path';

/** Hooks whose element is always drawn with them. The list only shrinks: hand the element over with a callback ref instead. */
const ALWAYS_DRAWN = new Set([
  'apps/web/src/components/blast-ui/blocks/leaderboard/trades.tsx',
  'apps/web/src/components/launchpad/chart/use-chart-overview.ts',
]);

const isHook = (node) => /^use[A-Z]/.test(node.id?.name ?? node.parent?.id?.name ?? '');

function owner(node) {
  let found = node.parent;
  while (found && !(/Function/.test(found.type) && (isHook(found) || /^[A-Z]/.test(found.id?.name ?? '')))) found = found.parent;
  return found;
}

/** A hook cannot know when its caller draws the element: an effect that reads `ref.current` may run before, and never again. */
export const watchedRef = {
  meta: {
    type: 'problem', schema: [],
    messages: { late: 'Keep the element in state and return its setter as the ref. An effect that reads `ref.current` misses an element drawn later.' },
  },
  create(context) {
    if (ALWAYS_DRAWN.has(relative(context.cwd, context.filename).replaceAll('\\', '/'))) return {};
    return {
      'CallExpression[callee.property.name="observe"]'(node) {
        const target = node.arguments[0]?.type === 'TSNonNullExpression' ? node.arguments[0].expression : node.arguments[0];
        if (target?.property?.name !== 'current') return;
        const hook = owner(node);
        if (hook && isHook(hook)) context.report({ node, messageId: 'late' });
      },
    };
  },
};

/** ethers asks an unanswered network for its chain every second until someone stops it. */
export const knownNetwork = {
  meta: {
    type: 'problem', schema: [],
    messages: { network: 'Give the provider its chain id and `{ staticNetwork: true }`, or it keeps asking for the chain after the person has left.' },
  },
  create(context) {
    return {
      'NewExpression[callee.name=/^(Browser|JsonRpc|WebSocket)Provider$/]'(node) {
        const given = node.arguments.some((argument) => argument.type === 'ObjectExpression'
          && argument.properties.some(({ key, value }) => key?.name === 'staticNetwork' && value.value !== false));
        if (!given) context.report({ node, messageId: 'network' });
      },
    };
  },
};
