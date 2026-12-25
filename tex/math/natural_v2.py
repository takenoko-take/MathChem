"""Build conservative reflowable LaTeX candidates from trace.zip.

Writes candidate .tex files to the given output directory without modifying
live files in tex/math/. Reports exact skip reasons in skipped.json.
"""
import collections
import json
import re
import sys
import zipfile
from itertools import groupby
from pathlib import Path

ROOT = Path(__file__).resolve().parent

GREEK = dict(zip('®¯°±µ¼Á!', 'alpha beta gamma delta theta pi phi omega'.split()))
GREEK.update({chr(96): 'ell', "'": 'varphi'})

CEOSY = {
    '¡': '-', '!': r'\to ', ')': r'\Rightarrow ',
    '·': r'\leqq ', '¸': r'\geqq ', 'Ý': r'\cdots ',
    'f': r'\{', 'g': r'\}', '¢': r'\cdot ', 'j': '|',
    '0': r'\prime ', '1': r'\infty ', '4': r'\triangle ',
    'Î': r'\angle ', '°': r'\bigcirc ', '´': r'\equiv ', 'Ë': r'\ne ',
    '¤': r'\ast ', '±': r'\circ ', '²': r'\bullet ',
    '£': r'\times ', '\\': r'\cap ', '[': r'\cup ',
    '?': r'\perp ', '§': r'\pm ', '2': r'\in ', '3': r'\ni ',
    '¥': r'\div ', 'á': r'\Longrightarrow ', '½': r'\subset ', '¾': r'\supset ',
    'd': r'\lceil ', 'e': r'\rceil ',
    'h': r'\langle ', 'i': r'\rangle ',
    'p': 'SQ',
}

KIGOB = {'Q': '(i)', 'R': '(ii)', 'S': '(iii)', 'T': '(iv)', 'U': '(v)'}
KIGOK = {'j': '(ア)', 'k': '(イ)', 'l': '(ウ)', '°': '(ロ)'}
MARUA = {str(i): chr(0x2460 + i - 1) if i > 0 else '⓪' for i in range(10)}
MARUA_BY_G = {
    21: '⑩', 1: '⑪', 2: '⑫', 3: '⑬', 4: '⑭', 5: '⑮',
    6: '⑯', 7: '⑰', 8: '⑱', 9: '⑲', 10: '⑳', 26: '㉑', 27: '㉒',
}
MARA = {chr(ord('a') + i): chr(0x24D0 + i) for i in range(5)}
_KATAKANA_CIRCLED_CHARS = 'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヰヱヲ'
CIRCLED_KATAKANA = {ch: chr(0x32D0 + i) for i, ch in enumerate(_KATAKANA_CIRCLED_CHARS)}

OP_NAMES = {
    'sin', 'cos', 'tan', 'log', 'lim', 'arg', 'max', 'min',
    'exp', 'mod', 'gcd', 'lcm', 'det', 'dim', 'ker',
}

# Verified muparen delimiter mappings (small/med/big parens, braces, floors)
MUPAREN_LPAREN = set('!"#$%&\'(')
MUPAREN_RPAREN = set('9:;<=>?@')
MUPAREN_LBRACE = set('STUVWXY[\\_')
MUPAREN_RBRACE = set('klmpq')
MUPAREN_LFLOOR = set()
MUPAREN_RFLOOR = set()
MUPAREN_LBRACK = {'\ufffd'}
MUPAREN_RBRACK = {'–', '—', '˜'}
DELIM_CLOSE = {'(': ')', r'\{': r'\}', '[': ']'}


def check(ok, msg):
    if not ok:
        raise ValueError(msg)


def token(f, c):
    if f == 'ceoi':
        if c in GREEK:
            return '\\' + GREEK[c] + ' '
        if c in ';:':
            return {';': ',', ':': '.'}[c]
        if c in '<>' or (c.isascii() and c.isalpha()):
            return c
        if c == '=':
            return '/'
        if c == '?':
            return r'\star '
    if f == 'ceoex' and c == 'Z':
        return 'INTEGRAL'
    if f == 'ceoex' and c == 'P':
        return 'SUMOP'
    if f == 'ceoex' and c == 'l':
        return r'\lceil '
    if f == 'ceoex' and c == 'm':
        return r'\rceil '
    if f == 'ceoex' and c == '¯':
        return 'TALLBAR'
    if f == 'ceor':
        if c == '%':
            return r'\%'
        if c == '*':
            return '*'
        if c == '_':
            return 'OVDOT'
        if c in ('¹', 'º'):
            return 'OVBAR'
        if c.isascii() and (c.isalnum() or c in '(),!+./=[]:-'):
            return c
        if c == '¡':
            return r'\Gamma '
    if f == 'ceosy' and c in CEOSY:
        return CEOSY[c]
    if f == 'cesq':
        return 'SQ'
    if f == 'ceorb' and c.isascii() and (c.isalnum() or c in '()'):
        return r'\mathbf{' + c + '}'
    if f == 'MSBM10' and c == '∅':
        return r'\varnothing '
    if f == 'muparen':
        if c in MUPAREN_LPAREN:
            return '('
        if c in MUPAREN_RPAREN:
            return ')'
        if c in MUPAREN_LBRACE:
            return r'\{'
        if c in MUPAREN_RBRACE:
            return r'\}'
        if c in MUPAREN_LBRACK:
            return '['
        if c in MUPAREN_RBRACK:
            return ']'
        if c in MUPAREN_LFLOOR:
            return r'\lfloor '
        if c in MUPAREN_RFLOOR:
            return r'\rfloor '
    raise ValueError(f'symbol {f} {c}')


def is_box_like_draw(d):
    return d['t'] == 's' and len(d['items']) == 1


def extract_boxes(draws):
    """Geometrically pair horizontal and vertical stroke segments into boxes."""
    h_segs = []
    v_segs = []
    other = []
    for idx, d in enumerate(draws):
        if d['col'] == [.5, .5, .5]:
            continue
        x0, y0, x1, y1 = d['rect']
        if is_box_like_draw(d) and y0 == y1 and x1 > x0:
            h_segs.append((idx, x0, y0, x1))
        elif is_box_like_draw(d) and x0 == x1 and y1 > y0:
            v_segs.append((idx, x0, y0, y1))
        else:
            other.append(d)

    used_h = set()
    used_v = set()
    boxes = []
    tol = 1.2
    for i, hx0, hy, hx1 in sorted(h_segs, key=lambda s: (s[2], s[1])):
        if i in used_h:
            continue
        w = hx1 - hx0
        if not (6 < w < 120):
            continue
        # find matching bottom h segment
        bot = None
        for j, bx0, by, bx1 in h_segs:
            if j in used_h or j == i:
                continue
            if abs(bx0 - hx0) < tol and abs(bx1 - hx1) < tol and 8 < by - hy < 28:
                bot = (j, bx0, by, bx1)
                break
        if not bot:
            continue
        j, bx0, by, bx1 = bot
        # find matching left and right vertical segments
        vl = vr = None
        for k, vx, vy0, vy1 in v_segs:
            if k in used_v:
                continue
            if abs(vy0 - hy) < tol and abs(vy1 - by) < tol:
                if vl is None and abs(vx - hx0) < tol:
                    vl = k
                elif vr is None and abs(vx - hx1) < tol:
                    vr = k
        if vl is not None and vr is not None:
            used_h.update([i, j])
            used_v.update([vl, vr])
            boxes.append((hx0, hy, hx1, by))

    rem_h = [(x0, y0, x1, y0) for idx, x0, y0, x1 in h_segs if idx not in used_h]
    rem_v = [(x0, y0, y1) for idx, x0, y0, y1 in v_segs if idx not in used_v]
    return boxes, rem_h, rem_v, other


def convert_operators_in_run(chars):
    """Replace contiguous upright ceor operator names (sin, cos, ...) with LaTeX commands.

    chars is a list of (x, y, s, tok, font) tuples.
    """
    out = []
    i = 0
    n = len(chars)
    while i < n:
        x, y, s, t, f = chars[i]
        if (f == 'ceoi' and t == '/' and i + 1 < n
                and chars[i + 1][4] == 'ceoi' and chars[i + 1][3] == '/'
                and 0 < chars[i + 1][0] - x < 5.0 and abs(chars[i + 1][1] - y) < 0.6):
            out.append((x, y, s, r'\mathbin{/\!/}', 'op'))
            i += 2
            continue
        if f == 'ceor' and len(t) == 1 and t.isascii() and t.isalpha():
            j = i
            while j < n and chars[j][4] == 'ceor' and len(chars[j][3]) == 1 and chars[j][3].isascii() and chars[j][3].isalpha() and abs(chars[j][1] - y) < 0.6 and abs(chars[j][2] - s) < 0.6:
                j += 1
            word = ''.join(chars[k][3] for k in range(i, j))
            if word in OP_NAMES:
                out.append((x, y, s, '\\' + word + ' ', 'op'))
                i = j
                continue
            # Also handle cases like "lim" + something or "log" followed immediately by non-letter already handled by j stopping
            out.extend(chars[i:j])
            i = j
            continue
        out.append(chars[i])
        i += 1
    return out


def format_math(chars, bars, bars_used, right_map=None):
    """Convert a single-line (possibly with fractions/radicals/scripts/limits) math run."""
    if right_map is None:
        right_map = {}
    # Collapse OVDOT (\dot{d}), OVBAR (\bar{z}), and stacked TALLBAR (|)
    merged = []
    mi = 0
    while mi < len(chars):
        x, y, s, t, f = chars[mi]
        if t == 'OVDOT' and mi + 1 < len(chars) and abs(chars[mi + 1][0] - x) < 3.0 and 0.5 < chars[mi + 1][1] - y < 5.0:
            nx, ny, ns, nt, nf = chars[mi + 1]
            merged.append((nx, ny, ns, r'\dot{' + nt + '}', 'combo'))
            mi += 2
            continue
        if t == 'OVBAR' and mi + 1 < len(chars) and abs(chars[mi + 1][0] - x) < 3.5 and abs(chars[mi + 1][1] - y) < 3.5:
            nx, ny, ns, nt, nf = chars[mi + 1]
            merged.append((nx, ny, ns, r'\bar{' + nt + '}', 'combo'))
            mi += 2
            continue
        if t == 'TALLBAR':
            k = mi + 1
            while k < len(chars) and chars[k][3] == 'TALLBAR' and abs(chars[k][0] - x) < 1.5:
                k += 1
            merged.append((x, y + 7.0, s, r'\mid ', 'delim'))
            mi = k
            continue
        merged.append(chars[mi])
        mi += 1
    chars = convert_operators_in_run(merged)

    def line(a, allow_left_script=True, add_gaps=False, size_thresh=8.0):
        check(a, 'empty')
        big = [v[1] for v in a if v[2] >= size_thresh and v[4] != 'delim' and not (v[4] == 'ceosy' and v[3] == '|')]
        if not big:
            big = [v[1] for v in a if v[2] >= size_thresh]
        y = big[0] if big else a[0][1]
        # Stack-match tall muparen_L / muparen_R delimiters locally inside a
        delim_prefix = {}
        stack = []
        for di, dv in enumerate(a):
            df, dt = dv[4], dv[3]
            if df == 'muparen_L' and dt in DELIM_CLOSE:
                stack.append((di, DELIM_CLOSE[dt]))
            elif df == 'muparen_R':
                if stack and stack[-1][1] == dt:
                    li, _ = stack.pop()
                    delim_prefix[li] = r'\left'
                    delim_prefix[di] = r'\right'
                else:
                    delim_prefix[di] = r'\Bigr'
        for li, _ in stack:
            delim_prefix[li] = r'\Bigl'
        res = ''
        prev_right = None
        i = 0
        while i < len(a):
            x, b, s, t, f = a[i]
            if s < size_thresh and big:
                max_dy = 16.5 if res.endswith((')', r'\}', r'\rvert ', '}', r'\rfloor ', ']')) else 7.8
                scr_op = '^' if b < y else '_'
                j = i + 1
                while j < len(a):
                    aj_y, aj_s = a[j][1], a[j][2]
                    if aj_s >= size_thresh:
                        break
                    if scr_op == '^' and aj_y > y + 0.5:
                        break
                    if scr_op == '_' and aj_y < y - 0.5:
                        break
                    if abs(aj_y - b) >= 6.5 and not (aj_s < s - 0.8 and abs(aj_y - b) < 9.0):
                        break
                    j += 1
                sub_run = a[i:j]
                sub_sizes = [v[2] for v in sub_run if v[4] != 'combo']
                next_thresh = (max(sub_sizes) - 0.8) if (sub_sizes and max(sub_sizes) - min(sub_sizes) > 0.8) else 0.0
                if not res and allow_left_script:
                    lbl = ''.join(v[3] for v in sub_run)
                    if abs(b - y) < 1.0 and re.fullmatch(r'\((?:i|ii|iii|iv|v|I|II|III|IV|V)\)', lbl):
                        res += r'\text{' + lbl + r'}\quad '
                        prev_right = None
                        i = j
                        continue
                    check(1.0 < abs(b - y) < 7.8, 'script')
                    res += '{}' + scr_op + '{' + line(sub_run, size_thresh=next_thresh) + '}'
                    prev_right = a[j - 1][0] + 0.65 * a[j - 1][2]
                    i = j
                    continue
                check(res and 1.0 < abs(b - y) < max_dy, 'script')
                # Strip stray space after operator commands and put \lim underscripts directly underneath
                op_m = re.search(r'(\\(?:lim|log|sin|cos|tan|max|min|arg|exp|gcd|lcm|det|dim|ker))\s+$', res)
                if op_m:
                    op_cmd = op_m.group(1)
                    if op_cmd == r'\lim' and scr_op == '_':
                        res = res[:op_m.start()] + r'\lim\limits'
                    else:
                        res = res[:op_m.start()] + op_cmd
                elif scr_op == '_' and (
                    re.fullmatch(r'\([1-9]\)', res)
                    or re.search(r'\\sum_\{[^{}]*\}\^\{[^{}]*\}$', res)
                    or re.search(r'(?:[=+\-,(<>]|\\(?:cdot|times|leqq|geqq|pm|div|ne|to|Rightarrow|Longrightarrow)\s*)$', res)
                ):
                    res += '{}'
                res += scr_op + '{' + line(sub_run, size_thresh=next_thresh) + '}'
                prev_right = max(prev_right or 0.0, a[j - 1][0] + 0.65 * a[j - 1][2])
                i = j
                continue
            # Allow slightly larger baseline offset for combined operators / boxes / vertical bars / tall parens
            if f == 'delim' or (f == 'ceosy' and t == '|'):
                tol = 4.5
            elif f == 'combo':
                tol = 3.8
            elif f in ('op', 'box', 'muparen_L', 'muparen_R'):
                tol = 1.6
            else:
                tol = 0.75
            check(abs(y - b) < tol, 'offset')
            if add_gaps and res and prev_right is not None and f not in ('delim',):
                gap = x - prev_right
                if gap > 25.0:
                    res += r'\qquad '
                elif gap > 15.0:
                    res += r'\quad '
            res += delim_prefix.get(i, '') + t
            if (x, b, t) in right_map:
                prev_right = right_map[(x, b, t)]
            elif f in ('combo', 'delim', 'op', 'box', 'muparen_L', 'muparen_R') or t == r'\Longrightarrow ':
                prev_right = None
            else:
                prev_right = x + (0.65 * s if len(t) == 1 else s)
            i += 1
        return res

    # General vector arrow recognizer: 1+ '-' (ceosy '¡') followed by '\to ' (ceosy '!') above target tokens
    i = 0
    while i < len(chars):
        if chars[i][4] == 'ceosy' and chars[i][3] == '-':
            j = i
            ay = chars[i][1]
            while j < len(chars) and chars[j][4] == 'ceosy' and chars[j][3] == '-' and abs(chars[j][1] - ay) < 0.6:
                j += 1
            if j < len(chars) and chars[j][4] == 'ceosy' and chars[j][3] == r'\to ' and abs(chars[j][1] - ay) < 0.6:
                ax = chars[i][0]
                arrow_end_x = chars[j][0]
                num_dashes = j - i
                k = j + 1
                target = []
                base_y = None
                while k < len(chars):
                    tx, ty, ts, tt, tf = chars[k]
                    if tf == 'ceosy' and tt in ('-', r'\to '):
                        break
                    if base_y is None:
                        if 3.5 < ty - ay < 10.5 and ax - 1.5 <= tx <= arrow_end_x + 8.5 and ts >= 8:
                            base_y = ty
                            target.append(chars[k])
                            k += 1
                            continue
                        break
                    # Subsequent target base token or attached sub/superscript within arrow x-span
                    if ts >= 8 and abs(ty - base_y) < 1.2 and tx <= arrow_end_x + 8.5:
                        target.append(chars[k])
                        k += 1
                    elif ts < 8 and abs(ty - base_y) < 6.0 and tx <= arrow_end_x + 12.0 and target:
                        target.append(chars[k])
                        k += 1
                    else:
                        break
                if target:
                    if len(target) == 1 and num_dashes == 1 and target[0][4] == 'ceoi' and len(target[0][3]) == 1 and target[0][3].islower() and abs(ax - target[0][0]) < 4.5:
                        cmd = r'\vec{' + target[0][3] + '}'
                    else:
                        cmd = r'\overrightarrow{' + line(target) + '}'
                    chars[i:k] = [(target[0][0], base_y, 10, cmd, 'combo')]
                    i += 1
                    continue
        i += 1

    # Process horizontal bars from shortest to longest (inner bars first)
    for bar in sorted(bars, key=lambda a: a[2] - a[0]):
        x, y, r, _ = bar
        # First check if this is a radical bar (preceded by a 'SQ' glyph at matching y),
        # searching only characters BELOW y so a fraction numerator above cannot trigger 'cross'.
        sq_candidates = [
            si for si, (a, b, s, t, f) in enumerate(chars)
            if t == 'SQ' and x - 16 < a <= x + 1 and abs(b - y) < 5.5
        ]
        if sq_candidates:
            sq_i = max(sq_candidates, key=lambda si: chars[si][0])
            has_inner_bar = any(
                tuple(b2) not in bars_used and b2 != bar
                and b2[0] >= x - 2.0 and b2[2] <= r + 2.0 and y < b2[1] < y + 26.0
                for b2 in bars
            )
            if not has_inner_bar:
                sq_y_win = 21.0 if chars[sq_i][4] == 'cesq' else 18.0
                sub_idx = [i for i, (a, b, s, t, f) in enumerate(chars) if i > sq_i and x - 0.35 < a < r - 0.25 and 0 < b - y < sq_y_win]
                if sub_idx and min(sub_idx) == sq_i + 1 and max(sub_idx) - min(sub_idx) + 1 == len(sub_idx):
                    part = chars[min(sub_idx):max(sub_idx) + 1]
                    mains = [v[1] for v in part if v[2] >= 8 and v[4] != 'combo']
                    combos = [v[1] for v in part if v[4] == 'combo']
                    base = mains[0] if mains else (combos[0] if combos else part[0][1])
                    root_idx = ''
                    start_l = sq_i
                    k = sq_i - 1
                    while k >= 0 and chars[k][2] < 8 and chars[k][1] < base - 1.5 and chars[k][0] < chars[sq_i][0] + 2:
                        k -= 1
                    k += 1
                    if k < sq_i:
                        prev_tok = chars[k - 1][3] if k > 0 else None
                        prev_is_subq = (k == 3 and chars[0][3] == '(' and re.fullmatch(r'[1-9]', chars[1][3]) and chars[2][3] == ')')
                        prev_is_delim = prev_is_subq or prev_tok is None or prev_tok in ('(', '+', '-', '=', ',', r'\times ', r'\cdot ', r'\div ', r'\pm ', r'\leqq ', r'\geqq ', '<', '>', r'\to ', r'\Rightarrow ', '[', r'\{', '：', ':')
                        if prev_is_delim:
                            root_idx = '[' + line(chars[k:sq_i]) + ']'
                            start_l = k
                    chars[start_l:max(sub_idx) + 1] = [(chars[start_l][0], base, 10, r'\sqrt' + root_idx + '{' + line(part) + '}', 'combo')]
                    bars_used.add(tuple(bar))
                    continue

        idx = [i for i, (a, b, s, t, f) in enumerate(chars) if x - 0.35 < a < r - 0.25 and abs(b - y) < 14]
        # Narrow window for small script-size bars (e.g. fractions inside \int limits or exponents)
        if idx and (max(idx) - min(idx) + 1 != len(idx)):
            idx_small = [i for i, (a, b, s, t, f) in enumerate(chars) if x - 0.35 < a < r - 0.25 and abs(b - y) < 8.5]
            if idx_small and (max(idx_small) - min(idx_small) + 1 == len(idx_small)):
                idx = idx_small
        if not idx:
            continue
        l, h = min(idx), max(idx) + 1
        check(h - l == len(idx), 'cross')
        part = chars[l:h]
        # Case 1 (fallback): radical bar (preceded by SQ glyph)
        if l and chars[l - 1][3] == 'SQ' and abs(chars[l - 1][0] - x) < 16:
            check(all(b > y for a, b, s, t, f in part), 'sqrt')
            base = next((v[1] for v in part if v[2] >= 8), part[0][1])
            root_idx = ''
            start_l = l - 1
            k = l - 2
            while k >= 0 and chars[k][2] < 8 and chars[k][1] < base - 1.5 and chars[k][0] < chars[l - 1][0] + 2:
                k -= 1
            k += 1
            if k < l - 1:
                prev_tok = chars[k - 1][3] if k > 0 else None
                prev_is_subq = (k == 3 and chars[0][3] == '(' and re.fullmatch(r'[1-9]', chars[1][3]) and chars[2][3] == ')')
                prev_is_delim = prev_is_subq or prev_tok is None or prev_tok in ('(', '+', '-', '=', ',', r'\times ', r'\cdot ', r'\div ', r'\pm ', r'\leqq ', r'\geqq ', '<', '>', r'\to ', r'\Rightarrow ', '[', r'\{', '：', ':')
                if prev_is_delim:
                    root_idx = '[' + line(chars[k:l - 1]) + ']'
                    start_l = k
            chars[start_l:h] = [(chars[start_l][0], base, 10, r'\sqrt' + root_idx + '{' + line(part) + '}', 'combo')]
            bars_used.add(tuple(bar))
            continue
        # Case 2: fraction bar (chars both above and below y)
        top = [v for v in part if v[1] < y]
        bot = [v for v in part if v[1] > y]
        if top and not bot:
            # Bar likely belongs to a later line below these chars; leave unused for that line.
            continue
        if top and bot:
            check(top + bot == part, 'frac')
            dy = bot[0][1] - top[0][1]
            min_dy = 5.5 if (all(v[2] < 8 for v in top) and all(v[2] < 8 for v in bot)) else 7.0
            check(min_dy <= dy < 25.0, 'frac')
            base_s = 7 if all(v[2] < 8 for v in part) else 10
            frac_cmd = r'\frac{' if base_s < 8 else r'\dfrac{'
            chars[l:h] = [(x, y + (2.5 if base_s < 8 else 3.58), base_s, frac_cmd + line(top) + '}{' + line(bot) + '}', 'combo')]
            bars_used.add(tuple(bar))
            continue
        # Case 3: overline (conjugate \overline{z}, \overline{AB}, etc.)
        if not top and bot and len(bot) <= 8 and (r - x) < 60:
            dy_min = min(v[1] - y for v in bot)
            if 5.0 < dy_min < 10.5:
                base = next((v[1] for v in bot if v[2] >= 8), bot[0][1])
                chars[l:h] = [(x, base, 10, r'\overline{' + line(bot) + '}', 'combo')]
                bars_used.add(tuple(bar))
                continue
        raise ValueError('frac')

    # Handle \sum and \int limits
    while any(v[3] in ('INTEGRAL', 'SUMOP') for v in chars):
        i = next(i for i, v in enumerate(chars) if v[3] in ('INTEGRAL', 'SUMOP'))
        a, b, sz, op, f = chars[i]
        j = i + 1
        if op == 'SUMOP':
            l = i
            while l and chars[l - 1][2] < 8 and abs(chars[l - 1][1] - b + 2) < 2.2:
                l -= 1
            while j < len(chars) and chars[j][2] < 8 and abs(chars[j][1] - b - 15) < 2.2:
                j += 1
            check(l < i and j > i + 1, 'sum')
            chars[l:j] = [(a, b + 7.7, 10, r'\displaystyle\sum_{' + line(chars[i + 1:j]) + '}^{' + line(chars[l:i]) + '}', 'combo')]
        else:
            while j < len(chars) and chars[j][2] < 8 and 0 < chars[j][1] - b < 22:
                j += 1
            items = chars[i + 1:j]
            bounds = ''
            if items:
                hi = [v for v in items if v[1] - b < 10]
                lo = [v for v in items if v[1] - b > 10]
                check(hi and lo, 'integral')
                bounds = '_{' + line(lo) + '}^{' + line(hi) + '}'
            chars[i:j] = [(a, b + 13, 10, r'\displaystyle\int' + bounds + ' ', 'combo')]

    z = line(chars, allow_left_script=True, add_gaps=True)
    check(not any(v[3] == 'SQ' for v in chars), 'nested')
    check(not re.search(r'[_^]\{[^{}]*\}([_^])\{[^{}]*\}\1', z), 'nested')
    check(not re.search(r'([_^])\{[^{}]*\}\1', z), 'double')
    # Reject stray long ascii words after stripping LaTeX commands and known environments/text
    stripped = re.sub(r'\\(?:begin|end)\{cases\}', '', z)
    stripped = re.sub(r'\\text\{[^{}]*\}', '', stripped)
    stripped = re.sub(r'\\[a-zA-Z]+', '', stripped)
    check(not re.search(r'[a-z]{4,}', stripped), 'word')
    return z.rstrip()


def split_math_by_line(data, bars):
    """Split consecutive math tokens into separate lines when baseline jumps.

    Never split across a horizontal bar (fraction/radical/overline).
    Also split choice labels '(2)'..'(9)' when separated by a large horizontal gap.
    """
    if not data:
        return []
    groups = []
    cur = [data[0]]
    cur_y = data[0][1] if data[0][2] >= 8 else None
    cur_x = data[0][0]
    for idx, item in enumerate(data[1:], 1):
        x, y, s, t, f = item
        if cur_y is None and s >= 8:
            cur_y = y
        jump = False
        if cur_y is not None and s >= 8:
            in_same_bar = any(
                b[0] - 8.0 <= cur_x <= b[2] + 4.0 and b[0] - 8.0 <= x <= b[2] + 4.0
                and abs(cur_y - b[1]) < 18 and abs(y - b[1]) < 18
                for b in bars
            )
            if not in_same_bar and x < cur_x - 25 and abs(y - cur_y) > 13.5:
                jump = True
            # Split multiple-choice items like (1) ...   (2) ... on the same line
            if (not in_same_bar and t == '(' and idx + 2 < len(data)
                    and re.fullmatch(r'[2-9]', data[idx + 1][3]) and data[idx + 2][3] == ')'
                    and x - cur_x > 16 and abs(y - cur_y) < 1.5
                    and any(cur[j][3] == '(' and j + 2 < len(cur) and cur[j + 1][3] in '12345678' and cur[j + 2][3] == ')' for j in range(len(cur)))):
                jump = True
        if jump:
            groups.append(cur)
            cur = [item]
            cur_y = y if s >= 8 else None
        else:
            cur.append(item)
            if s >= 8 and abs(y - (cur_y if cur_y is not None else y)) <= 1.2:
                cur_y = y
        cur_x = x
    if cur:
        groups.append(cur)
    return groups


def elem_xy(typ, val):
    if typ in ('math', 'jp', 'box'):
        return val[0], val[1]
    return None, None


def approx_right(typ, val, right_map=None):
    if typ == 'jp':
        return val[0] + 9.2
    if typ == 'box':
        return val[3] if len(val) >= 4 else val[0] + 20.0
    if typ == 'math':
        x, y, s, t, f = val
        if right_map and (x, y, t) in right_map:
            return right_map[(x, y, t)]
        if s < 8:
            return x + 0.65 * s
        return x + (0.6 * s if t in ('(', ')', ',', '.', ';', ':', '|', 'i', 'l', 'j', '1') else 0.9 * s)
    return 0.0


def _shares_bar(x0, y0, x1, y1, bars):
    return any(
        b[0] - 8.0 <= x0 <= b[2] + 4.0 and b[0] - 8.0 <= x1 <= b[2] + 4.0
        and abs(y0 - b[1]) < 18 and abs(y1 - b[1]) < 18
        for b in bars
    )


def _is_prefix_token(el):
    typ, val = el
    if typ != 'math':
        return False
    t, f = val[3], val[4]
    return t in ('SQ', 'INTEGRAL', 'SUMOP') or (f == 'ceosy' and t in ('-', r'\to '))


def collapse_cases(resolved, bars, bars_used, right_map):
    """Collapse tall left-brace muparen_cases systems/piecewise definitions into \\begin{cases}."""
    out = []
    i = 0
    n = len(resolved)
    while i < n:
        typ, val = resolved[i]
        if typ == 'math' and val[4] == 'muparen_cases':
            bx, by = val[0], val[1]
            body = []
            seen_above = False
            seen_below = False
            j = i + 1
            while j < n:
                et, ev = resolved[j]
                ex, ey = elem_xy(et, ev)
                if ex is None or ex <= bx + 2:
                    break
                if abs(ey - by) > 38:
                    break
                if seen_above and seen_below and abs(ey - by) < 2.2:
                    break
                if ey < by - 2.5:
                    seen_above = True
                elif ey > by + 2.5:
                    seen_below = True
                body.append((et, ev))
                j += 1
            if seen_above and seen_below and body:
                # Cluster body elements into rows by y, never splitting across a horizontal bar
                rows = []
                cur_row = [body[0]]
                cur_y = elem_xy(*body[0])[1]
                cur_x = elem_xy(*body[0])[0]
                for item in body[1:]:
                    ex, ey = elem_xy(*item)
                    es = item[1][2] if item[0] == 'math' else 10
                    in_same_bar = _shares_bar(cur_x, cur_y, ex, ey, bars)
                    if es >= 8 and not in_same_bar and abs(ey - cur_y) > 8.0:
                        rows.append(cur_row)
                        cur_row = [item]
                        cur_y = ey
                    else:
                        cur_row.append(item)
                        if es >= 8 and abs(ey - cur_y) <= 1.2:
                            cur_y = ey
                    cur_x = ex
                rows.append(cur_row)
                if 2 <= len(rows) <= 5 and all(rows):
                    saved_used = set(bars_used)
                    try:
                        def fmt_row_part(items):
                            rparts = []
                            for rtyp, rgroup in groupby(items, key=lambda v: v[0]):
                                rdata = [e[1] for e in rgroup]
                                if rtyp == 'jp':
                                    txt = ''.join(v[2] for v in rdata)
                                    rparts.append(r'\text{' + txt + '}')
                                elif rtyp == 'box':
                                    rparts.append(''.join(r'\text{' + v[2] + '}' for v in rdata))
                                else:
                                    sub = [
                                        b for b in bars
                                        if tuple(b) not in bars_used
                                        and any(b[0] - 0.35 < v[0] < b[2] - 0.25 and 0 < v[1] - b[1] < 14 for v in rdata)
                                    ]
                                    rparts.append(format_math(rdata, sub, bars_used, right_map))
                            return ''.join(rparts)

                        row_splits = []
                        split_xs = []
                        for row in rows:
                            split_at = None
                            prev_r = approx_right(*row[0], right_map)
                            px0, py0 = elem_xy(*row[0])
                            for ri in range(1, len(row)):
                                ex, ey = elem_xy(*row[ri])
                                in_bar = _shares_bar(px0, py0, ex, ey, bars)
                                if not in_bar and not _is_prefix_token(row[ri - 1]) and (ex - prev_r) > 9.5:
                                    split_at = ri
                                    split_xs.append(ex)
                                    break
                                r_here = approx_right(*row[ri], right_map)
                                if r_here > prev_r:
                                    prev_r = r_here
                                px0, py0 = ex, ey
                            row_splits.append(split_at)
                        # If a common alignment column was found (e.g. '(' at x=233.2), snap any unsplit row
                        # that has a '(' or JP text starting at that exact x coordinate.
                        if split_xs:
                            col_x = sorted(split_xs)[len(split_xs) // 2]
                            for idx_r, (row, sp) in enumerate(zip(rows, row_splits)):
                                if sp is None:
                                    for ri in range(1, len(row)):
                                        ex, _ = elem_xy(*row[ri])
                                        et, ev = row[ri]
                                        if abs(ex - col_x) < 2.5 and (et == 'jp' or (et == 'math' and ev[3] == '(')):
                                            row_splits[idx_r] = ri
                                            break
                        fmt_rows = []
                        for row, split_at in zip(rows, row_splits):
                            if split_at is not None:
                                left_s = fmt_row_part(row[:split_at])
                                right_s = fmt_row_part(row[split_at:])
                                fmt_rows.append(left_s + ' & ' + right_s)
                            else:
                                fmt_rows.append(fmt_row_part(row))
                        cases_tex = r'\begin{cases}' + r' \\ '.join(fmt_rows) + r'\end{cases}'
                        max_x = max(approx_right(et, ev, right_map) for et, ev in body)
                        right_map[(bx, by, cases_tex)] = max_x
                        out.append(('math', (bx, by, 10, cases_tex, 'combo')))
                        i = j
                        continue
                    except ValueError:
                        bars_used.clear()
                        bars_used.update(saved_used)
        out.append((typ, val))
        i += 1
    return out


def _effective_y(resolved, idx):
    """For prefix tokens (SQ, SUMOP, INTEGRAL, vector arrows), peek ahead to the base token's y."""
    typ, val = resolved[idx]
    if _is_prefix_token((typ, val)):
        for k in range(idx + 1, min(len(resolved), idx + 7)):
            kt, kv = resolved[k]
            if not _is_prefix_token((kt, kv)):
                ks = kv[2] if kt == 'math' else 10
                if ks >= 8:
                    return kv[1]
    return val[1]


def _line_start_y(resolved, idx):
    """Determine baseline y when starting a new visual line at resolved[idx]."""
    typ, val = resolved[idx]
    if typ == 'math' and val[2] < 8:
        ev_y = val[1]
        for k in range(idx + 1, min(len(resolved), idx + 6)):
            kt, kv = resolved[k]
            if kt == 'math' and kv[3] == 'SUMOP' and abs(ev_y - kv[1] + 2.0) < 3.5:
                return _effective_y(resolved, k)
            if (kt != 'math' or kv[2] >= 8) and not _is_prefix_token((kt, kv)):
                if abs(kv[1] - ev_y) < 5.0:
                    return kv[1]
                break
        return ev_y
    return _effective_y(resolved, idx)


def split_resolved_into_lines(resolved, bars):
    """Split resolved stream into visual lines using per-token (x, y) coordinates."""
    if not resolved:
        return []
    lines = []
    cur = [resolved[0]]
    line_y = _line_start_y(resolved, 0)
    prev_x, prev_y = elem_xy(*resolved[0])
    for idx in range(1, len(resolved)):
        el = resolved[idx]
        et, ev = el
        ex, ey = elem_xy(et, ev)
        is_small = (et == 'math' and ev[2] < 8)
        prev_el = resolved[idx - 1]
        in_bar = _shares_bar(prev_x, line_y, ex, ey, bars)
        new_line = False
        if not is_small and not in_bar and not _is_prefix_token(prev_el):
            eff_y = _effective_y(resolved, idx)
            if (eff_y - line_y > 12.0 and ex < prev_x - 10.0) or (eff_y - line_y > 15.0):
                new_line = True
        elif is_small and not in_bar and not _is_prefix_token(prev_el):
            if ey - line_y > 12.0 and ex < prev_x - 25.0:
                new_line = True
        if new_line:
            moved = []
            # If starting a new line with SUMOP, pull its preceding small upper-limit tokens along
            if et == 'math' and ev[3] == 'SUMOP':
                while (cur and cur[-1][0] == 'math' and cur[-1][1][2] < 8
                       and abs(cur[-1][1][1] - ev[1] + 2.0) < 3.5):
                    moved.insert(0, cur.pop())
            if cur:
                lines.append(cur)
            cur = moved + [el]
            line_y = _line_start_y(resolved, idx)
        else:
            cur.append(el)
            if not is_small and not _is_prefix_token(el) and abs(ey - line_y) <= 1.5:
                line_y = ey
        prev_x, prev_y = ex, ey
    lines.append(cur)
    return lines


def solve(p, is_first_page=True):
    check(not p['imgs'], 'image')
    if is_first_page:
        draws = [d for d in p['draws'][4:] if d['col'] != [.5, .5, .5]]
    else:
        draws = [
            d for d in p['draws']
            if d['col'] != [.5, .5, .5] and not (d['t'] == 'f' and d['rect'][2] - d['rect'][0] > 480)
        ]
    boxes, bars, verts, other = extract_boxes(draws)

    # Any leftover non-horizontal, non-vertical strokes mean a real figure/curve/table
    for d in other:
        raise ValueError('figure')
    for x0, y0, x1, y1 in bars:
        check(x1 - x0 < 175, 'figure')
    for x, y, b in verts:
        check(8 < b - y < 40, 'figure')

    elements = []
    seen_boxes = {}  # box -> list of chars

    for s in p['spans']:
        if s['col'] in ([1, 1, 1], [.5, .5, .5]):
            continue
        check(s['col'] == [0, 0, 0], 'color')
        f = s['f']
        text = ''.join(chr(v[0]) for v in s['ch'])
        if text == '問題' and not elements:
            continue
        for u, g, x, y, *_ in s['ch']:
            c = chr(u)
            if f.startswith('Harano') and s['s'] < 6:
                continue  # skip furigana
            box = next((bb for bb in boxes if bb[0] - 0.5 <= x <= bb[2] - 0.5 and bb[1] + 0.5 < y < bb[3] + 0.5), None)
            if box is not None:
                if f == 'muparen':
                    c = token(f, c)
                elif f == 'ceor' and c == '%':
                    c = r'\%'
                elif f == 'marua':
                    c = MARUA[c] if c in MARUA else MARUA_BY_G.get(g, c)
                elif f == 'nmaru' and c == '*':
                    c = '⓪'
                elif f == 'ceosy' and c == '°':
                    c = '○'
                elif f == 'mara' and c in MARA:
                    c = MARA[c]
                elif f == 'kigob' and c in KIGOB:
                    c = KIGOB[c]
                elif f == 'kigok' and c in KIGOK:
                    c = KIGOK[c]
                check(re.fullmatch(r'[ぁ-んァ-ヶア-ン0-9０-９A-Za-z（）()　⓪①-⑳㉑㉒ⓐ-ⓔ○]|\\\%', c), 'box')
                if box not in seen_boxes:
                    seen_boxes[box] = []
                    elements.append(('box_ref', box))
                seen_boxes[box].append(c)
                continue
            if f == 'kigob' and c in KIGOB:
                elements.append(('jp', (x, y, KIGOB[c])))
                continue
            if f == 'kigok' and c in KIGOK:
                elements.append(('jp', (x, y, KIGOK[c])))
                continue
            if f == 'marua' and (c in MARUA or g in MARUA_BY_G):
                elements.append(('jp', (x, y, MARUA[c] if c in MARUA else MARUA_BY_G[g])))
                continue
            if f == 'nmaru' and 1 <= g <= 10:
                elements.append(('jp', (x, y, chr(0x2460 + g - 1) if g < 10 else '⓪')))
                continue
            if f == 'mara' and c in MARA:
                elements.append(('jp', (x, y, MARA[c])))
                continue
            if f.startswith('Harano'):
                check(ord(c) > 127 and c != '', 'text')
                elements.append(('jp', (x, y, c)))
            else:
                if f == 'muparen':
                    if c in 'VWXY[\\_':
                        tok_f = 'muparen_cases'
                    elif c in MUPAREN_LPAREN | set('STU') | MUPAREN_LBRACK | MUPAREN_LFLOOR:
                        tok_f = 'muparen_L'
                    elif c in MUPAREN_RPAREN | MUPAREN_RBRACE | MUPAREN_RBRACK | MUPAREN_RFLOOR:
                        tok_f = 'muparen_R'
                    else:
                        tok_f = f
                else:
                    tok_f = f
                elements.append(('math', (x, y, s['s'], token(f, c), tok_f)))

    check(len(seen_boxes) == len(boxes), 'emptybox')

    # Convert box_ref into inline math boxes if surrounded by math or inside a fraction,
    # otherwise into text boxes (storing bx1 for accurate right-edge span).
    right_map = {}
    resolved = []
    for idx, (typ, val) in enumerate(elements):
        if typ == 'box_ref':
            bx0, by0, bx1, by1 = val
            content = ''.join(seen_boxes[val]).strip()
            box_tex = r'\fbox{\strut ' + content + '}'
            prev_t = elements[idx - 1][0] if idx > 0 else None
            next_t = elements[idx + 1][0] if idx + 1 < len(elements) else None
            in_bar = any(b[0] - 2 < bx0 and bx1 < b[2] + 2 and abs((by0 + by1) / 2 - b[1]) < 18 for b in bars)
            if in_bar or (prev_t == 'math' and next_t == 'math'):
                box_math_tex = r'\text{' + box_tex + '}'
                by_mid = (by0 + by1) / 2 + 3.5
                right_map[(bx0, by_mid, box_math_tex)] = bx1
                resolved.append(('math', (bx0, by_mid, 10, box_math_tex, 'box')))
            else:
                resolved.append(('box', (bx0, (by0 + by1) / 2 + 3.5, box_tex, bx1)))
        else:
            resolved.append((typ, val))

    # Collapse ceosy '°' (\bigcirc) directly enclosing a katakana (e.g. ア -> ㋐)
    collapsed = []
    ri = 0
    while ri < len(resolved):
        if (ri + 1 < len(resolved)
                and resolved[ri][0] == 'math' and resolved[ri][1][4] == 'ceosy' and resolved[ri][1][3] == r'\bigcirc '
                and resolved[ri + 1][0] == 'jp' and resolved[ri + 1][1][2] in CIRCLED_KATAKANA):
            x1, y1 = resolved[ri][1][0], resolved[ri][1][1]
            x2, y2, ch2 = resolved[ri + 1][1]
            if 0.0 <= x2 - x1 <= 3.5 and abs(y2 - y1) <= 1.5:
                collapsed.append(('jp', (x1, y1, CIRCLED_KATAKANA[ch2])))
                ri += 2
                continue
        collapsed.append(resolved[ri])
        ri += 1
    resolved = collapsed

    # Pair vertical delimiter segments (absolute value bars |...|)
    for (y, b), vs in groupby(sorted(verts, key=lambda v: (v[1], v[2], v[0])), key=lambda v: v[1:]):
        xs = [v[0] for v in vs]
        check(len(xs) % 2 == 0, 'vertical')
        for x, r in zip(xs[::2], xs[1::2]):
            idx = [i for i, (t, c) in enumerate(resolved) if t == 'math' and x < c[0] < r and y < c[1] < b]
            check(idx and idx[-1] - idx[0] + 1 == len(idx), 'abs')
            l, h = idx[0], idx[-1] + 1
            overlaps_bar = any(b0[0] - 0.5 < r and b0[2] + 0.5 > x and y < b0[1] < b for b0 in bars)
            base = None
            if not overlaps_bar:
                for ii in range(l, h):
                    tv, cv = resolved[ii]
                    if tv == 'math' and cv[2] >= 8 and not (cv[4] == 'ceosy' and cv[3] in ('-', r'\to ')):
                        base = cv[1]
                        break
            if base is None:
                base = (b + y) / 2 + 3.58
            delim_s = max((resolved[ii][1][2] for ii in range(l, h) if resolved[ii][0] == 'math'), default=10)
            if delim_s < 8:
                base = resolved[l][1][1]
            if b - y > 18.0:
                l_tok, r_tok = r'\left\lvert ', r'\right\rvert '
            else:
                l_tok, r_tok = r'\lvert ', r'\rvert '
            resolved.insert(h, ('math', (r, base, delim_s, r_tok, 'delim')))
            resolved.insert(l, ('math', (x, base, delim_s, l_tok, 'delim')))

    bars_used = set()
    resolved = collapse_cases(resolved, bars, bars_used, right_map)

    # Split resolved stream into visual lines BEFORE grouping by type
    visual_lines = split_resolved_into_lines(resolved, bars)
    line_infos = []
    for vline in visual_lines:
        min_x = min(elem_xy(t, v)[0] for t, v in vline)
        max_x = max(approx_right(t, v, right_map) for t, v in vline)
        main_ys = [
            v[1] for t, v in vline
            if not _is_prefix_token((t, v)) and (t != 'math' or v[2] >= 8)
        ]
        line_y = main_ys[0] if main_ys else elem_xy(*vline[0])[1]

        chunks = []
        raw_parts = []
        chunk_types = []
        prev_chunk_max_x = None
        for typ, group in groupby(vline, key=lambda v: v[0]):
            glist = list(group)
            data = [e[1] for e in glist]
            chunk_min_x = elem_xy(*glist[0])[0]
            chunk_max_x = max(approx_right(t, v, right_map) for t, v in glist)
            sep = ''
            if prev_chunk_max_x is not None:
                gap = chunk_min_x - prev_chunk_max_x
                if gap > 22.0:
                    sep = r'\qquad '
                elif gap > 9.0:
                    sep = r'\quad '
            if typ == 'box':
                txt = ''.join(v[2] for v in data)
                chunks.append(sep + txt)
                raw_parts.append(txt)
                chunk_types.append('box')
            elif typ == 'jp':
                jp_parts = []
                for k, v in enumerate(data):
                    if k > 0:
                        gap = v[0] - (data[k - 1][0] + 9.2)
                        if gap > 22.0:
                            jp_parts.append(r'\qquad ')
                        elif gap > 12.0:
                            jp_parts.append(r'\quad ')
                    jp_parts.append(v[2])
                txt = ''.join(jp_parts)
                chunks.append(sep + txt)
                raw_parts.append(''.join(v[2] for v in data))
                chunk_types.append('jp')
            else:
                # Keep horizontal choice splitting (e.g. (1) ...   (2) ... on one line)
                m_groups = split_math_by_line(data, bars)
                m_parts = []
                for mi, ldata in enumerate(m_groups):
                    sub = [
                        b for b in bars
                        if tuple(b) not in bars_used
                        and any(b[0] - 0.35 < v[0] < b[2] - 0.25 and 0 < v[1] - b[1] < 14 for v in ldata)
                    ]
                    z = format_math(ldata, sub, bars_used, right_map)
                    if mi > 0:
                        m_parts.append('\n\\par\\smallskip\\noindent ' + r'\(' + z + r'\)')
                    else:
                        m_parts.append(r'\(' + z + r'\)')
                    raw_parts.append(z)
                chunks.append(sep + ''.join(m_parts))
                chunk_types.append('math')
            prev_chunk_max_x = chunk_max_x

        raw_str = ''.join(raw_parts).strip()
        line_tex = ''.join(chunks)
        is_pure_math = (
            len(chunk_types) == 1
            and chunk_types[0] == 'math'
            and '\n\\par\\' not in line_tex
            and line_tex.startswith(r'\(')
            and line_tex.endswith(r'\)')
        )
        starts_subq = bool(min_x < 68.0 and line_y > 80.0 and re.match(r'^\([1-9]\)', raw_str))
        starts_subitem = bool(
            not starts_subq and re.match(
                r'^(?:\((?:i|ii|iii|iv|v|I|II|III|IV|V|\\ast\s*|\*|ア|イ|ウ|エ|オ)\)|[①-⑨]|[1-9]\.|条件|（規則）|・|●|■|【)',
                raw_str,
            )
        )
        is_eq_label = bool(re.match(r'^[A-Za-z](?:_\{[^}]+\})?[：:]', raw_str))
        is_indented = bool(min_x >= 86.0 and len(line_infos) > 0)
        line_infos.append({
            'min_x': min_x,
            'max_x': max_x,
            'y': line_y,
            'tex': line_tex,
            'raw': raw_str,
            'is_pure_math': is_pure_math,
            'starts_subq': starts_subq,
            'starts_subitem': starts_subitem,
            'is_eq_label': is_eq_label,
            'is_indented': is_indented,
            'raw_end_period': raw_str.endswith(('。', '？', '！')),
            'was_display': False,
            'was_bracket_display': False,
        })

    # Format leading '(k)' cleanly with \quad
    def fmt_subq(tex):
        m = re.match(r'^\\\(([1-9])\\\)', tex)
        if m:
            return f'({m.group(1)})\\quad ' + tex[m.end():].lstrip()
        m2 = re.match(r'^\\\(\(([1-9])\)', tex)
        if m2:
            rest = tex[m2.end():]
            if rest.startswith(r'\)'):
                return f'({m2.group(1)})\\quad ' + rest[2:].lstrip()
            return f'({m2.group(1)})\\quad \\(' + rest
        return tex

    out = []
    for li, L in enumerate(line_infos):
        if li == 0:
            out.append(fmt_subq(L['tex']) if L['starts_subq'] else L['tex'])
            continue
        prev = line_infos[li - 1]
        dy = L['y'] - prev['y']
        if L['starts_subq']:
            prefix = '\n\\medskip\\noindent ' if prev['was_bracket_display'] else '\n\\par\\medskip\\noindent '
            out.append(prefix + fmt_subq(L['tex']))
            continue
        # Rule 2: indented display / rule / equation block (not a wrapped continuation of a full-width line)
        is_wrapped_after_full = (prev['max_x'] >= 505 and dy < 19.5 and not prev['raw_end_period'])
        next_eq_label = (li + 1 < len(line_infos) and line_infos[li + 1]['is_eq_label'] and line_infos[li + 1]['is_indented'])
        if L['is_indented'] and not is_wrapped_after_full:
            if L['is_pure_math'] and (L['max_x'] - L['min_x']) < 370 and not L['is_eq_label'] and not prev['is_eq_label'] and not next_eq_label and not re.search(r'[①-⑨]', L['raw']):
                inner = L['tex'][2:-2]
                out.append('\n\\[' + inner + '\\]\n')
                L['was_display'] = True
                L['was_bracket_display'] = True
            else:
                out.append('\n\\par\\smallskip\\noindent\\hspace*{1.5em}' + L['tex'])
                L['was_display'] = True
            continue
        # Rule 3: sub-items like (i), (ii), 条件(C), 条件(D), 1., 2.
        if L['starts_subitem']:
            if L['min_x'] >= 70.0:
                out.append('\n\\par\\smallskip\\noindent\\hspace*{1em}' + L['tex'])
            else:
                out.append('\n\\par\\smallskip\\noindent ' + L['tex'])
            continue
        # Rule 4: immediately following a display block
        if prev['was_display']:
            if prev['was_bracket_display']:
                out.append('\\noindent ' + L['tex'])
            else:
                out.append('\n\\par\\smallskip\\noindent ' + L['tex'])
            continue
        # Rule 5: wrapped prose continuation — join seamlessly
        if prev['max_x'] >= 498 or (prev['max_x'] >= 468 and dy < 19.5 and not prev['raw_end_period']):
            out.append(L['tex'])
            continue
        # Rule 6: intentional short-line break
        if dy >= 22.5:
            out.append('\n\\par\\medskip\\noindent ' + L['tex'])
        else:
            out.append('\n\\par\\smallskip\\noindent ' + L['tex'])

    check(len(bars) == len(bars_used), 'rule')
    t = ''.join(out).strip()
    check(not re.search('下図|右図|次の図|左図|下の図|次の表', t), 'figure-ref')
    check(not re.search(r'\\(?:cos|sin|tan|log|lim|arg) [a-zA-Z]{4}', t), 'operator')
    check(t and '大学' not in t and '年度' not in t, 'meta')
    return t


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    native = json.loads((ROOT / 'native.json').read_text()) if (ROOT / 'native.json').exists() else {}
    rejected = {}
    done = []
    with zipfile.ZipFile(ROOT / 'trace.zip') as z:
        for filename in sorted(z.namelist()):
            key = Path(filename).stem
            if native.get(key) == 'manual':
                continue
            try:
                data = json.loads(z.read(filename))
                page_texts = [solve(pg, is_first_page=(pi == 0)) for pi, pg in enumerate(data['pages'])]
                t = '\n\\par\\medskip\\noindent '.join(page_texts)
                (out / (key + '.tex')).write_text(t + '\n', encoding='utf-8')
                done.append(key)
            except (ValueError, StopIteration) as ex:
                rejected[key] = str(ex)
    print(f'converted={len(done)} skipped={len(rejected)}')
    print(collections.Counter(rejected.values()).most_common(25))
    (out / 'skipped.json').write_text(json.dumps(rejected, ensure_ascii=False, indent=1), encoding='utf-8')
    (out / 'done.json').write_text(json.dumps(done, ensure_ascii=False, indent=1), encoding='utf-8')


if __name__ == '__main__':
    main()
