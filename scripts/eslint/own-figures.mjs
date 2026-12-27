import { relative } from 'node:path';
import legacy from './own-figures-legacy.json' with { type: 'json' };

/** The files that own how a figure reads. `figures.test.ts` checks that none of them writes an amount as nothing. */
const OWNERS = new Set(['apps/web/src/lib/market-format.ts', 'apps/web/src/components/blast-ui/kit/Delta.tsx']);

/** `toFixed`, or a number formatter of its own. A date's `toLocaleString` has no fraction digits. */
function writesFigure({ type, callee, arguments: args }) {
  if (type === 'NewExpression') return callee.object?.name === 'Intl' && callee.property?.name === 'NumberFormat';
  if (callee.property?.name === 'toFixed') return true;
  return callee.property?.name === 'toLocaleString' && args[1]?.type === 'ObjectExpression'
    && args[1].properties.some(({ key }) => /FractionDigits$/.test(key?.name ?? ''));
}

/** A figure written by hand rounds its own way: a small amount reads as nothing, and one coin shows two prices. */
export const ownFigures = {
  meta: {
    type: 'problem', schema: [],
    messages: { figure: 'Write a figure with @blast/core/lib/format.ts or #web/lib/market-format.ts: they never show an amount as nothing.' },
  },
  create(context) {
    const file = relative(context.cwd, context.filename).replaceAll('\\', '/');
    if (OWNERS.has(file)) return {};
    let left = legacy[file] ?? 0;
    return {
      ':matches(CallExpression, NewExpression)'(node) {
        if (writesFigure(node) && --left < 0) context.report({ node, messageId: 'figure' });
      },
    };
  },
};
