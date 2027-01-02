#!/usr/bin/env python3
"""port-kit.py [--check] — ports the Home V2 board's stylesheets into the app, value for value.

Reads docs/design-system/boards/2026-12-02-home-v2/{Mobile,Main}.dc.html and writes
src/components/blast-ui/kit/kit.css. `--check` writes nothing and fails when the file is stale.

The phone board's rules sit under max-width 760px and the desktop board's under `not all and (max-width:760px)`
(every width the phone query misses, fractional ones included), each whole
and in source order, so each width gets exactly its
board's cascade. The one exception is PHONE_BORROWS: the desktop wallet panels the phone's wallet sheet
reuses also get their desktop rules on the phone. Every selector is scoped under [data-blast-ui]; the boards' bare element resets apply inside
[data-kit] only. The board’s palette roles resolve to Blast UI’s shared tokens in the app. Board-specific
materials keep their light definitions and dark fallbacks. Font stacks use the app’s next/font variables."""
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
# The app has one toast (blast-ui/Toasts.tsx), one way back (blast-ui/PageBack.tsx) and one trade cue (TradeRise.tsx); the boards' own drawings are not ported.
RETIRED = re.compile(r'\.(k-toast|sw-back|ws-bk|hm-pop|arr-(?:a|b|hold)\b|ln-glw)|\.lane-h\[data-glow')
ELEMENT = re.compile(r'^(a|button|input|:focus-visible)(?![\w-])')
FONTS = [("'Bricolage Grotesque'", "var(--font-bricolage,'Bricolage Grotesque')"), ("'Geist Mono'", "var(--font-geist-mono,'Geist Mono')"), ("'Geist'", "var(--font-geist,'Geist')")]
# The boards keep a standalone palette for previews. In the app, both widths and
# portalled components read these roles from blast-ui.css at the same theme root.
SHARED_PALETTE = {
    '--c-bg': 'var(--bg)',
    '--c-seg-track': 'var(--seg-track)',
    '--c-seg-edge': 'var(--seg-edge)',
    '--c-selection': 'var(--thumb)',
    '--c-card': 'var(--card)',
    '--c-raised': 'var(--raised)',
    '--c-fill': 'var(--chip)',
    '--c-fill-2': 'var(--chip)',
    '--c-fill-hi': 'var(--chip)',
    '--c-ink': 'var(--ink)',
    '--c-ink-2': 'var(--ink-2)',
    '--c-ink-3': 'var(--ink-2)',
    '--c-muted': 'var(--muted)',
    '--c-muted-2': 'var(--muted)',
    '--c-faint-ink': 'var(--muted)',
    '--c-faint': 'var(--faint)',
    '--c-line': 'var(--hair)',
    '--c-line-2': 'var(--hair-2)',
    '--c-pink-ink': 'var(--pink-accent)',
    '--c-pink-text': 'var(--pink-text)',
    '--c-pink-line': 'var(--pink-line)',
    '--c-up': 'var(--up)',
    '--c-down': 'var(--down)',
    '--c-warn': 'var(--warn)',
    '--ln-new': 'var(--c-lane-new)',
    '--ln-almost': 'var(--c-lane-mid)',
    '--ln-grad': 'var(--c-lane-done)',
}
MIXED_PALETTE = {
    '--c-fill-2': 'color-mix(in srgb,var(--ink) 4%,var(--chip))',
    '--c-fill-hi': 'color-mix(in srgb,var(--ink) 3%,var(--chip))',
    '--c-ink-3': 'color-mix(in srgb,var(--ink-2) 65%,var(--muted))',
}
# The boards write their two pinks as numbers wherever they need them see-through. In the app those follow
# the trader's palette too, or a blue theme draws blue words on a pink tint. Blast's own dark look keeps both.
CLEAR_PINKS = {'255,76,152': 'var(--picker-accent,#FF4C98)', '255,128,184': 'var(--c-pink-text,#FF80B8)'}
CLEAR_PINK = re.compile(r'rgba\((255,76,152|255,128,184),([\d.]+)\)')

def clear_pink(match):
    return f'color-mix(in srgb,{CLEAR_PINKS[match.group(1)]} {round(float(match.group(2)) * 100)}%,transparent)'

# The boards draw the system cursor. The app has its own (blast-ui/cursors.css), which already covers buttons and fields.
CURSORS = {'default': 'arrow', 'auto': 'arrow', 'grab': 'grab', 'grabbing': 'grabbing'}
CURSOR = re.compile(r'(?<=cursor:)(default|auto|grabbing|grab)(?=[;}])')

# The desktop lane names are already canonical in blast-ui.css.
SHARED_NAMES = SHARED_PALETTE.keys() | {'--c-lane-new', '--c-lane-mid', '--c-lane-done'}

def standalone_tokens(body):
    return ';'.join(
        declaration for declaration in body.split(';')
        if declaration.split(':', 1)[0].strip() not in SHARED_NAMES
    ).rstrip(';')

# The boards draw a switch's segments as buttons. `SegLinks` draws the same segments as links, the current one picked.
SEGMENT_LINKS = (
    ('>button[aria-checked="true"]', '>:is(button[aria-checked="true"],a[aria-current])'),
    ('>button[aria-checked="false"]', '>:is(button[aria-checked="false"],a:not([aria-current]))'),
)
SEGMENT = re.compile(r'(\.k-seg(?:\.lg|\.float)?)>button')

def segment_links(sel):
    if '.k-seg' in sel:
        for button, both in SEGMENT_LINKS: sel = sel.replace(button, both)
        sel = SEGMENT.sub(r'\1>:is(button,a)', sel)
    return sel

tokens = {'root': '', 'light': None, 'light_aux': '', 'dark_aux': ''}

def scope(sel):
    """One selector -> (dark-or-any selector, light-only?)"""
    light = False
    sel = segment_links(sel)
    where = re.match(r'^:where\(\[data-theme="light"\] (.+)\)$', sel)
    if where: return f':where({ROOT} {where.group(1)})', True
    if sel.startswith(LIGHT + ' '): sel = sel[len(LIGHT) + 1:]; light = True
    m = ELEMENT.match(sel)
    if m:
        el = m.group(1); rest = sel[len(el):]
        if el != ':focus-visible' and re.fullmatch(r'(:hover)?', rest):
            # A bare element's defaults must lose to any class, or they undo the shared button a kit page holds.
            # The two element names still put them above blast-ui.css's own defaults, whichever sheet loads last.
            state = f':where({rest})' if rest else ''
            return f'html :where({ROOT}) {el}:where([data-kit], [data-kit] *){state}', light
        head = (el if el != ':focus-visible' else '') + ':where([data-kit], [data-kit] *)' + (':focus-visible' if el == ':focus-visible' else '')
        return f'{ROOT} {head}{rest}', light
    return f'{ROOT} {sel}', light

def emit_rule(rule):
    """A style rule -> list of css strings (possibly a light variant pair)."""
    head, body = rule.split('{', 1); head = head.strip(); body = body.rsplit('}', 1)[0]
    if head == LIGHT:
        if body.startswith('color-scheme'):
            tokens['light'] = body
        else:
            remaining = standalone_tokens(body)
            if remaining and remaining not in tokens['light_aux']:
                tokens['light_aux'] += remaining + ';'
        return []
    if head == ':root':  # theme-free tokens (the radius scale): they move to the Blast UI root
        if body not in tokens['root']: tokens['root'] += body.rstrip(';') + ';'
        return []
    if head == '[data-theme]':
        remaining = standalone_tokens(body)
        if remaining and remaining not in tokens['dark_aux']:
            tokens['dark_aux'] += remaining + ';'
        return []
    any_, light_ = [], []
    for s in split_sel(head):
        if DROP.match(s) or RETIRED.search(s): continue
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
    if item.startswith(('@keyframes k-toast', '@keyframes hm-pop', '@keyframes arr', '@keyframes ln-glw', '@keyframes lane-glow')): return []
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

# The phone wallet flow sheet (Mobile.dc.html #ws-sheet) renders the desktop wallet panels: Deposit, Withdraw
# and Bridge (WalletDeposit, WalletWithdraw, BridgeView, the amount Field). The phone board draws only the sheet
# around them, so the phone also takes the desktop board's rules for the panel parts below, and the keyframes they
# name. They follow the phone block, so they win the same ties they win on desktop (`.ws-tk` after `.k-btn`); the
# phone board's own sheet overrides name `#ws-sheet` and still win. Each keeps only the selectors that name one
# of these parts: a selector list that also styles desktop-only chrome is cut down, never borrowed whole.
# A panel class the phone sheet shows unstyled belongs in this list; check a new panel at 390px.
PHONE_BORROWS = (
    'k-amt k-amt-top k-amt-row k-amt-sub k-presets k-coin k-ok k-x sw-cb sw-flip sw-flipw '
    'ws-cl ws-cr ws-crn ws-crv ws-ic ws-bdg ws-tk ws-tkn ws-cp ws-addr ws-al ws-av ws-bar ws-bl ws-dn ws-dot '
    'ws-dt ws-dtl ws-ex ws-go ws-k ws-line ws-lk ws-note ws-pn ws-q ws-qr ws-rc ws-rcp ws-rcr ws-rcs ws-res ws-ring '
    'ws-rows ws-rt ws-rte ws-rtn ws-sl ws-st ws-steps ws-sth ws-sts ws-stt ws-sv ws-to'
).split()
BORROWED = re.compile(r'\.(?:' + '|'.join(map(re.escape, PHONE_BORROWS)) + r')(?![\w-])')

def borrow(item):
    """A desktop board item cut down to the selectors that style a borrowed part, or None."""
    if item.startswith('@keyframes') or item.startswith('@font-face') or item.startswith('@property'):
        return None
    if item.startswith('@'):
        head, body = item.split('{', 1); body = body.rsplit('}', 1)[0]
        inner = [kept for sub in items(body) if (kept := borrow(sub))]
        return f"{head.strip()}{{{''.join(inner)}}}" if inner else None
    head, body = item.split('{', 1)
    keep = [sel for sel in split_sel(head.strip()) if BORROWED.search(sel)]
    return f"{','.join(keep)}{{{body}" if keep else None

borrowed = [kept for item in main if (kept := borrow(item))]
# The keyframes the borrowed rules animate with, which only the desktop board defines.
KEYFRAMES = re.compile(r'@keyframes\s+([\w-]+)')
own = {m.group(1) for item in mob if (m := KEYFRAMES.match(item))}
named = ''.join(borrowed)
borrowed += [item for item in main if (m := KEYFRAMES.match(item)) and m.group(1) not in own
             and re.search(r'(?<![\w-])' + re.escape(m.group(1)) + r'(?![\w-])', named)]
phone_css, desk_css = block(mob + borrowed), block(main)
light = standalone_tokens(tokens['light'])
shared = ''.join(f'{name}:{value};' for name, value in SHARED_PALETTE.items())
mixed = ''.join(f'{name}:{value};' for name, value in MIXED_PALETTE.items())
names = re.findall(r'(--c-[\w-]+)\s*:', light)
reset = 'color-scheme:dark;' + ''.join(f'{n}:initial;' for n in names) + tokens['dark_aux']
out = f"""/* GENERATED by apps/web/scripts/port-kit.py from docs/design-system/boards/2026-12-02-home-v2
   (Mobile.dc.html and Main.dc.html). Do not edit by hand: change the board, then run the script again.
   Shared palette aliases resolve to blast-ui.css. Board materials keep their dark fallbacks. */
{ROOT}{{{tokens['root']}{shared}{light};{tokens['light_aux']}}}
@supports (color:color-mix(in srgb,white,transparent)){{{ROOT}{{{mixed}}}}}
@media (prefers-color-scheme:dark){{{ROOT}:not({LIGHT}){{{reset}}}}}
{ROOT}[data-theme="dark"]{{{reset}}}
{ROOT} [data-kit]{{font-family:'Geist',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.47;color:var(--c-ink,#F5F5F7);-webkit-font-smoothing:antialiased}}
@media (max-width:760px){{
{phone_css}
}}
@media not all and (max-width:760px){{
{desk_css}
}}
"""
# The boards write their times as numbers. The app has four (`--t1` to `--t4`), and a hidden part waits as long as its fade.
# Loops, and the longer answers to a trade or a milestone, keep the time they were drawn with.
TIMED = re.compile(r'(?<![\w-])((?:transition|animation)(?:-duration)?:)([^;{}]+)')
TIME = re.compile(r'(?<![\w.#-])(\d*\.?\d+)(ms|s)(?![\w-])')
WAIT = re.compile(r'(visibility 0s linear )(\d*\.?\d+)(ms|s)')

def milliseconds(number, unit): return float(number) * (1000 if unit == 's' else 1)
def step(ms): return f'var(--t{1 if ms <= 160 else 2 if ms <= 240 else 3 if ms < 290 else 4})'

def timed_part(part, longest):
    first = TIME.search(part)
    if not first or 'infinite' in part or 'var(--t' in part or 'var(--loading' in part: return part
    ms = milliseconds(*first.groups())
    return part[:first.start()] + step(ms) + part[first.end():] if 1 <= ms <= longest else part

def on_the_steps(match):
    longest = 500 if match[1].startswith('transition') else 340
    value = WAIT.sub(lambda m: m[1] + step(milliseconds(m[2], m[3])), match[2])
    return match[1] + ','.join(timed_part(part, longest) for part in re.split(r',(?![^()]*\))', value))

out = TIMED.sub(on_the_steps, out)
for i, (a, b) in enumerate(FONTS): out = out.replace(a, f'\x00{i}\x00')
for i, (a, b) in enumerate(FONTS): out = out.replace(f'\x00{i}\x00', b)
out = CLEAR_PINK.sub(clear_pink, out)
out = CURSOR.sub(lambda m: f'var(--blast-cursor-{CURSORS[m[1]]},{m[1]})', out)
if '--check' in sys.argv:
    if open(OUT, encoding='utf-8').read() != out: sys.exit('kit.css is stale: run python3 scripts/port-kit.py')
else:
    open(OUT, 'w', encoding='utf-8').write(out)
    print(f'kit.css: {len(main)} desktop and {len(mob)} phone rules (+{len(borrowed)} borrowed from desktop), {len(out)} bytes')
