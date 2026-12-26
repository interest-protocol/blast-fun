import { relative } from 'node:path';
import ledger from './ssr-style-legacy.json' with { type: 'json' };

// The code that applies `data-csp-style` through the CSSOM is the one place allowed to write a style by hand.
const WRITERS = /^apps\/web\/src\/components\/(blast-ui|presale-pages)\/csp-style\.tsx?$/;

// `x.name` and `x['name']` are the same member: a literal key is read as written.
const memberName = (member) => (member.computed ? (member.property.type === 'Literal' ? member.property.value : null) : member.property.name);

const isUndefined = (node) => node?.type === 'Identifier' && node.name === 'undefined';

/**
 * The site's CSP (`style-src-attr`, `lib/web-security/browser-policy.ts`) drops every style attribute the browser
 * PARSES: the `style="…"` React writes into server HTML, and `setAttribute('style', …)`. A style React sets on a node
 * it creates in the browser goes through the CSSOM, which the policy allows. So an element that can be in the server's
 * HTML must not carry a `style` prop: its value is dropped and hydration never writes it again.
 *
 * A server-rendered style attribute is not slow or ugly, it silently does nothing. A client-set one (the CSSOM) works.
 *
 * A `style` prop on any element, a component included (it may forward the style to a node in the server's HTML), passes when it is `hydrated ? value : undefined`, where `hydrated` comes from
 * `useHydrated()` in the same file. Anything else (a node that only exists after an interaction, a list that renders
 * only once hydrated) needs a reason in `ssr-style-legacy.json`, counted per file and per kind (`style`, `dyn`, `write`), so
 * the count can only shrink and a new one of the same kind in the file still fails. A ledgered site swapped for an unsafe one of the same kind in
 * the same file is not seen: keep each reason true when you touch the file. A finite set of values belongs in a data attribute and one CSS rule per value.
 * The rule cannot tell which components the server renders, so it is broad on purpose: a prop that is not a CSS style
 * (`<Chart style="line">`) or lives only on the client takes a ledger entry with its reason. A false alarm is cheap; silence is not.
 */
export const ssrStyle = {
  meta: {
    type: 'problem', schema: [],
    messages: {
      style: 'A style attribute in the server\'s HTML is not slow or ugly, the CSP silently drops it: `getAttribute("style")` still returns it, `style.length` is 0, and the value does nothing. A style React sets after mount (the CSSOM) works. Use `style={hydrated ? value : undefined}` with `useHydrated()`, or a data attribute and one CSS rule per value. Do not add a ledger entry to silence this.',
      dyn: 'A `{...dyn(…)}` spread is written into the server\'s HTML as a style attribute, which the CSP silently drops; it works only where a mounted `<CspStyles />` copies it through the CSSOM afterwards. Use a data attribute and one CSS rule per value, or `useHydrated()`. Do not add a ledger entry to silence this.',
      write: 'A style written as an attribute (`setAttribute("style", …)`) or as `cssText` is parsed as a style attribute, which the CSP silently drops. Set properties one at a time through the CSSOM (`style.setProperty`), which works.',
    },
  },
  create(context) {
    const file = relative(context.cwd, context.filename).replaceAll('\\', '/');
    if (WRITERS.test(file)) return {};
    const found = [];
    // `name` is the result of `useHydrated()` in the scope the JSX sits in (or one above it), not a prop or a variable that shares the name.
    const isHydrated = (node, name) => {
      for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(name);
        if (!variable) continue;
        const init = variable.defs[0]?.node?.init;
        // A binding written again later (`let hydrated = useHydrated(); hydrated = true;`) no longer says "after hydration".
        const rewritten = variable.references.some((reference) => reference.isWrite() && !reference.init);
        return !rewritten && init?.type === 'CallExpression' && init.callee.type === 'Identifier' && init.callee.name === 'useHydrated';
      }
      return false;
    };
    return {
      JSXAttribute(node) {
        if (node.name?.name !== 'style') return;
        const value = node.value?.type === 'JSXExpressionContainer' ? node.value.expression : null;
        const gated = value?.type === 'ConditionalExpression' && value.test.type === 'Identifier' && isUndefined(value.alternate) && isHydrated(node, value.test.name);
        if (!gated) found.push({ node, messageId: 'style' });
      },
      JSXSpreadAttribute(node) {
        const call = node.argument;
        if (call.type === 'CallExpression' && call.callee.type === 'Identifier' && call.callee.name === 'dyn') found.push({ node, messageId: 'dyn' });
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === 'MemberExpression' && memberName(callee) === 'setAttribute' && node.arguments[0]?.value === 'style') found.push({ node, messageId: 'write' });
      },
      AssignmentExpression(node) {
        if (node.left.type === 'MemberExpression' && memberName(node.left) === 'cssText') found.push({ node, messageId: 'write' });
      },
      'Program:exit'() {
        // Plain TypeScript has no ledger: a hook that writes a style attribute is fixed, not excused.
        const allowance = file.endsWith('.tsx') ? ledger[file] : undefined;
        const used = {};
        for (const item of found) {
          used[item.messageId] = (used[item.messageId] ?? 0) + 1;
          if (used[item.messageId] > (allowance?.[item.messageId] ?? 0)) context.report(item);
        }
      },
    };
  },
};
