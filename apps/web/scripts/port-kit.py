#!/usr/bin/env python3
"""port-kit.py [--check] — ports the Home V2 board's stylesheets into the app, value for value.

Reads docs/design-system/boards/2026-12-02-home-v2/{Mobile,Main}.dc.html and writes
src/components/blast-ui/kit/kit.css. `--check` writes nothing and fails when the file is stale.

The phone board's rules sit under max-width 760px and the desktop board's under min-width 761px, each whole
and in source order, so each width gets exactly its
board's cascade. Every selector is scoped under [data-blast-ui]; the boards' bare element resets apply inside
[data-kit] only. Dark is the board's var() fallbacks, so the --c-* tokens are defined in light only and reset
to `initial` in dark. Font stacks point at the app's next/font variables."""
import os, re, sys

WEB = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BOARDS = os.path.join(WEB, '..', '..', 'docs', 'design-system', 'boards', '2026-12-02-home-v2')
OUT = os.path.join(WEB, 'src', 'components', 'blast-ui', 'kit', 'kit.css')

def board_css(name):
    html = open(os.path.join(BOARDS, name), encoding='utf-8').read()
    return '\n'.join(re.findall(r'<style>(.*?)</style>', html, flags=re.S))

def strip(t):
    return re.sub(r'/\*.*?\*/', '', t, flags=re.S).replace('<style>', '').replace('</style>', '')

def items(t):
    depth = 0; cur = ''; out = []
    for ch in t:
        cur += ch
        if ch == '{': depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0: out.append(cur.strip()); cur = ''
    return out

def split_sel(s):
    parts = []; depth = 0; cur = ''
    for ch in s:
        if ch in '([': depth += 1
        elif ch in ')]': depth -= 1
        if ch == ',' and depth == 0: parts.append(cur.strip()); cur = ''
        else: cur += ch
    parts.append(cur.strip())
    return [p for p in parts if p]

ROOT = '[data-blast-ui]'
LIGHT = '[data-theme="light"]'
DROP = re.compile(r'^(body\b|sc-for|\*$|::selection|html\b)')
ELEMENT = re.compile(r'^(a|button|input|:focus-visible)(?![\w-])')
FONTS = [("'Bricolage Grotesque'", "var(--font-bricolage,'Bricolage Grotesque')"), ("'Geist Mono'", "var(--font-geist-mono,'Geist Mono')"), ("'Geist'", "var(--font-geist,'Geist')")]
# The lane colours are named differently on each board (--ln-* on phone, --c-lane-* on desktop): keep both sets.
tokens = {'root': '', 'light': None, 'lanes_dark': '', 'lanes_light': ''}

def scope(sel):
    """One selector -> (dark-or-any selector, light-only?)"""
    light = False
    where = re.match(r'^:where\(\[data-theme="light"\] (.+)\)$', sel)
    if where: return f':where({ROOT} {where.group(1)})', True
    if sel.startswith(LIGHT + ' '): sel = sel[len(LIGHT) + 1:]; light = True
    m = ELEMENT.match(sel)
    if m:
        el = m.group(1); rest = sel[len(el):]
        head = (el if el != ':focus-visible' else '') + ':where([data-kit], [data-kit] *)' + (':focus-visible' if el == ':focus-visible' else '')
        return f'{ROOT} {head}{rest}', light
    return f'{ROOT} {sel}', light

def emit_rule(rule):
    """A style rule -> list of css strings (possibly a light variant pair)."""
    head, body = rule.split('{', 1); head = head.strip(); body = body.rsplit('}', 1)[0]
    if head == LIGHT:
        if body.startswith('color-scheme'): tokens['light'] = body
        elif body not in tokens['lanes_light']: tokens['lanes_light'] += body.rstrip(';') + ';'
        return []
    if head == ':root':  # theme-free tokens (the radius scale): they move to the Blast UI root
        if body not in tokens['root']: tokens['root'] += body.rstrip(';') + ';'
        return []
    if head == '[data-theme]':
        if body not in tokens['lanes_dark']: tokens['lanes_dark'] += body.rstrip(';') + ';'
        return []
    any_, light_ = [], []
    for s in split_sel(head):
        if DROP.match(s): continue
        scoped, light = scope(s)
        (light_ if light else any_).append(scoped)
    out = []
    if any_: out.append(f"{','.join(any_)}{{{body}}}")
    if light_:
        explicit = [s.replace(ROOT, ROOT + LIGHT, 1) for s in light_]
        system = [s.replace(ROOT, ROOT + ':not([data-theme="dark"])', 1) for s in light_]
        out.append(f"{','.join(explicit)}{{{body}}}")
        out.append(f"@media (prefers-color-scheme:light){{{','.join(system)}{{{body}}}}}")
    return out

def emit(item):
    if item.startswith('@keyframes') or item.startswith('@font-face') or item.startswith('@property'): return [item]
    if item.startswith('@'):
        head, body = item.split('{', 1); body = body.rsplit('}', 1)[0]
        inner = [css for sub in items(body) for css in emit(sub)]
        return [f"{head.strip()}{{{''.join(inner)}}}"] if inner else []
    return emit_rule(item)

mob = items(strip(board_css('Mobile.dc.html'))); main = items(strip(board_css('Main.dc.html')))
# Each board is emitted whole, in its own source order, under its own width. Sharing the rules both boards
# have would be smaller, but it moves them ahead of the width-only ones and flips ties the boards settle by order
# (the phone board resizes .k-chip before its base rule, which must still win).
def block(L): return '\n'.join(css for x in L for css in emit(x))
phone_css, desk_css = block(mob), block(main)
light = tokens['light']; names = re.findall(r'(--c-[\w-]+)\s*:', light)
reset = 'color-scheme:dark;' + ''.join(f'{n}:initial;' for n in names) + tokens['lanes_dark']
out = f"""/* GENERATED by apps/web/scripts/port-kit.py from docs/design-system/boards/2026-12-02-home-v2
   (Mobile.dc.html and Main.dc.html). Do not edit by hand: change the board, then run the script again.
   Dark values are the fallbacks inside each var(); the --c-* tokens are set in light only. */
{ROOT}{{{tokens['root']}{light};{tokens['lanes_light']}}}
@media (prefers-color-scheme:dark){{{ROOT}:not({LIGHT}){{{reset}}}}}
{ROOT}[data-theme="dark"]{{{reset}}}
{ROOT} [data-kit]{{font-family:'Geist',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.47;color:var(--c-ink,#F5F5F7);-webkit-font-smoothing:antialiased}}
@media (max-width:760px){{
{phone_css}
}}
@media (min-width:761px){{
{desk_css}
}}
"""
for i, (a, b) in enumerate(FONTS): out = out.replace(a, f'\x00{i}\x00')
for i, (a, b) in enumerate(FONTS): out = out.replace(f'\x00{i}\x00', b)
if '--check' in sys.argv:
    if open(OUT, encoding='utf-8').read() != out: sys.exit('kit.css is stale: run python3 scripts/port-kit.py')
else:
    open(OUT, 'w', encoding='utf-8').write(out)
    print(f'kit.css: {len(main)} desktop and {len(mob)} phone rules, {len(out)} bytes')
