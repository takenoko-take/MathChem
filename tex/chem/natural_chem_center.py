r"""Convert all 28 Common Test / Center Chemistry booklets (591 pages) into
natural, reflowable, unified-font LaTeX prose (\ce{}, math, underlines, boxes)
with crisp <clipPath>-safe vector PDF band crops ONLY for embedded diagrams,
chemical structures, tables, and graphs.

Stages .tex files into the given output directory and writes cropped vector PDF
figures into tex/chem/figures/ct_<id>_p<pi>_b<bi>.pdf.
"""
import collections
import hashlib
import html
import json
import re
import sys
import unicodedata
from pathlib import Path
import pymupdf as fitz

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import natural_chem as nc

# Visually verified full-d MD5[:12] -> char map for Common Test / Center \ufffd glyphs
CT_UFFFD_MAP = {
    '486ca9fe92b7': '①', 'c4fbf07c1c86': '④', '5a5d8882787f': '②', 'a49a4c0ccf91': '③',
    '6815a3f2f1b3': '1', 'dd1bf1be69c0': '2', '955a8498fbd2': '⑤', 'e6b4c7f41fb7': '⑥',
    'd3fa4934a2d7': '－', '4f20cf3e5486': '3', '2db9357ddda2': '→', 'd58e99d431c0': '4',
    '5267d881f200': '⑧', 'd0ad8e7a3eab': '⑦', 'd03fa6ef503c': '0', '44821616a784': '5',
    '9a5ff8b0d2fe': '⑨', 'a562a5e5fdd7': '6', '484559a9a610': '①', '8034c74185b1': '②',
    '240f831a48b8': '④', '6b319ecd3d04': '③', '3025c1ab43d9': '8', 'badc5cfef62e': '⓪',
    '7b751bd4a71f': '7', '5ff2de514fcc': '←', '6445b730ddd6': '⑤', 'd75d6205ac8a': '9',
    '789025e6fc44': '(', '8a38ecbf420c': '(', 'f54b70e76721': ')', '51a4a3fd60dd': ')',
    '5ec6d60db064': '⑥', '292d6a9ca1e0': '|', 'af5c69d2674d': '√', '363cbf8a8a86': '}',
    '6de3bb71d495': '}', 'cb48956cc7ca': '}', 'd4338ce99517': '⇒', '57af21166e75': '↓',
    'bc704c87fcc6': '1', '56b9a180cf87': '3', '8f8e8a39d395': '⑦', 'c991e3df0a16': '⑨',
    '254ba0975afc': '⑧', 'd90df5a2a489': '⓪',
}

CT_PUA_MAP = {
    **{chr(0xE0B0 + i): f'({i})' for i in range(1, 10)},
    '\ue120': '(a)', '\ue121': '(b)', '\ue122': '(c)', '\ue123': '(d)',
    '\ue140': '(A)', '\ue141': '(B)', '\ue142': '(C)', '\ue143': '(D)',
}


def path_bbox_any(d, mat):
    """Conservative axis-aligned bbox for ANY SVG path (including curves/arcs)."""
    a, b, c, e, tx, ty = mat
    tokens = re.findall(r'[MmLlHhVvCcQqSsTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?', d)
    if not tokens:
        return None
    pts = []
    cx = cy = sx = sy = 0.0
    i = 0
    cmd = None
    def add(px, py):
        pts.append((a * px + c * py + tx, b * px + e * py + ty))
    while i < len(tokens):
        t = tokens[i]
        if t.isalpha():
            cmd = t
            i += 1
            if cmd in 'Zz':
                cx, cy = sx, sy
            continue
        try:
            if cmd == 'M':
                cx, cy = float(tokens[i]), float(tokens[i+1]); sx, sy = cx, cy; i += 2; cmd = 'L'; add(cx, cy)
            elif cmd == 'm':
                cx += float(tokens[i]); cy += float(tokens[i+1]); sx, sy = cx, cy; i += 2; cmd = 'l'; add(cx, cy)
            elif cmd == 'L':
                cx, cy = float(tokens[i]), float(tokens[i+1]); i += 2; add(cx, cy)
            elif cmd == 'l':
                cx += float(tokens[i]); cy += float(tokens[i+1]); i += 2; add(cx, cy)
            elif cmd == 'H':
                cx = float(tokens[i]); i += 1; add(cx, cy)
            elif cmd == 'h':
                cx += float(tokens[i]); i += 1; add(cx, cy)
            elif cmd == 'V':
                cy = float(tokens[i]); i += 1; add(cx, cy)
            elif cmd == 'v':
                cy += float(tokens[i]); i += 1; add(cx, cy)
            elif cmd == 'C':
                x1,y1,x2,y2,cx,cy = map(float, tokens[i:i+6]); i += 6; add(x1,y1); add(x2,y2); add(cx,cy)
            elif cmd == 'c':
                x1,y1,x2,y2,dx,dy = map(float, tokens[i:i+6]); i += 6
                add(cx+x1,cy+y1); add(cx+x2,cy+y2); cx += dx; cy += dy; add(cx,cy)
            elif cmd in ('S', 'Q'):
                x1,y1,cx,cy = map(float, tokens[i:i+4]); i += 4; add(x1,y1); add(cx,cy)
            elif cmd in ('s', 'q'):
                x1,y1,dx,dy = map(float, tokens[i:i+4]); i += 4; add(cx+x1,cy+y1); cx += dx; cy += dy; add(cx,cy)
            elif cmd == 'T':
                cx, cy = float(tokens[i]), float(tokens[i+1]); i += 2; add(cx, cy)
            elif cmd == 't':
                cx += float(tokens[i]); cy += float(tokens[i+1]); i += 2; add(cx, cy)
            elif cmd == 'A':
                rx, ry = float(tokens[i]), float(tokens[i+1])
                nx, ny = float(tokens[i+5]), float(tokens[i+6]); i += 7
                add(cx - rx, cy - ry); add(cx + rx, cy + ry); add(nx - rx, ny - ry); add(nx + rx, ny + ry)
                cx, cy = nx, ny; add(cx, cy)
            elif cmd == 'a':
                rx, ry = float(tokens[i]), float(tokens[i+1])
                dx, dy = float(tokens[i+5]), float(tokens[i+6]); i += 7
                nx, ny = cx + dx, cy + dy
                add(cx - rx, cy - ry); add(cx + rx, cy + ry); add(nx - rx, ny - ry); add(nx + rx, ny + ry)
                cx, cy = nx, ny; add(cx, cy)
            else:
                i += 1
        except (ValueError, IndexError):
            break
    if not pts:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return (min(xs), min(ys), max(xs), max(ys))


def parse_ct_svg(svg_path):
    """Extract viewBox, normal horizontal glyphs, rotated glyph bboxes, and visible paths."""
    s = svg_path.read_text(encoding='utf-8')
    vb_m = re.search(r'viewBox="([^"]+)"', s)
    if not vb_m:
        return None
    ox, oy, w, h = map(float, vb_m[1].split())
    defs = dict(re.findall(r'<path[^>]*\bid="([^"]+)"[^>]*\bd="([^"]+)"', s))
    body = re.sub(r'<defs>.*?</defs>', '', s, flags=re.S)
    body = re.sub(r'<clipPath[^>]*>.*?</clipPath>', '', body, flags=re.S)

    glyphs = []
    rot_bboxes = []
    for u in re.findall(r'<use [^>]+/>', body):
        mat = nc.parse_matrix(u)
        if not mat:
            continue
        sx, uv1, uv2, sy, x, y = mat
        if not (ox <= x <= ox + w and oy <= y <= oy + h):
            continue
        if abs(uv1) > 1e-3 or abs(uv2) > 1e-3:
            sz = max(abs(sx), abs(sy), abs(uv1), abs(uv2), 8.0)
            rot_bboxes.append((x - sz, y - sz, x + sz, y + sz))
            continue
        dt = re.search(r'data-text="([^"]+)"', u)
        if not dt:
            continue
        ch = html.unescape(dt[1])
        if ch == '\ufffd':
            hm = re.search(r'href="#([^"]+)"', u)
            ds = defs.get(hm[1], '') if hm else ''
            if not ds:
                continue
            h12 = hashlib.md5(ds.encode()).hexdigest()[:12]
            ch = CT_UFFFD_MAP.get(h12, '')
            if not ch:
                continue
        if ch in CT_PUA_MAP:
            ch = CT_PUA_MAP[ch]
        if ch == '\u200a':
            continue
        glyphs.append({'x': x, 'y': y, 's': abs(sx), 'c': ch})

    paths = []
    for pm in re.findall(r'<path [^>]+/>', body):
        dm = re.search(r'\bd="([^"]+)"', pm)
        if not dm:
            continue
        fill_none = 'fill="none"' in pm
        stroke_none = 'stroke="none"' in pm or 'stroke=' not in pm
        if fill_none and stroke_none and 'fill-rule' not in pm:
            continue
        mat = nc.parse_matrix(pm)
        if not mat:
            continue
        bb = path_bbox_any(dm[1], mat)
        if not bb:
            continue
        x0, y0, x1, y1 = bb
        if x1 < ox or x0 > ox + w or y1 < oy or y0 > oy + h:
            continue
        pw, ph = x1 - x0, y1 - y0
        if pw > w * 0.85 and ph > h * 0.85:
            continue
        if pw <= 1.5 and ph <= 1.5:
            continue
        paths.append((x0, y0, x1, y1, pw, ph, dm[1]))

    return (ox, oy, w, h), glyphs, rot_bboxes, paths


def is_underline_seg(p, main_lines):
    x0, y0, x1, y1, pw, ph, d = p
    if not (ph <= 1.8 and pw >= 5.0):
        return None
    if re.search(r'[CcQqSsTtAa]', d):
        return None
    by = (y0 + y1) / 2.0
    for li, ln in enumerate(main_lines):
        dy = by - ln['y']
        if 0.4 <= dy <= 5.2:
            if any(x0 - 3.0 <= it['x'] <= x1 + 2.0 for it in ln['items']):
                return li
    return None


def is_small_box_seg(p, main_lines):
    x0, y0, x1, y1, pw, ph, d = p
    if not (8.0 < pw < 52.0 and 8.0 < ph < 24.0):
        return False
    if re.search(r'[CcQqSsTtAa]', d):
        return False
    # Check if closed box encloses 1..4 short characters on a single line
    inside = []
    for ln in main_lines:
        for it in ln['items']:
            if x0 - 0.5 <= it['x'] <= x1 and y0 - 0.5 <= it['y'] <= y1 + 0.5 and it['c'] not in nc.SPACE_CHARS:
                inside.append((ln['y'], it['c']))
    if 1 <= len(inside) <= 4 and len({round(y) for y, _ in inside}) == 1:
        return True
    return False


def build_ct_lines(vb, glyphs):
    ox, oy, w, h = vb
    vis = [g for g in glyphs if g['c'] not in nc.SPACE_CHARS]
    if not vis:
        return 10.0, [], []
    sizes = [round(g['s'] * 2) / 2 for g in vis]
    main_s = collections.Counter(sizes).most_common(1)[0][0]
    thresh = 0.80 * main_s
    main_g = sorted([g for g in glyphs if g['s'] >= thresh], key=lambda g: (g['y'], g['x']))
    small_g = [g for g in glyphs if g['s'] < thresh and g['c'] not in nc.SPACE_CHARS]

    lines = []
    for g in main_g:
        if g['c'] in nc.SPACE_CHARS:
            if lines and abs(g['y'] - lines[-1]['y']) <= 3.8:
                lines[-1]['items'].append({**g, 'kind': 'main'})
            continue
        if not lines or abs(g['y'] - lines[-1]['y']) > 3.8:
            lines.append({'y': g['y'], 'items': [{**g, 'kind': 'main'}]})
        else:
            lines[-1]['items'].append({**g, 'kind': 'main'})
    for ln in lines:
        ys = [it['y'] for it in ln['items'] if it['c'] not in nc.SPACE_CHARS]
        if ys:
            ln['y'] = collections.Counter(round(y, 1) for y in ys).most_common(1)[0][0]

    leftover_small = []
    for g in small_g:
        best = None; best_d = 999.0
        for ln in lines:
            dy = g['y'] - ln['y']
            if -9.5 <= dy <= 9.5 and abs(dy) < best_d:
                best_d = abs(dy); best = (ln, dy)
        if best is None:
            leftover_small.append((g['x'] - 3, g['y'] - g['s'], g['x'] + g['s'], g['y'] + 2))
            continue
        ln, dy = best
        kind = 'sup' if dy < -1.2 else ('sub' if dy > 0.15 else 'main')
        ln['items'].append({**g, 'kind': kind})

    for ln in lines:
        ln['items'].sort(key=lambda it: it['x'])
        items = ln['items']
        while items and items[0]['c'] in nc.SPACE_CHARS:
            items.pop(0)
        while items and items[-1]['c'] in nc.SPACE_CHARS:
            items.pop()
    lines = [ln for ln in lines if ln['items']]
    return main_s, lines, leftover_small


def cluster_y_bands(y_ranges, gap=10.0):
    if not y_ranges:
        return []
    sr = sorted((y0, y1) for y0, y1 in y_ranges if y1 >= y0)
    merged = [list(sr[0])]
    for y0, y1 in sr[1:]:
        if y0 <= merged[-1][1] + gap:
            merged[-1][1] = max(merged[-1][1], y1)
        else:
            merged.append([y0, y1])
    return [(a, b) for a, b in merged]


def convert_page_to_tex_and_crops(eid, pi, svg_path, fig_dir):
    parsed = parse_ct_svg(svg_path)
    if parsed is None:
        return '', 0
    vb, glyphs, rot_bboxes, paths = parsed
    ox, oy, w, h = vb
    if not glyphs and not paths:
        return '', 0
    main_s, lines, leftover_small = build_ct_lines(vb, glyphs)

    # Filter out running headers/footers/page numbers first (NFKC handles fullwidth digits/parens)
    kept_lines = []
    for ln in lines:
        txt = ''.join(it['c'] for it in ln['items']).strip()
        tn = unicodedata.normalize('NFKC', re.sub(r'[\s\u3000]+', '', txt))
        y = ln['y']
        if y > oy + h - 80 and (
            re.fullmatch(r'[─―–—\-－ー]*\d+[─―–—\-－ー]*(?:\(\d+[─―–—\-－ー]\d+\))?', tn)
            or re.fullmatch(r'\(\d+[─―–—\-－ー]?\d*\)', tn)
        ):
            continue
        if y < oy + 72 and (
            re.fullmatch(r'(?:化学|化学基礎|理科[①②]?|理科基礎|出題範囲[:：].*|物理基礎/化学基礎.*|\(\d{4}年度?.*\)|\d+|[-―]\d+[-―])', tn)
        ):
            continue
        # Preserve noticeable horizontal word spacing (e.g. after 問2, ①, 実験I, b)
        spaced = []
        for idx_it, it in enumerate(ln['items']):
            if idx_it > 0 and it['kind'] == 'main' and spaced[-1]['kind'] == 'main':
                prev = spaced[-1]
                if prev['c'] not in nc.SPACE_CHARS and it['c'] not in nc.SPACE_CHARS:
                    if it['x'] - (prev['x'] + prev['s'] * 0.95) > main_s * 0.48:
                        spaced.append({'x': prev['x'] + prev['s'], 'y': prev['y'], 's': main_s, 'c': ' ', 'kind': 'main'})
            spaced.append(it)
        ln['items'] = spaced
        kept_lines.append(ln)
    # Also drop blank instruction/memo pages with almost no text and no graphic paths
    all_txt = ''.join(it['c'] for ln in kept_lines for it in ln['items']).replace(' ', '').replace('\u3000', '')
    if re.fullmatch(r'(?:下書き用紙|計算用紙|メモ|（メモ）|白紙|このページは白紙.*|解答上の注意.*)*', all_txt) and not paths:
        return '', 0

    # Classify paths: section horizontal rules vs inline underlines vs blank boxes vs graphic paths
    underlines = []  # (li, x0, x1)
    box_rects = []   # (x0, y0, x1, y1)
    hrules_y = []
    gfx_y_ranges = []

    for p in paths:
        x0, y0, x1, y1, pw, ph, d = p
        # Ignore footer/header lines & page-number boxes
        if y0 > oy + h - 68 and ph < 22:
            continue
        if y1 < oy + 52 and ph < 18:
            continue
        # Pure wide thin horizontal rule -> emit \hrule (not graphic crop!)
        if ph <= 2.0 and pw > w * 0.72 and not re.search(r'[CcQqSsTtAa]', d):
            hrules_y.append((y0 + y1) / 2.0)
            continue
        ul_li = is_underline_seg(p, kept_lines)
        if ul_li is not None:
            underlines.append((ul_li, x0, x1))
            continue
        if is_small_box_seg(p, kept_lines):
            box_rects.append((x0, y0, x1, y1))
            continue
        # Everything else is a real graphic/structure/table/graph element!
        gfx_y_ranges.append((y0 - 3.0, y1 + 3.0))

    for rb in rot_bboxes:
        if rb[3] < oy + h - 68 and rb[1] > oy + 52:
            gfx_y_ranges.append((rb[1] - 2.0, rb[3] + 2.0))
    for sb in leftover_small:
        if sb[3] < oy + h - 68 and sb[1] > oy + 52:
            gfx_y_ranges.append((sb[1] - 2.0, sb[3] + 2.0))

    bands = cluster_y_bands(gfx_y_ranges, gap=10.0)

    # Absorb any line whose baseline sits inside a graphic band [by0, by1] into that band
    prose_lines_by_slot = [[] for _ in range(len(bands) + 1)]
    # Mark underlines & boxes on kept_lines that remain in prose
    for li, x0, x1 in underlines:
        ln = kept_lines[li]
        ul_id = (li, round(x0, 1), round(x1, 1), 1)
        for it in ln['items']:
            if it['c'] not in nc.SPACE_CHARS and x0 - 0.8 <= it['x'] + 0.35 * it['s'] <= x1 + 0.8:
                it['ul'] = ul_id
    for bidx, (bx0, by0, bx1, by1) in enumerate(box_rects):
        for ln in kept_lines:
            for it in ln['items']:
                if bx0 - 0.5 <= it['x'] <= bx1 and by0 - 0.5 <= it['y'] <= by1 + 0.5:
                    it['box'] = bidx

    def line_band_idx(ly):
        for bi, (by0, by1) in enumerate(bands):
            if by0 - 6.0 <= ly <= by1 + 3.0:
                return bi
        return None

    # Expand graphic band bottoms to capture x-axis tick numbers & axis titles right underneath graphs
    def is_graph_tick_or_axis_line(ln):
        raw = unicodedata.normalize('NFKC', ''.join(it['c'] for it in ln['items'])).replace(' ', '').replace('\u3000', '')
        if not raw or raw.endswith(('。', '？', '！')):
            return False
        if re.match(r'^(?:問\d|図\d|表\d|[①-⑨]|実験|ただし|また|なお)', raw):
            return False
        if re.fullmatch(r'[\d.+\-−－/,()]+', raw):
            return True
        if len(raw) <= 14 and re.search(r'(?:温度|時間|体積|圧力|濃度|物質量|質量|距離|面積|密度|pH|mol|℃|Pa|kJ|atm|g/cm|L/mol)', raw):
            return True
        return False

    for bi in range(len(bands)):
        b0, b1 = bands[bi]
        changed_b = True
        while changed_b:
            changed_b = False
            for ln in kept_lines:
                if b1 + 3.0 < ln['y'] <= b1 + 24.0 and is_graph_tick_or_axis_line(ln):
                    b1 = ln['y'] + main_s * 0.45
                    changed_b = True
        bands[bi] = (b0, b1)

    for ln in kept_lines:
        bi = line_band_idx(ln['y'])
        if bi is not None:
            # Slightly expand band vertically so captured line isn't sliced
            b0, b1 = bands[bi]
            bands[bi] = (min(b0, ln['y'] - main_s * 1.05), max(b1, ln['y'] + main_s * 0.45))
            continue
        # Find slot before first band whose y0 > ln['y']
        slot = len(bands)
        for si, (by0, by1) in enumerate(bands):
            if ln['y'] < by0:
                slot = si
                break
        prose_lines_by_slot[slot].append(ln)

    # Re-merge bands if expansion made them overlap
    # (Skip re-merging complexity if bands stay disjoint; only crop PDF if bands exist)
    # Build output sequence interleaving prose slots and cropped graphic PDFs
    out_parts = []
    crops_made = 0
    src_pdf_bytes = None
    src_doc = None
    sx_scale = sy_scale = 1.0
    if bands:
        src_svg = fitz.open(str(svg_path))
        pw_pt, ph_pt = float(src_svg[0].rect.width), float(src_svg[0].rect.height)
        sx_scale = pw_pt / w
        sy_scale = ph_pt / h
        src_pdf_bytes = src_svg.convert_to_pdf()
        src_svg.close()
        src_doc = fitz.open(stream=src_pdf_bytes, filetype='pdf')

    try:
        for slot in range(len(bands) + 1):
            if prose_lines_by_slot[slot]:
                p_tex = nc.format_lines_to_tex(vb, prose_lines_by_slot[slot])
                if p_tex:
                    p_tex = p_tex.replace(r'}\underline{', r'}\allowbreak \underline{')
                    p_tex = re.sub(r'\\underline\{((?:[^{}]|\{[^{}]*\})*\\ce\{[^{}]*\}(?:[^{}]|\{[^{}]*\})*)\}', _split_ce_underline, p_tex)
                    out_parts.append(p_tex)
            if slot < len(bands):
                by0, by1 = bands[slot]
                # Clamp to content area excluding running header/footer
                cy0 = max(oy + 48.0, by0 - 3.0)
                cy1 = min(oy + h - 66.0, by1 + 3.0)
                cx0 = max(ox + 18.0, ox + 22.0)
                cx1 = min(ox + w - 18.0, ox + w - 22.0)
                if cy1 - cy0 < 4.0:
                    continue
                # Map SVG coords -> PDF page rect coords
                px0 = (cx0 - ox) * sx_scale
                px1 = (cx1 - ox) * sx_scale
                py0 = (cy0 - oy) * sy_scale
                py1 = (cy1 - oy) * sy_scale
                # Clamp tightly
                cw_pt, ch_pt = px1 - px0, py1 - py0
                if cw_pt < 5.0 or ch_pt < 5.0:
                    continue
                fig_name = f'ct_{eid}_p{pi}_b{slot}.pdf'
                fig_path = fig_dir / fig_name
                out_pdf = fitz.open()
                pg = out_pdf.new_page(width=cw_pt, height=ch_pt)
                pg.show_pdf_page(pg.rect, src_doc, 0, clip=fitz.Rect(px0, py0, px1, py1))
                out_pdf.save(str(fig_path), garbage=3, deflate=True)
                out_pdf.close()
                # Fit cleanly inside textwidth=449.8bp and textheight<=620bp
                disp_w = min(435.0, cw_pt * 0.92)
                if ch_pt * (disp_w / cw_pt) > 580.0:
                    disp_w = cw_pt * (580.0 / ch_pt)
                out_parts.append(
                    r'\par\smallskip\begin{center}'
                    + rf'\includegraphics[width={disp_w:.1f}bp]{{tex/chem/figures/{fig_name}}}'
                    + r'\end{center}\smallskip'
                )
                crops_made += 1
    finally:
        if src_doc is not None:
            src_doc.close()

    return '\n\\par\\medskip\\noindent '.join(p for p in out_parts if p).strip(), crops_made


def _split_ce_underline(m):
    inner = m.group(1)
    if len(inner) <= 10 or r'\underline' in inner or r'\(' in inner or r'\)' in inner:
        return m.group(0)
    tokens = []
    i = 0
    n = len(inner)
    while i < n:
        if inner.startswith(r'\ce{', i) or inner.startswith(r'\mathrm{', i):
            j = inner.find('{', i)
            depth = 1
            k = j + 1
            while k < n and depth > 0:
                if inner[k] == '{': depth += 1
                elif inner[k] == '}': depth -= 1
                k += 1
            tokens.append(inner[i:k])
            i = k
        else:
            tokens.append(inner[i])
            i += 1
    chunks = []
    buf = []
    vis_len = 0
    for tk in tokens:
        buf.append(tk)
        vis_len += 4 if tk.startswith('\\') else 1
        if tk in '，、。' or vis_len >= 6:
            chunks.append(r'\underline{' + ''.join(buf) + '}')
            buf = []
            vis_len = 0
    if buf:
        chunks.append(r'\underline{' + ''.join(buf) + '}')
    return r'\allowbreak '.join(chunks)


def main():
    out_dir = Path(sys.argv[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    fig_dir = HERE / 'figures'
    fig_dir.mkdir(parents=True, exist_ok=True)
    # Clean previous ct_*.pdf crops
    for old in fig_dir.glob('ct_*.pdf'):
        old.unlink()

    js = (ROOT / 'assets' / 'js' / 'chem-center.js').read_text(encoding='utf-8')
    entries = json.loads(js[js.index('['):js.rindex(']') + 1])
    done = []
    total_crops = 0
    for e in entries:
        eid = e['id']
        page_texs = []
        e_crops = 0
        for pi, pg in enumerate(e['pages']):
            svg_path = ROOT / 'assets' / 'chem-center' / pg
            if not svg_path.is_file():
                continue
            pt, nc_cnt = convert_page_to_tex_and_crops(eid, pi, svg_path, fig_dir)
            if pt:
                page_texs.append(pt)
                e_crops += nc_cnt
        full_tex = '\n\\clearpage\n'.join(page_texs) + '\n'
        (out_dir / f'{eid}.tex').write_text(full_tex, encoding='utf-8')
        done.append(eid)
        total_crops += e_crops
        print(f'  {eid:22s}: pages_kept={len(page_texs):2d}/{len(e["pages"]):2d} crops={e_crops:3d} chars={len(full_tex)}')
    print(f'COMMON TEST DONE: {len(done)}/{len(entries)} booklets, total vector band crops={total_crops}')
    (out_dir / 'done.json').write_text(json.dumps(done, ensure_ascii=False, indent=1), encoding='utf-8')


if __name__ == '__main__':
    main()
