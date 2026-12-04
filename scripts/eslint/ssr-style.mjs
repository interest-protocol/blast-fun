import { relative } from 'node:path';
import ledger from './ssr-style-legacy.json' with { type: 'json' };

// The code that applies `data-csp-style` through the CSSOM is the one place allowed to write a style by hand.
const WRITERS = /^apps\/web\/src\/components\/(blast-ui|presale-pages)\/csp-style\.tsx?$/;

const isUndefined = (node) => node?.type === 'Identifier' && node.name === 'undefined';

/**
 * The site's CSP (`style-src-attr`, `lib/web-security/browser-policy.ts`) drops every style attribute the browser
 * PARSES: the `style="…"` React writes into server HTML, and `setAttribute('style', …)`. A style React sets on a node
 * it creates in the browser goes through the CSSOM, which the policy allows. So an element that can be in the server's
 * HTML must not carry a `style` prop: its value is dropped and hydration never writes it again.
 *
 * A `style` prop on any element, a component included (it may forward the style to a node in the server's HTML), passes when it is `hydrated ? value : undefined`, where `hydrated` comes from
 * `useHydrated()` in the same file. Anything else (a node that only exists after an interaction, a list that renders
 * only once hydrated) needs a reason in `ssr-style-legacy.json`, counted per file, so the count can only shrink and a new
 * one in the same file still fails. A finite set of values belongs in a data attribute and one CSS rule per value.
 * The rule cannot tell which components the server renders, so it is broad on purpose: a prop that is not a CSS style
 * (`<Chart style="line">`) or lives only on the client takes a ledger entry with its reason. A false alarm is cheap; silence is not.
 */
export const ssrStyle = {
  meta: {
    type: 'problem', schema: [],
    messages: {
      style: 'A style prop on a plain element is dropped by the CSP when the element is server-rendered. Use `style={hydrated ? value : undefined}` with `useHydrated()`, or a data attribute and a CSS rule per value.',
      dyn: 'A `{...dyn(…)}` spread only works under a mounted `<CspStyles />`. Prefer a data attribute, or `useHydrated()`.',
      write: 'A style written as an attribute or as `cssText` is dropped by the CSP. Write properties one at a time through the CSSOM (`style.setProperty`).',
    },
  },
  create(context) {
    const file = relative(context.cwd, context.filename).replaceAll('\\', '/');
    if (WRITERS.test(file)) return {};
    const hydrated = new Set();
    const found = [];
    return {
      VariableDeclarator(node) {
        if (node.id.type === 'Identifier' && node.init?.type === 'CallExpression' && node.init.callee.type === 'Identifier' && node.init.callee.name === 'useHydrated') hydrated.add(node.id.name);
      },
      JSXAttribute(node) {
        if (node.name?.name !== 'style') return;
        const value = node.value?.type === 'JSXExpressionContainer' ? node.value.expression : null;
        found.push({ node, messageId: 'style', gated: value?.type === 'ConditionalExpression' && value.test.type === 'Identifier' && isUndefined(value.alternate) ? value.test.name : null });
      },
      JSXSpreadAttribute(node) {
        const call = node.argument;
        if (call.type === 'CallExpression' && call.callee.type === 'Identifier' && call.callee.name === 'dyn') found.push({ node, messageId: 'dyn', gated: null });
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === 'MemberExpression' && callee.property.name === 'setAttribute' && node.arguments[0]?.value === 'style') found.push({ node, messageId: 'write', gated: null });
      },
      AssignmentExpression(node) {
        if (node.left.type === 'MemberExpression' && node.left.property.name === 'cssText') found.push({ node, messageId: 'write', gated: null });
      },
      'Program:exit'() {
        const allowance = ledger[file]?.count ?? 0;
        const open = found.filter((item) => item.gated === null || !hydrated.has(item.gated));
        for (const item of open.slice(allowance)) context.report({ node: item.node, messageId: item.messageId });
      },
    };
  },
};
