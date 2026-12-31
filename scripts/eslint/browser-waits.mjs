import { relative } from 'node:path';
import legacy from './watched-ref-legacy.json' with { type: 'json' };

const isHook = (node) => /^use[A-Z]/.test(node.id?.name ?? node.parent?.id?.name ?? '');

function owner(node) {
  let found = node.parent;
  while (found && !(/Function/.test(found.type) && (isHook(found) || /^[A-Z]/.test(found.id?.name ?? '')))) found = found.parent;
  return found;
}

/** `ref.current`, written in place or kept in a constant first. */
function isCurrent(node, scope) {
  if (node?.type === 'TSNonNullExpression') return isCurrent(node.expression, scope);
  if (node?.type !== 'Identifier') return node?.property?.name === 'current';
  while (scope && !scope.set.has(node.name)) scope = scope.upper;
  const from = scope?.set.get(node.name).defs[0]?.node;
  return from?.type === 'VariableDeclarator' && from.id.type === 'Identifier' && from.init?.type !== 'Identifier' && isCurrent(from.init, scope);
}

/** The hook is given its element: its caller may draw it later. */
export const watchedRef = {
  meta: {
    type: 'problem', schema: [],
    messages: { late: 'Keep the element in state and return its setter as the ref, so the hook starts when the element is drawn.' },
  },
  create(context) {
    let left = legacy[relative(context.cwd, context.filename).replaceAll('\\', '/')] ?? 0;
    return {
      'CallExpression[callee.property.name="observe"]'(node) {
        const hook = owner(node);
        if (hook && isHook(hook) && isCurrent(node.arguments[0], context.sourceCode.getScope(node)) && --left < 0) context.report({ node, messageId: 'late' });
      },
    };
  },
};

/** A provider is given its chain id and told that it stays: `new BrowserProvider(wallet, chain, { staticNetwork: true })`. */
export const knownNetwork = {
  meta: {
    type: 'problem', schema: [],
    messages: { network: 'Give the provider its chain id, then `{ staticNetwork: true }`.' },
  },
  create(context) {
    return {
      NewExpression(node) {
        const [, chain, options] = node.arguments;
        if (!/^(Browser|JsonRpc|WebSocket)Provider$/.test(node.callee.name ?? node.callee.property?.name)) return;
        const hasChain = chain && chain.name !== 'undefined' && chain.value !== null && chain.operator !== 'void' && chain.type !== 'SpreadElement';
        // A later spread or computed key could override an earlier staticNetwork setting.
        const setting = options?.type === 'ObjectExpression' && options.properties.findLast((property) =>
          property.type === 'SpreadElement' || property.computed || (property.key.name ?? property.key.value) === 'staticNetwork');
        if (!hasChain || !setting || setting.computed || setting.value?.value !== true) context.report({ node, messageId: 'network' });
      },
    };
  },
};

/** `AbortSignal.any` is missing in Safari 16.4 to 17.3, which we support, and there the call throws before anything is asked or sent. */
export const olderSafari = {
  meta: {
    type: 'problem', schema: [],
    messages: { any: 'Use anyAbort (apps/web/src/lib/any-abort.ts): Safari before 17.4 has no AbortSignal.any.' },
  },
  create(context) {
    return {
      'MemberExpression[object.name="AbortSignal"]'(node) {
        if ((node.property.name ?? node.property.value) === 'any') context.report({ node, messageId: 'any' });
      },
    };
  },
};
