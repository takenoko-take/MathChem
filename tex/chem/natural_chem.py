"""Convert pure-text, zero-corruption vector-SVG university chemistry items to natural LaTeX.

Writes candidate .tex files to the given output directory without modifying
live files in tex/chem/. Strictly clips to each SVG's viewBox and rejects any
item containing images, replacement chars (\ufffd), missing data-text, curves,
tables, chemical structures, or unexplained visible paths.
"""
import collections
import hashlib
import html
import json
import re
import sys
import unicodedata
from pathlib import Path

# Visually verified full-d MD5[:12] -> char map for university chemistry \ufffd glyphs
UNIV_UFFFD_MAP = {
    '2ad8007c00b7': '－', 'e331f1392ea0': '1', 'c21416b14f06': '(', '21300d7c1175': ')',
    'b34c53f4e2f2': 'Δ', 'ea97f5798b83': '[', 'e5a80cdf966f': ']', 'b0ccf89f7a8c': 'ウ',
    '0dce3cafc97d': '気', '6d191fbc4305': 'α', '36cf88d4e06e': 'β', '8d5eb6798df2': ':',
    '71c13e502063': '2', '191fcb3cb99d': '3', 'df45632554db': '4', '3e04b8783ac6': '6',
    '518029ba85ec': '7', 'ac01124ef401': '8', '7e98095a11be': '9', '1d254a2d2fe6': '容',
    '22855f13f9f1': '器', '4eaf29a7031e': '0', '4f653ab41465': 'm', 'b696093d5302': 'o',
    'c5d84765430f': 'l', 'cc829a429c4a': 'ア', '7d3c539495f2': 'イ', '8398aa101485': '時',
    '78938d12fc6c': '間', 'b4112dcccfb0': '[', '1f9f76e82135': '分', '8630c45c6c55': ']',
    '400c5689a43b': '圧', '53a0d6c44401': '泡', '0a639003dc5f': '√', '801b306660ce': '0',
    '4eaff3cfa86e': 'コ', '83f6da2282e3': 'ッ', 'fce5d2233d1a': 'ク', '4b6e7d06f467': 'A',
    'fcc1628c7a0f': 'B', 'cbd19ffc9e3a': '酸', '022adadad311': '素', 'a75c57e7c0f5': '9',
    'ef6980cedce9': '.', 'dba8a3eb7bcc': '×', '2edef11109ab': '1', 'c88d6f88cfa8': '－',
    '4981594c5708': '2', '576fecc64296': 'プ', '0403751d9dfc': 'ロ', '19a07c48548a': 'パ',
    'ebe31088b6c1': 'ン', 'c7f5efb63629': 'X', '963efbbc7179': '点', 'bc95d41ea136': '火',
    'bffc5ffcf527': '装', 'fdd450d11155': '置', '029f715a9969': '5', '745eb73ed10b': '大',
    'c2e12d9734f0': '蒸', 'ac8972218d86': '(', 'f1da31710111': '体', '34af6c90bd2a': '積',
    '4dd330da2c18': '3', 'a85d51bcea5d': '.', 'edfdf09ab3a3': '6', '4776501cc25c': '×',
    '5e3d8416912b': '1', '25a4285c984f': '0', '1dec31bb5457': '－', '89f306c0be3a': '4',
    '3b930fd697b6': 'L', '99ad84c36c62': ')',
}

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]

# Element symbols for conservative \ce{} wrapping (1-2 letter IUPAC symbols)
ELEMENTS = {
    'H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne',
    'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar', 'K', 'Ca',
    'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn',
    'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr', 'Rb', 'Sr', 'Y', 'Zr',
    'Ag', 'Cd', 'In', 'Sn', 'Sb', 'Te', 'I', 'Xe', 'Cs', 'Ba',
    'Pt', 'Au', 'Hg', 'Pb', 'Bi', 'Rn', 'Ra', 'U',
}

# Normalize uncommon minus/dash/space glyphs
MINUS_CHARS = {'–', '−', '‐', '‑', '‒', '－'}
SPACE_CHARS = {' ', '\u00a0', '\u2002', '\u2003', '\u2009', '\u200a', '\u200b', '\u3000'}


def check(ok, msg):
    if not ok:
        raise ValueError(msg)


def parse_matrix(tag):
    m = re.search(r'transform="matrix\(([^)]+)\)"', tag)
    if not m:
        return (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    vals = list(map(float, m[1].replace(',', ' ').split()))
    return tuple(vals) if len(vals) == 6 else None


def path_bbox(d, mat):
    """Compute axis-aligned bbox of an H/V-only SVG path after applying matrix."""
    a, b, c, e, tx, ty = mat
    tokens = re.findall(r'[MLHVZmlhvz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?', d)
    if not tokens:
        return None, False
    # Check for disallowed commands
    if re.search(r'[CcQqSsTtAa]', d):
        return None, False
    pts = []
    segs = []
    cx = cy = 0.0
    sx = sy = 0.0
    prev_p = None
    i = 0
    cmd = None
    while i < len(tokens):
        t = tokens[i]
        if t.isalpha():
            cmd = t
            i += 1
            if cmd in 'Zz':
                if prev_p is not None:
                    p0 = prev_p
                    p1 = (a * sx + c * sy + tx, b * sx + e * sy + ty)
                    segs.append((p0, p1))
                cx, cy = sx, sy
                prev_p = (a * cx + c * cy + tx, b * cx + e * cy + ty)
            continue
        move = False
        if cmd == 'M':
            cx, cy = float(tokens[i]), float(tokens[i + 1])
            sx, sy = cx, cy
            i += 2
            cmd = 'L'
            move = True
        elif cmd == 'm':
            cx += float(tokens[i])
            cy += float(tokens[i + 1])
            sx, sy = cx, cy
            i += 2
            cmd = 'l'
            move = True
        elif cmd == 'L':
            cx, cy = float(tokens[i]), float(tokens[i + 1])
            i += 2
        elif cmd == 'l':
            cx += float(tokens[i])
            cy += float(tokens[i + 1])
            i += 2
        elif cmd == 'H':
            cx = float(tokens[i])
            i += 1
        elif cmd == 'h':
            cx += float(tokens[i])
            i += 1
        elif cmd == 'V':
            cy = float(tokens[i])
            i += 1
        elif cmd == 'v':
            cy += float(tokens[i])
            i += 1
        else:
            return None, False
        p = (a * cx + c * cy + tx, b * cx + e * cy + ty)
        if not move and prev_p is not None:
            # Verify segment is axis-aligned (allow tiny floating error)
            if abs(p[0] - prev_p[0]) > 0.2 and abs(p[1] - prev_p[1]) > 0.2:
                return None, False
            segs.append((prev_p, p))
        pts.append(p)
        prev_p = p
    if not pts:
        return None, False
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return (min(xs), min(ys), max(xs), max(ys)), True


def escape_plain_text(s):
    out = []
    for ch in s:
        if ch == '%':
            out.append(r'\%')
        elif ch == '&':
            out.append(r'\&')
        elif ch == '#':
            out.append(r'\#')
        elif ch == '_':
            out.append(r'\_')
        elif ch == '$':
            out.append(r'\$')
        elif ch == '^':
            out.append(r'\^{}')
        elif ch == '~':
            out.append(r'\textasciitilde{}')
        elif ch == '\\':
            out.append(r'\textbackslash{}')
        elif ch == '{':
            out.append(r'\{')
        elif ch == '}':
            out.append(r'\}')
        elif ch == '℃':
            out.append(r'\(\mathrm{^\circ C}\)')
        elif ch == '°':
            out.append(r'\(^\circ\)')
        elif ch in MINUS_CHARS:
            out.append('-')
        elif ch == '×':
            out.append(r'\(\times\)')
        elif ch == '÷':
            out.append(r'\(\div\)')
        elif ch == '→':
            out.append(r'\(\to\)')
        elif ch == '←':
            out.append(r'\(\leftarrow\)')
        elif ch == '⇒':
            out.append(r'\(\Rightarrow\)')
        elif ch == '↓':
            out.append(r'\(\downarrow\)')
        elif ch == 'Δ':
            out.append(r'\(\Delta\)')
        elif ch == 'α':
            out.append(r'\(\alpha\)')
        elif ch == 'β':
            out.append(r'\(\beta\)')
        elif ch == '√':
            out.append(r'\(\sqrt{}\)')
        elif ch == '\u200a':
            continue
        elif ch in SPACE_CHARS:
            out.append(' ')
        else:
            out.append(ch)
    return ''.join(out)


def norm_script(s):
    s = ''.join('-' if c in MINUS_CHARS else c for c in s)
    s = unicodedata.normalize('NFKC', s)
    s = s.replace('\u200a', '').replace(' ', '').replace('\u3000', '')
    return s


def is_element_seq(text):
    """Return True if text (ASCII letters only) parses cleanly as 1+ IUPAC element symbols."""
    if not text or not re.fullmatch(r'[A-Za-z]+', text):
        return False
    # Single lowercase letter (like choice label 'a', 'b', 'c') is NOT a chemical formula
    if len(text) == 1 and text.islower():
        return False
    # Common non-chemical English words/units
    if text in ('mol', 'Pa', 'mL', 'cm', 'kg', 'mg', 'mm', 'nm', 'pH', 'atm', 'kJ', 'cal', 'min', 'sec', 'or', 'and'):
        return False
    # DP match into ELEMENTS
    n = len(text)
    dp = [False] * (n + 1)
    dp[0] = True
    for i in range(n):
        if not dp[i]:
            continue
        for step in (1, 2):
            if i + step <= n and text[i:i + step] in ELEMENTS:
                dp[i + step] = True
    return dp[n]


def parse_page_elements(svg_path):
    """Extract strictly viewBox-clipped glyphs and simple axis-aligned paths."""
    s = svg_path.read_text(encoding='utf-8')
    vb_m = re.search(r'viewBox="([^"]+)"', s)
    check(vb_m is not None, 'no-viewBox')
    ox, oy, w, h = map(float, vb_m[1].split())

    # Build glyph path lookup from <defs> for exact MD5 \ufffd decoding
    defs_paths = dict(re.findall(r'<path[^>]*\bid="([^"]+)"[^>]*\bd="([^"]+)"', s))

    # Strip defs and clipPath blocks before scanning visible content
    body = re.sub(r'<defs>.*?</defs>', '', s, flags=re.S)
    body = re.sub(r'<clipPath[^>]*>.*?</clipPath>', '', body, flags=re.S)

    # Check images inside viewBox
    for im in re.findall(r'<image [^>]+/?>', body):
        xm = re.search(r'\bx="([^"]+)"', im)
        ym = re.search(r'\by="([^"]+)"', im)
        wm = re.search(r'\bwidth="([^"]+)"', im)
        hm = re.search(r'\bheight="([^"]+)"', im)
        if xm and ym and wm and hm:
            ix, iy, iw, ih = float(xm[1]), float(ym[1]), float(wm[1]), float(hm[1])
            if ix + iw < ox or ix > ox + w or iy + ih < oy or iy > oy + h:
                continue
        raise ValueError('image')

    # Extract glyphs strictly inside viewBox
    glyphs = []
    for u in re.findall(r'<use [^>]+/>', body):
        mat = parse_matrix(u)
        check(mat is not None, 'bad-matrix')
        sx, uv1, uv2, sy, x, y = mat
        if not (ox <= x <= ox + w and oy <= y <= oy + h):
            continue
        check(abs(uv1) < 1e-3 and abs(uv2) < 1e-3, 'rotated-text')
        dt = re.search(r'data-text="([^"]+)"', u)
        check(dt is not None, 'missing-data-text')
        ch = html.unescape(dt[1])
        if ch == '\ufffd':
            hm = re.search(r'href="#([^"]+)"', u)
            d_str = defs_paths.get(hm[1], '') if hm else ''
            if not d_str:
                continue  # empty spacer glyph
            h12 = hashlib.md5(d_str.encode()).hexdigest()[:12]
            ch = UNIV_UFFFD_MAP.get(h12, '\ufffd')
        check(ch != '\ufffd', 'replacement-char')
        # Normalize invisible hair space immediately
        if ch == '\u200a':
            continue
        glyphs.append({'x': x, 'y': y, 's': abs(sx), 'c': ch})

    check(len(glyphs) > 0, 'empty-page')

    # Determine main font size (mode rounded to 0.5pt, ignoring spaces)
    sizes = [round(g['s'] * 2) / 2 for g in glyphs if g['c'] not in SPACE_CHARS]
    check(bool(sizes), 'no-visible-text')
    main_s = collections.Counter(sizes).most_common(1)[0][0]
    check(6.0 <= main_s <= 14.0, f'odd-main-size:{main_s}')

    # Extract visible axis-aligned paths strictly inside viewBox
    raw_paths = []
    for pm in re.findall(r'<path [^>]+/>', body):
        dm = re.search(r'\bd="([^"]+)"', pm)
        if not dm:
            continue
        # Ignore fill="none" stroke="none" invisible paths
        fill_none = 'fill="none"' in pm
        stroke_none = 'stroke="none"' in pm or 'stroke=' not in pm
        if fill_none and stroke_none and 'fill-rule' not in pm:
            continue
        mat = parse_matrix(pm)
        check(mat is not None, 'bad-path-matrix')
        bb, ok_hv = path_bbox(dm[1], mat)
        check(ok_hv and bb is not None, 'non-hv-path')
        x0, y0, x1, y1 = bb
        # Ignore paths completely outside viewBox
        if x1 < ox or x0 > ox + w or y1 < oy or y0 > oy + h:
            continue
        pw, ph = x1 - x0, y1 - y0
        # Ignore full-page / large outer border frames (e.g. chiba2026)
        if pw > w * 0.65 and ph > h * 0.55:
            continue
        # Ignore tiny speck dots
        if pw <= 1.5 and ph <= 1.5:
            continue
        # Ignore top-left header box segments around original big-question number (e.g. toyaku box around '1')
        if x0 < ox + 88 and x1 < ox + 92 and y0 < oy + 108 and y1 < oy + 108:
            continue
        # Ignore tiny corner dots inside top-left header region
        if pw <= 1.2 and ph <= 1.2 and x0 < ox + 95 and y0 < oy + 110:
            continue
        # Ignore page-number border rects near very bottom
        if y0 > oy + h - 75 and pw < 40 and ph < 20:
            continue
        raw_paths.append((x0, y0, x1, y1, pw, ph))

    return (ox, oy, w, h), main_s, glyphs, raw_paths


def build_lines(vb, main_s, glyphs):
    """Cluster main-size glyphs into horizontal lines and attach sub/superscripts."""
    ox, oy, w, h = vb
    thresh = 0.82 * main_s

    main_g = [g for g in glyphs if g['s'] >= thresh]
    small_g = [g for g in glyphs if g['s'] < thresh]

    # Drop empty space-only noise before clustering
    main_g.sort(key=lambda g: (g['y'], g['x']))
    lines = []
    for g in main_g:
        if g['c'] in SPACE_CHARS:
            if lines and abs(g['y'] - lines[-1]['y']) <= 3.5:
                lines[-1]['items'].append({**g, 'kind': 'main'})
            continue
        if not lines or abs(g['y'] - lines[-1]['y']) > 3.5:
            lines.append({'y': g['y'], 'items': [{**g, 'kind': 'main'}]})
        else:
            lines[-1]['items'].append({**g, 'kind': 'main'})

    # Recompute exact baseline y for each line from visible main glyphs
    for ln in lines:
        ys = [it['y'] for it in ln['items'] if it['c'] not in SPACE_CHARS]
        ln['y'] = collections.Counter(round(y, 1) for y in ys).most_common(1)[0][0]

    # Attach every small glyph to nearest main line within [-7.5, +7.5]
    unattached = []
    for g in small_g:
        if g['c'] in SPACE_CHARS:
            continue
        best = None
        best_d = 999.0
        for ln in lines:
            dy = g['y'] - ln['y']
            if -10.5 <= dy <= 10.5:
                d = abs(dy)
                if d < best_d:
                    best_d = d
                    best = (ln, dy)
        if best is None:
            # Small glyph far from any line -> check if it's a footer/header digit
            if g['y'] > oy + h - 70 or g['y'] < oy + 65:
                continue
            unattached.append(g)
            continue
        ln, dy = best
        if dy < -1.2:
            kind = 'sup'
        elif dy > 0.15:
            kind = 'sub'
        else:
            kind = 'main'
        ln['items'].append({**g, 'kind': kind})

    check(not unattached, f'unattached-small-glyph:{len(unattached)}')

    for ln in lines:
        ln['items'].sort(key=lambda it: it['x'])
        # Trim leading/trailing spaces
        items = ln['items']
        while items and items[0]['c'] in SPACE_CHARS:
            items.pop(0)
        while items and items[-1]['c'] in SPACE_CHARS:
            items.pop()
        ln['items'] = [it for it in items if not (it['kind'] != 'main' and it['c'] in SPACE_CHARS)]
    lines = [ln for ln in lines if ln['items']]
    return lines


def classify_paths(vb, lines, raw_paths):
    """Classify every visible path inside viewBox as underline, double-underline, or blank box.

    Rejects any unexplained path (tables, diagrams, reaction arrows, bonds).
    """
    ox, oy, w, h = vb
    underlines = []  # (line_idx, x0, x1, level)
    h_segs = []
    v_segs = []
    boxes = []

    for (x0, y0, x1, y1, pw, ph) in raw_paths:
        if ph <= 1.8 and pw >= 5.0:
            h_segs.append((x0, y0, x1, y1, pw, ph))
        elif pw <= 1.8 and ph >= 6.0:
            v_segs.append((x0, y0, x1, y1, pw, ph))
        elif 8.0 < ph < 28.0 and 8.0 < pw < 100.0:
            boxes.append((x0, y0, x1, y1))
        else:
            raise ValueError(f'unexplained-path:{pw:.1f}x{ph:.1f}')

    # Try pairing any vertical segments into closed blank boxes
    used_h = set()
    used_v = set()
    tol = 1.5
    if v_segs:
        for i, (hx0, hy0, hx1, hy1, hpw, _) in enumerate(h_segs):
            if i in used_h or not (8.0 < hpw < 100.0):
                continue
            for j, (bx0, by0, bx1, by1, _, _) in enumerate(h_segs):
                if j in used_h or j == i:
                    continue
                if abs(bx0 - hx0) < tol and abs(bx1 - hx1) < tol and 8.0 < by0 - hy0 < 28.0:
                    vl = vr = None
                    for k, (vx0, vy0, vx1, vy1, _, _) in enumerate(v_segs):
                        if k in used_v:
                            continue
                        if abs(vy0 - hy0) < tol and abs(vy1 - by1) < tol:
                            if vl is None and abs(vx0 - hx0) < tol:
                                vl = k
                            elif vr is None and abs(vx0 - hx1) < tol:
                                vr = k
                    if vl is not None and vr is not None:
                        used_h.update([i, j])
                        used_v.update([vl, vr])
                        boxes.append((hx0, hy0, hx1, by1))
                        break
    check(len(used_v) == len(v_segs), 'unpaired-vert-path')

    # Every remaining horizontal bar MUST sit at underline height (0.4..5.2pt below a line baseline)
    rem_bars = [h_segs[i] for i in range(len(h_segs)) if i not in used_h]
    bar_records = []
    for (x0, y0, x1, y1, pw, ph) in rem_bars:
        by = (y0 + y1) / 2.0
        # Find the line whose baseline is just above this bar
        best_li = None
        best_dy = 999.0
        for li, ln in enumerate(lines):
            dy = by - ln['y']
            # Reject mid-character-height bars (like double bonds '=' or fraction bars!)
            if -6.5 < dy < 0.4:
                # Only reject if characters actually overlap horizontally
                if any(x0 - 2.0 <= it['x'] <= x1 + 2.0 for it in ln['items']):
                    raise ValueError('mid-glyph-bar')
            if 0.4 <= dy <= 5.2 and dy < best_dy:
                # Verify horizontal overlap with actual visible chars on that line
                if any(x0 - 3.0 <= it['x'] <= x1 + 2.0 for it in ln['items']):
                    best_dy = dy
                    best_li = li
        check(best_li is not None, f'unmatched-hbar:{pw:.1f}@{by:.1f}')
        bar_records.append((best_li, x0, x1, by))

    # Merge double underlines (same line, same x-range, 0.5 < dy < 2.2)
    bar_records.sort(key=lambda r: (r[0], r[1], r[3]))
    used_b = set()
    for i, (li, x0, x1, by) in enumerate(bar_records):
        if i in used_b:
            continue
        dbl = False
        for j in range(i + 1, len(bar_records)):
            if j in used_b:
                continue
            lj, bx0, bx1, bby = bar_records[j]
            if lj == li and abs(bx0 - x0) < 2.0 and abs(bx1 - x1) < 2.0 and 0.5 < abs(bby - by) < 2.2:
                used_b.add(j)
                dbl = True
                break
        underlines.append((li, x0, x1, 2 if dbl else 1))
        used_b.add(i)

    # Mark underlined glyphs and boxed glyphs on lines
    for li, x0, x1, lvl in underlines:
        ln = lines[li]
        # Attach underline id to items whose glyph center (x + 0.35*s) lies inside [x0, x1]
        ul_id = (li, round(x0, 1), round(x1, 1), lvl)
        matched = 0
        for it in ln['items']:
            if it['c'] in SPACE_CHARS:
                continue
            gx = it['x'] + 0.35 * it['s']
            if x0 - 0.8 <= gx <= x1 + 0.8:
                it['ul'] = ul_id
                matched += 1
        check(matched > 0, 'empty-underline')

    for bidx, (bx0, by0, bx1, by1) in enumerate(boxes):
        b_id = bidx
        for ln in lines:
            for it in ln['items']:
                if bx0 - 0.5 <= it['x'] <= bx1 and by0 - 0.5 <= it['y'] <= by1 + 0.5:
                    it['box'] = b_id

    return underlines, boxes


def strip_headers_footers(vb, lines, is_first_page):
    """Strip page numbers, top-right exam codes, and original big-question numbers."""
    ox, oy, w, h = vb
    cleaned = []
    seen_body = False
    for ln in lines:
        txt = ''.join(it['c'] for it in ln['items']).strip()
        txt_nospace = re.sub(r'[\s\u3000]+', '', txt)
        y = ln['y']
        x0 = ln['items'][0]['x']

        # Bottom page number: "─ 2 ─", "- 2 -", "2"
        if y > oy + h - 90 and re.fullmatch(r'[─―–—\-－]?\d+[─―–—\-－]?', txt_nospace):
            continue
        # Top-right exam code: "A1", "A2", "A3", "A4", etc.
        if y < oy + 65 and x0 > ox + w - 95 and re.fullmatch(r'[A-Z]\d?', txt_nospace):
            continue

        # Leading original big-question number on first page (e.g. "【3】 ", "1 ", "１ ")
        if is_first_page and not seen_body and y < oy + 150:
            # Strip leading 【1】..【5】 or standalone boxed/unboxed 1..9 before 問１ or 次の文章
            items = ln['items']
            # Case A: 【N】
            if txt_nospace.startswith('【') and '】' in txt_nospace[:4]:
                end_i = next(i for i, it in enumerate(items) if it['c'] == '】') + 1
                while end_i < len(items) and items[end_i]['c'] in SPACE_CHARS:
                    end_i += 1
                ln['items'] = items[end_i:]
                if not ln['items']:
                    continue
            # Case B: standalone digit "1" / "１" followed by optional space + "問" / "次の" / "以下"
            elif re.match(r'^[1-9１-９][\s\u3000]*(?:問|次|以)', txt):
                end_i = 1
                while end_i < len(items) and items[end_i]['c'] in SPACE_CHARS:
                    end_i += 1
                ln['items'] = items[end_i:]
            elif re.fullmatch(r'[1-9１-９]', txt_nospace):
                continue

        if ln['items']:
            seen_body = True
            cleaned.append(ln)
    return cleaned


def render_inline_group(items):
    """Render a sequence of items (without outer underline/box wrappers) using \\ce{} and math."""
    out = []
    i = 0
    n = len(items)
    while i < n:
        it = items[i]
        ch = it['c']
        kind = it['kind']

        # Case 1: standalone space
        if kind == 'main' and ch in SPACE_CHARS:
            # Collapse multiple spaces to single space
            if out and not out[-1].endswith(' '):
                out.append(' ')
            i += 1
            continue

        # Case 2: ASCII chemical formula / ion / unit / scientific notation run
        # Detect if this main item begins an ASCII formula or number with sub/sup attached
        if kind == 'main' and ch.isascii() and ch.isalpha():
            j = i
            has_script = False
            while j < n:
                jk = items[j]['kind']
                jc = items[j]['c']
                if jk == 'main' and jc.isascii() and (jc.isalpha() or jc in '()'):
                    # Stop before closing ')' if no matching '(' in run
                    if jc == ')' and not any(items[k]['c'] == '(' for k in range(i, j)):
                        break
                    # Stop at '(' if it looks like Japanese choice/explanation like "a("
                    if jc == '(' and (j == i + 1 and items[i]['c'].islower()):
                        break
                    j += 1
                elif jk in ('sub', 'sup'):
                    # Stop if sup is standalone degree symbol
                    has_script = True
                    j += 1
                elif jk == 'main' and jc.isdigit() and has_script:
                    break
                else:
                    break
            seg = items[i:j]
            if has_script:
                # Extract base letters and first superscript to distinguish units (e.g. cm^3, K^-1) vs ions (K+)
                base_letters = ''.join(x['c'] for x in seg if x['kind'] == 'main' and x['c'].isalpha())
                sup_txt = norm_script(''.join(x['c'] for x in seg if x['kind'] == 'sup'))
                is_unit = (
                    base_letters in ('cm', 'm', 'mm', 'dm', 'km', 'L', 'mL', 'g', 'kg', 'mol', 's', 'Pa', 'J', 'kJ')
                    or (base_letters == 'K' and bool(re.fullmatch(r'[-+]?\d+', sup_txt)))
                )
                if is_unit:
                    # Unit with exponent, e.g. cm^3, mol^-1
                    parts = []
                    k = 0
                    while k < len(seg):
                        if seg[k]['kind'] == 'main':
                            parts.append(seg[k]['c'])
                            k += 1
                        else:
                            sk = seg[k]['kind']
                            m = k
                            while m < len(seg) and seg[m]['kind'] == sk:
                                m += 1
                            st = norm_script(''.join(x['c'] for x in seg[k:m]))
                            parts.append(('^' if sk == 'sup' else '_') + '{' + st + '}')
                            k = m
                    out.append(r'\(\mathrm{' + ''.join(parts) + r'}\)')
                    i = j
                    continue
                if is_element_seq(base_letters):
                    # Emit \ce{...}
                    ce = []
                    k = 0
                    while k < len(seg):
                        if seg[k]['kind'] == 'main':
                            ce.append(seg[k]['c'])
                            k += 1
                        else:
                            sk = seg[k]['kind']
                            m = k
                            while m < len(seg) and seg[m]['kind'] == sk:
                                m += 1
                            st = norm_script(''.join(x['c'] for x in seg[k:m]))
                            if sk == 'sub':
                                ce.append(st)
                            else:
                                # Format charge cleanly: '+' or '-' directly, or '^{2-}'
                                if st in ('+', '-'):
                                    ce.append(st)
                                else:
                                    ce.append('^{' + st + '}')
                            k = m
                    out.append(r'\ce{' + ''.join(ce) + '}')
                    i = j
                    continue
                # Generic variable/math with sub/sup
                parts = []
                k = 0
                while k < len(seg):
                    if seg[k]['kind'] == 'main':
                        parts.append(seg[k]['c'])
                        k += 1
                    else:
                        sk = seg[k]['kind']
                        m = k
                        while m < len(seg) and seg[m]['kind'] == sk:
                            m += 1
                        st = norm_script(''.join(x['c'] for x in seg[k:m]))
                        parts.append(('^' if sk == 'sup' else '_') + '{' + st + '}')
                        k = m
                out.append(r'\(' + ''.join(parts) + r'\)')
                i = j
                continue
            else:
                out.append(''.join(escape_plain_text(x['c']) for x in seg))
                i = j
                continue

        # Case 3: Digit run optionally followed by ×10^{k} or superscript/subscript
        if kind == 'main' and ch.isdigit():
            j = i
            has_script = False
            while j < n:
                jk = items[j]['kind']
                jc = items[j]['c']
                if jk == 'main' and (jc.isdigit() or jc in '.×'):
                    j += 1
                elif jk in ('sub', 'sup'):
                    has_script = True
                    j += 1
                else:
                    break
            seg = items[i:j]
            if has_script:
                # Special check: 0^{\circ}C -> 0\degC
                raw_txt = ''.join(x['c'] for x in seg)
                if raw_txt.endswith('°') and j < n and items[j]['kind'] == 'main' and items[j]['c'] == 'C':
                    num_part = ''.join(x['c'] for x in seg if x['kind'] == 'main')
                    out.append(r'\(' + num_part.replace('×', r'\times ') + r'^{\circ}\mathrm{C}\)')
                    i = j + 1
                    continue
                parts = []
                k = 0
                while k < len(seg):
                    if seg[k]['kind'] == 'main':
                        mc = seg[k]['c']
                        parts.append(r'\times ' if mc == '×' else mc)
                        k += 1
                    else:
                        # Collect full contiguous script cluster (handles interleaved isotope sup/sub like ^{18}_{8}O)
                        m = k
                        sup_buf = []
                        sub_buf = []
                        while m < len(seg) and seg[m]['kind'] in ('sub', 'sup'):
                            if seg[m]['kind'] == 'sup':
                                sup_buf.append(seg[m]['c'])
                            else:
                                sub_buf.append(seg[m]['c'])
                            m += 1
                        sup_s = norm_script(''.join(sup_buf))
                        sub_s = norm_script(''.join(sub_buf))
                        if sup_s == '°':
                            sup_s = r'\circ'
                        if sub_s == '°':
                            sub_s = r'\circ'
                        # Put small empty base {} if both sub and sup present (isotope notation like ^{18}_{8})
                        if sub_s and sup_s:
                            parts.append(r'\,{}^{' + sup_s + '}_{' + sub_s + '}')
                        elif sup_s:
                            parts.append('^{' + sup_s + '}')
                        elif sub_s:
                            parts.append('_{' + sub_s + '}')
                        k = m
                out.append(r'\(' + ''.join(parts) + r'\)')
                i = j
                continue
            else:
                out.append(''.join(escape_plain_text(x['c']) for x in seg))
                i = j
                continue

        # Case 4: Stray sub/sup (e.g. after fullwidth char or unit)
        if kind in ('sub', 'sup'):
            m = i
            while m < n and items[m]['kind'] == kind:
                m += 1
            st = norm_script(''.join(x['c'] for x in items[i:m]))
            if st == '°':
                out.append(r'\(^{\circ}\)')
            else:
                out.append(r'\({}' + ('^' if kind == 'sup' else '_') + '{' + escape_plain_text(st) + r'}\)')
            i = m
            continue

        # Case 5: Single character
        out.append(escape_plain_text(ch))
        i += 1
    return ''.join(out)


def wrap_underline(inner, lvl):
    """Wrap text in \\underline (or \\underline{\\underline}), breaking long plain Japanese spans so lines wrap cleanly."""
    if lvl == 2:
        return r'\underline{\underline{' + inner + '}}'
    # Break long plain CJK/text underlines (no math/mhchem inside) into <= 6-char segments with \allowbreak
    if len(inner) > 8 and '\\' not in inner and '{' not in inner:
        chunks = []
        buf = ''
        for ch in inner:
            buf += ch
            if ch in '，、。' or len(buf) >= 5:
                chunks.append(r'\underline{' + buf + '}')
                buf = ''
        if buf:
            chunks.append(r'\underline{' + buf + '}')
        return r'\allowbreak '.join(chunks)
    return r'\underline{' + inner + '}'


def render_line_items(items):
    """Render a line, wrapping underlined spans in \\underline{} and boxes in \\fbox{}."""
    out = []
    i = 0
    n = len(items)
    while i < n:
        ul = items[i].get('ul')
        bx = items[i].get('box')
        if bx is not None:
            j = i
            while j < n and items[j].get('box') == bx:
                j += 1
            inner = render_inline_group(items[i:j]).strip()
            out.append(r'\fbox{\strut ' + inner + '}')
            i = j
            continue
        if ul is not None:
            j = i
            while j < n and items[j].get('ul') == ul:
                j += 1
            inner = render_inline_group(items[i:j])
            out.append(wrap_underline(inner, ul[3]))
            i = j
            continue
        j = i
        while j < n and items[j].get('ul') is None and items[j].get('box') is None:
            j += 1
        out.append(render_inline_group(items[i:j]))
        i = j
    return ''.join(out).strip()


def split_choices_in_line(items):
    """If a line contains multiple horizontally spaced choices (e.g. a ...   b ...   c ...), split them."""
    # Detect choice markers: lowercase a-e or fullwidth/ascii (1)-(5) preceded by wide horizontal gap > 14pt
    segments = []
    cur = [items[0]]
    for idx in range(1, len(items)):
        prev = items[idx - 1]
        it = items[idx]
        gap = it['x'] - prev['x']
        # Look for gap caused by whitespace or large x jump before choice marker
        is_choice_label = (
            it['kind'] == 'main'
            and it['c'] in 'bcdef'
            and idx + 1 < len(items)
            and items[idx + 1]['c'] in SPACE_CHARS
            and cur
            and any(c['kind'] == 'main' and c['c'] in 'abcde' for c in cur[:2])
        )
        # Compute gap from last non-space char in cur
        last_ns = next((c for c in reversed(cur) if c['c'] not in SPACE_CHARS), None)
        if is_choice_label and last_ns is not None and (it['x'] - (last_ns['x'] + last_ns['s'])) > 12.0:
            # Trim trailing spaces from cur
            while cur and cur[-1]['c'] in SPACE_CHARS:
                cur.pop()
            if cur:
                segments.append(cur)
            cur = [it]
        else:
            cur.append(it)
    while cur and cur[-1]['c'] in SPACE_CHARS:
        cur.pop()
    if cur:
        segments.append(cur)
    return segments


def is_heading_or_choice_start(txt):
    t = txt.lstrip()
    return bool(
        re.match(r'^(?:問\s*[0-9０-９]+|\([0-9]+\)|（[0-9０-９]+）|＜[^＞]+＞|<[^>]+>|[a-f]\s+|[a-f]　)', t)
    )


def format_lines_to_tex(vb, lines):
    """Reflow wrapped prose lines naturally and preserve headings/choices/paragraphs."""
    if not lines:
        return ''
    # Estimate body right edge and left margin
    right_edges = [max(it['x'] + it['s'] for it in ln['items'] if it['c'] not in SPACE_CHARS) for ln in lines]
    max_right = max(right_edges)
    left_edges = [min(it['x'] for it in ln['items'] if it['c'] not in SPACE_CHARS) for ln in lines]
    min_left = min(left_edges)

    rendered = []
    for ln in lines:
        items = ln['items']
        raw_txt = ''.join(it['c'] for it in items).strip()
        segs = split_choices_in_line(items)
        if len(segs) > 1:
            tex = r'\hspace{1.4em}'.join(render_line_items(seg) for seg in segs)
            is_choice_row = True
        else:
            tex = render_line_items(items)
            is_choice_row = False
        re_edge = max(it['x'] + it['s'] for it in items if it['c'] not in SPACE_CHARS)
        le_edge = min(it['x'] for it in items if it['c'] not in SPACE_CHARS)
        rendered.append({
            'tex': tex,
            'raw': raw_txt,
            'y': ln['y'],
            'left': le_edge,
            'right': re_edge,
            'is_choice_row': is_choice_row,
            'is_head': is_heading_or_choice_start(raw_txt),
        })

    # Compute median line spacing (normal_dy) to distinguish wrapped sentences from paragraph breaks
    dys = [rendered[i]['y'] - rendered[i - 1]['y'] for i in range(1, len(rendered)) if rendered[i]['y'] - rendered[i - 1]['y'] > 4.0]
    normal_dy = sorted(dys)[len(dys) // 2] if dys else 18.0

    out = []
    for idx, r in enumerate(rendered):
        if idx == 0:
            out.append(r['tex'])
            continue
        prev = rendered[idx - 1]
        dy = r['y'] - prev['y']
        # Decide whether to break paragraph or reflow seamlessly into previous line.
        # Only break after sentence-ending punctuation if line fell short of right margin,
        # next line is indented, or vertical gap exceeds normal line spacing.
        prev_ends_sent = prev['raw'].rstrip().endswith(('。', '？', '！', '＞', '>', '：', ':'))
        break_after_sent = prev_ends_sent and (
            prev['right'] < max_right - 16
            or r['left'] > prev['left'] + 6
            or dy > normal_dy + 4.0
        )
        prev_was_short = prev['right'] < max_right - 45
        new_para = (
            r['is_head']
            or r['is_choice_row']
            or prev['is_choice_row']
            or break_after_sent
            or prev_was_short
            or dy > max(24.0, normal_dy + 6.0)
        )
        if new_para:
            # Slightly larger gap before 問 / (1) / ＜実験＞ headings
            if re.match(r'^(?:問\s*[0-9０-９]+|＜[^＞]+＞)', r['raw']):
                out.append('\n\\par\\medskip\\noindent ' + r['tex'])
            elif re.match(r'^\([0-9]+\)', r['raw']):
                out.append('\n\\par\\medskip\\noindent ' + r['tex'])
            else:
                out.append('\n\\par\\smallskip\\noindent ' + r['tex'])
        else:
            # Reflow seamlessly without extra space between CJK characters
            prev_last = prev['raw'].rstrip()[-1:] if prev['raw'].rstrip() else ''
            cur_first = r['raw'].lstrip()[:1] if r['raw'].lstrip() else ''
            sep = ' ' if (prev_last.isascii() and prev_last.isalnum() and cur_first.isascii() and cur_first.isalnum()) else ''
            out.append(sep + r['tex'])
    return ''.join(out).strip()


def convert_entry(entry):
    page_tex = []
    for pi, pg in enumerate(entry['pages']):
        svg_path = ROOT / 'assets' / 'chem-univ' / pg
        vb, main_s, glyphs, raw_paths = parse_page_elements(svg_path)
        lines = build_lines(vb, main_s, glyphs)
        classify_paths(vb, lines, raw_paths)
        lines = strip_headers_footers(vb, lines, is_first_page=(pi == 0))
        tex = format_lines_to_tex(vb, lines)
        check(bool(tex), 'empty-tex')
        page_tex.append(tex)
    return '\n\\par\\medskip\\noindent '.join(page_tex) + '\n'


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    lay = json.loads((HERE / 'layout.json').read_text(encoding='utf-8'))
    js = (ROOT / 'assets' / 'js' / 'chem-univ.js').read_text(encoding='utf-8')
    entries = json.loads(js[js.index('['):js.rindex(']') + 1])

    done = []
    skipped = {}
    for e in entries:
        eid = e['id']
        if eid not in lay:
            skipped[eid] = 'scanned-no-vector-text'
            continue
        try:
            tex = convert_entry(e)
            (out / f'{eid}.tex').write_text(tex, encoding='utf-8')
            done.append(eid)
        except ValueError as ex:
            skipped[eid] = str(ex)

    print(f'chem converted={len(done)} skipped={len(skipped)}')
    print('skip reasons:', collections.Counter(re.sub(r':.*', '', v) for v in skipped.values()).most_common(20))
    print('done:', done)
    (out / 'done.json').write_text(json.dumps(done, ensure_ascii=False, indent=1), encoding='utf-8')
    (out / 'skipped.json').write_text(json.dumps(skipped, ensure_ascii=False, indent=1), encoding='utf-8')


if __name__ == '__main__':
    main()
