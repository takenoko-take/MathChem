#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""LuaLaTeX test-paper builder for 入試問題ライブラリ.

Flow:
  browser (assets/js/testpdf.js) downloads testpdf-job-*.json
  -> user double-clicks テストPDFを作成.command
  -> this script validates the JSON, chooses ready/review/SVG, generates a
     LuaLaTeX wrapper from templates/lualatex/booklet.tex, compiles with
     lualatex, saves the PDF next to the job JSON and opens it.

Safety:
  * job JSON is data only; no paths/IDs from it are used as shell arguments
    or arbitrary TeX inputs.  Catalog raw IDs must match [A-Za-z0-9_-]+ and
    are looked up only at fixed locations under the site root.
  * metadata and personal question/answer text are escaped; math mode is
    checked against dangerous TeX primitives.
  * generated TeX files are scanned before \\input, and lualatex runs with
    -no-shell-escape.
  * work files live in a persistent folder under ~/Library/Application
    Support (not TMPDIR) so the build does not depend on a temporary path.

Python 3.9+ standard library only (PyMuPDF is invoked through svg_to_pdf.py).
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_SITE_ROOT = SCRIPT_DIR.parent
TEMPLATE_PATH = SCRIPT_DIR.parent / 'templates' / 'lualatex' / 'booklet.tex'
HELPER_PATH = SCRIPT_DIR / 'svg_to_pdf.py'
BUILD_ROOT = Path.home() / 'Library' / 'Application Support' / 'ExamQuestionLibrary' / 'testpdf-build'
SYSTEM_MINCHO_TTC = Path('/System/Library/Fonts/ヒラギノ明朝 ProN.ttc')

APP_NAME = '入試問題ライブラリ'
JOB_KIND = 'testpdf-job'
PAGE_W = 595.276
PAGE_CENTER_X = 297.638
TEXT_W = 449.8
BODY_TOP = 108.0
CONT_TOP = 119.05
BODY_MAX_H = 671.8
MAX_ITEMS = 500

FONT_ASCENT_RATIO = 0.88  # Hiragino / HaranoAji align within <0.2bp at this value

COVER_NOTES = [
    '試験の合図があるまで、この問題冊子を開いてはいけません。',
    'この問題冊子は全部で@@CONTENT_PAGES@@ページあります。落丁、乱丁または印刷不鮮明の箇所があったら、手を\n挙げて監督者に知らせなさい。',
    '解答には、必ず黒色鉛筆（または黒色シャープペンシル）を使用しなさい。',
    '解答用紙の指定欄に、クラス、氏名を記入しなさい。指定欄以外にこれらを記入してはいけませ\nん。',
    '解答は、必ず解答用紙の指定された箇所に記入しなさい。',
    '解答用紙の解答欄に、関係のない文字、記号、符号などを記入してはいけません。また、解答用\n紙の欄外の余白には，何も書いてはいけません。',
    'この問題冊子の余白は，計算用に使用してもよいが、どのページも切り離してはいけません。',
    '解答用紙は、持ち帰ってはいけません。',
    '試験終了後、問題冊子は持ち帰りなさい。',
]

# Commands that must never appear in generated body fragments / preambles.
# (File I/O, Lua execution, shell escape, catcode tricks, engine primitives.)
DANGEROUS_CMD_RE = re.compile(
    r'\\(?:'
    r'input|include|InputIfFileExists|openin|openout|closein|closeout|'
    r'read|readline|write|immediate|special|directlua|latelua|luaexec|'
    r'luadirect|catcode|endinput|dump|shipout|output|everypar|everymath|'
    r'everydisplay|everyhbox|everyvbox|everyjob|scantokens|primitive|'
    r'csname|endcsname|pdfextension|pdfvariable|pdfprimitive|pdffiledump|'
    r'filemoddate|filesize|filelines|shellescape|openout_any|openin_any|'
    r'jobname|usepackage|documentclass|RequirePackage|makeatletter|'
    r'makeatother|lowercase|uppercase|tracingall|tracingmacros|'
    r'tracingcommands|showbox|showthe|message|errhelp|batchmode|'
    r'nonstopmode|scrollmode|errorstopmode|interactionmode|'
    r'outputmode|saveimageresource|saveboxresource|pdfobj|pdfxform'
    r')\b'
)
MATH_ENVS = {
    'aligned', 'alignedat', 'gathered', 'split', 'cases', 'dcases',
    'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix',
    'array', 'smallmatrix', 'subarray',
}
MATH_BLOCKED_RE = re.compile(
    r'\\(?:input|include|openin|openout|read|readline|write|directlua|latelua|'
    r'luaexec|luadirect|catcode|special|def|edef|gdef|xdef|let|futurelet|'
    r'newcommand|renewcommand|providecommand|makeatletter|csname|endcsname|'
    r'expandafter|noexpand|scantokens|shipout|output|insert|mark|verb|'
    r'href|url|htmlClass|htmlId|htmlStyle|htmlData|includegraphics|'
    r'class|style|id|data|require|usepackage|documentclass)\b'
)


class BuildError(Exception):
    pass


class Notify:
    """Optional native macOS dialogs; never used when --no-dialog is given."""
    def __init__(self, enabled):
        self.enabled = enabled and shutil.which('osascript') is not None
        self.last_error = None

    def _osa(self, script, *args):
        if not self.enabled:
            return None
        try:
            proc = subprocess.run(
                ['osascript', '-e', script] + list(args),
                capture_output=True, text=True, timeout=120,
            )
        except Exception as exc:
            self.last_error = str(exc)
            return None
        if proc.returncode != 0:
            self.last_error = (proc.stderr or proc.stdout or '').strip()
            return None
        return proc.stdout.strip()

    def info(self, title, message):
        if not self.enabled:
            print('[%s] %s' % (title, message))
            return
        script = (
            'on run argv\n'
            '  display dialog (item 2 of argv) with title (item 1 of argv) '
            'buttons {"OK"} default button "OK" with icon note\n'
            'end run'
        )
        self._osa(script, title, message[:1800])

    def alert(self, title, message):
        if not self.enabled:
            print('[%s] %s' % (title, message), file=sys.stderr)
            return
        script = (
            'on run argv\n'
            '  display alert (item 1 of argv) message (item 2 of argv) as critical '
            'buttons {"OK"} default button "OK"\n'
            'end run'
        )
        self._osa(script, title, message[:1800])

    def choose_job(self):
        downloads = Path.home() / 'Downloads'
        candidates = []
        try:
            candidates = sorted(
                downloads.glob('testpdf-job-*.json'),
                key=lambda p: p.stat().st_mtime,
                reverse=True,
            )
        except Exception:
            candidates = []
        if not self.enabled:
            if candidates:
                return candidates[0]
            return None
        if candidates:
            latest = candidates[0]
            msg = (
                '最新の設定JSONを使いますか？\n\n%s\n%s\n\n'
                '「別のファイルを選ぶ」で任意の testpdf-job-*.json を選択できます。'
                % (latest.name, time.strftime('%Y-%m-%d %H:%M:%S', time.localtime(latest.stat().st_mtime)))
            )
            script = (
                'on run argv\n'
                '  set d to display dialog (item 1 of argv) with title "テストPDFを作成" '
                'buttons {"キャンセル", "別のファイルを選ぶ", "最新を使う"} '
                'default button "最新を使う" with icon note\n'
                '  return button returned of d\n'
                'end run'
            )
            choice = self._osa(script, msg)
            if choice == '最新を使う':
                return latest
            if choice != '別のファイルを選ぶ':
                return None
        script = (
            'on run argv\n'
            '  set f to choose file with prompt "LuaLaTeX用の設定JSON（testpdf-job-*.json）を選択してください" '
            'default location (path to downloads folder)\n'
            '  return POSIX path of f\n'
            'end run'
        )
        picked = self._osa(script)
        if not picked:
            return None
        return Path(picked)


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def single_line(value, max_len=300):
    if value is None:
        return ''
    if not isinstance(value, str):
        value = str(value)
    value = value.replace('\r\n', '\n').replace('\r', '\n')
    value = ''.join(ch for ch in value if ch == '\n' or ch == '\t' or ord(ch) >= 32)
    value = re.sub(r'[\n\t]+', ' ', value)
    value = re.sub(r'[ \u3000]+', ' ', value).strip()
    return value[:max_len]


def multiline(value, max_len=40000):
    if value is None:
        return ''
    if not isinstance(value, str):
        value = str(value)
    value = value.replace('\r\n', '\n').replace('\r', '\n')
    value = ''.join(ch for ch in value if ch == '\n' or ch == '\t' or ord(ch) >= 32)
    return value[:max_len].strip('\n')


def fmt_num(value):
    text = ('%.4f' % float(value)).rstrip('0').rstrip('.')
    return text if text not in ('', '-0') else '0'


def tex_escape_chars(text):
    mapping = {
        '\\': r'\textbackslash{}',
        '{': r'\textbraceleft{}',
        '}': r'\textbraceright{}',
        '$': r'\$',
        '&': r'\&',
        '#': r'\#',
        '%': r'\%',
        '_': r'\_',
        '~': r'\textasciitilde{}',
        '^': r'\textasciicircum{}',
    }
    return ''.join(mapping.get(ch, ch) for ch in text)


def tex_escape_char(ch):
    if ch == ' ':
        return r'\ '
    if ch == '\u3000':
        return r'\ '
    return tex_escape_chars(ch)


def tex_escape_text(text):
    return tex_escape_chars(single_line(text))


def tracked_text(text, em):
    text = single_line(text)
    if not text:
        return ''
    if not em:
        return tex_escape_chars(text)
    piece = (r'\hspace{%.4fem}' % em) if em else ''
    return piece.join(tex_escape_char(ch) for ch in text) + (piece if em else '')


def estimate_text_width(text, size, tracking):
    total = 0.0
    for ch in text:
        if ch == ' ' or ch == '\u3000':
            total += 0.3
        elif ord(ch) < 128:
            total += 0.56
        else:
            total += 1.0
        total += tracking
    return total * size


def tikz_text_node(text, top, size, x, *, anchor='base', semi=True, tracking=0.0,
                   palt=False, max_width=None, escape=True):
    text = single_line(text)
    if not text:
        return ''
    if max_width:
        est = estimate_text_width(text, size, tracking)
        if est > max_width and est > 0:
            size = size * (max_width / est)
    baseline = top + FONT_ASCENT_RATIO * size
    font = r'\fontsize{%sbp}{%sbp}\selectfont' % (fmt_num(size), fmt_num(size))
    if semi:
        font += r'\TestPdfSemi'
    if escape:
        content = tracked_text(text, tracking)
    else:
        content = text
    if palt:
        content = r'\addfontfeature{RawFeature=+palt}' + content
    anchor_opt = 'base west' if anchor == 'base west' else 'base'
    return (
        r'\node[anchor=%s,inner sep=0,outer sep=0,font={%s}] '
        r'at ([xshift=%sbp,yshift=-%sbp]current page.north west) {%s};'
        % (anchor_opt, font, fmt_num(x), fmt_num(baseline), content)
    )


def parse_svg_size(path):
    try:
        head = path.read_text(encoding='utf-8', errors='ignore')[:4000]
    except Exception:
        head = ''
    m = re.search(r'<svg\b[^>]*>', head, re.S | re.I)
    tag = m.group(0) if m else head
    wm = re.search(r'\bwidth\s*=\s*["\']\s*([0-9]+(?:\.[0-9]+)?)\s*(?:px)?\s*["\']', tag, re.I)
    hm = re.search(r'\bheight\s*=\s*["\']\s*([0-9]+(?:\.[0-9]+)?)\s*(?:px)?\s*["\']', tag, re.I)
    if wm and hm:
        w, h = float(wm.group(1)), float(hm.group(1))
        if w > 0 and h > 0:
            return w, h
    vm = re.search(r'\bviewBox\s*=\s*["\']\s*([-0-9.]+)[ ,]+([-0-9.]+)[ ,]+([0-9.]+)[ ,]+([0-9.]+)\s*["\']', tag, re.I)
    if vm:
        w, h = float(vm.group(3)), float(vm.group(4))
        if w > 0 and h > 0:
            return w, h
    return None


def parse_print_crops(site_root):
    path = site_root / 'assets' / 'js' / 'print-crops.js'
    table = {}
    if not path.is_file():
        return table
    try:
        text = path.read_text(encoding='utf-8', errors='ignore')
    except Exception:
        return table
    for m in re.finditer(r'"([A-Za-z0-9_-]+)"\s*:\s*\[([0-9eE+\-.,\s]+)\]', text):
        key = m.group(1)
        try:
            vals = [float(p.strip()) for p in m.group(2).split(',') if p.strip()]
        except ValueError:
            continue
        if len(vals) in (6, 8):
            table[key] = vals
    return table


def load_status(site_root, folder):
    path = site_root / 'tex' / folder / 'status.json'
    out = {}
    if not path.is_file():
        return out
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except Exception:
        return out
    if not isinstance(data, dict):
        return out
    for key, value in data.items():
        if not isinstance(key, str):
            continue
        if isinstance(value, str):
            status = value.strip().lower()
        elif isinstance(value, dict):
            status = str(value.get('status', '')).strip().lower()
        else:
            continue
        if status in ('ready', 'review'):
            out[key] = status
    return out


def strip_tex_comments(text):
    lines = []
    for line in text.splitlines():
        out = []
        escaped = False
        for ch in line:
            if ch == '%' and not escaped:
                break
            out.append(ch)
            if ch == '\\':
                escaped = not escaped
            else:
                escaped = False
        lines.append(''.join(out))
    return '\n'.join(lines)


def scan_tex_security(text, is_preamble=False):
    cleaned = strip_tex_comments(text)
    if '^^' in cleaned:
        return False, '^^ エスケープ'
    m = DANGEROUS_CMD_RE.search(cleaned)
    if m:
        if is_preamble and m.group(0) in (r'\usepackage', r'\documentclass', r'\RequirePackage', r'\makeatletter', r'\makeatother'):
            # package loading / makeatletter are allowed only in a preamble.
            pass
        else:
            return False, m.group(0)
    if is_preamble and m:
        # check remaining occurrences after allowing package commands
        rest = cleaned
        for token in (r'\usepackage', r'\documentclass', r'\RequirePackage', r'\makeatletter', r'\makeatother'):
            rest = rest.replace(token, '')
        m2 = DANGEROUS_CMD_RE.search(rest)
        if m2:
            return False, m2.group(0)
    return True, ''


def check_math_safe(inner):
    if not isinstance(inner, str) or len(inner) > 8000:
        return False, '長すぎる数式'
    if '^^' in inner or '#' in inner or '%' in inner or '\x00' in inner:
        return False, '危険な文字'
    cleaned = strip_tex_comments(inner)  # comments are rejected above anyway
    m = MATH_BLOCKED_RE.search(cleaned)
    if m:
        return False, m.group(0)
    for em in re.finditer(r'\\begin\s*\{([^{}]*)\}', cleaned):
        if em.group(1).strip() not in MATH_ENVS:
            return False, '環境 ' + em.group(1)
    for em in re.finditer(r'\\end\s*\{([^{}]*)\}', cleaned):
        if em.group(1).strip() not in MATH_ENVS:
            return False, '環境 ' + em.group(1)
    return True, ''


def find_unescaped(text, needle, start):
    i = start
    n = len(text)
    while i <= n - len(needle):
        idx = text.find(needle, i)
        if idx == -1:
            return -1
        # count preceding backslashes
        bs = 0
        j = idx - 1
        while j >= 0 and text[j] == '\\':
            bs += 1
            j -= 1
        if bs % 2 == 0:
            return idx
        i = idx + 1
    return -1


def split_math_segments(text):
    """Return list of ('text', str) / ('math', inner, display, raw) segments."""
    segments = []
    buf = []
    i = 0
    n = len(text)

    def flush():
        if buf:
            segments.append(('text', ''.join(buf)))
            buf.clear()

    while i < n:
        if text.startswith('\\$', i):
            buf.append('$')
            i += 2
            continue
        if text.startswith('$$', i):
            end = find_unescaped(text, '$$', i + 2)
            if end != -1:
                flush()
                segments.append(('math', text[i + 2:end], True, text[i:end + 2]))
                i = end + 2
                continue
        if text.startswith('\\[', i):
            end = find_unescaped(text, '\\]', i + 2)
            if end != -1:
                flush()
                segments.append(('math', text[i + 2:end], True, text[i:end + 2]))
                i = end + 2
                continue
        if text.startswith('\\(', i):
            end = find_unescaped(text, '\\)', i + 2)
            if end != -1:
                flush()
                segments.append(('math', text[i + 2:end], False, text[i:end + 2]))
                i = end + 2
                continue
        if text[i] == '$' and (i == 0 or text[i - 1] != '\\'):
            end = find_unescaped(text, '$', i + 1)
            if end != -1:
                flush()
                segments.append(('math', text[i + 1:end], False, text[i:end + 1]))
                i = end + 1
                continue
        buf.append(text[i])
        i += 1
    flush()
    return segments


def text_segment_to_tex(text):
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    lines = text.split('\n')
    # Keep a single line break as a normal paragraph break without indentation.
    escaped = [tex_escape_chars(line) for line in lines]
    return r'\par '.join(escaped)


def personal_text_to_tex(text, warnings, label):
    text = multiline(text)
    if not text:
        return ''
    out = []
    for seg in split_math_segments(text):
        if seg[0] == 'text':
            out.append(text_segment_to_tex(seg[1]))
        else:
            _, inner, display, raw = seg
            ok, reason = check_math_safe(inner)
            if ok:
                if display:
                    out.append(r'\[' + inner + r'\]')
                else:
                    out.append('$' + inner + '$')
            else:
                warnings.append('%s: 数式を安全チェックでプレーンテキスト化（%s）' % (label, reason))
                out.append(tex_escape_chars(raw))
    result = ''.join(out)
    result = re.sub(r'(\s*\\par\s*)+$', '', result)
    return result.strip()


def font_setup_tex():
    if SYSTEM_MINCHO_TTC.is_file():
        return '\n'.join([
            r'\setmainjfont[Path=/System/Library/Fonts/,FontIndex=0,Scale=1,'
            r'BoldFont={ヒラギノ明朝 ProN},BoldFeatures={FontIndex=2,Scale=1}]{ヒラギノ明朝 ProN}',
            r'\setmainfont[Path=/System/Library/Fonts/,FontIndex=0,Scale=1,'
            r'BoldFont={ヒラギノ明朝 ProN},BoldFeatures={FontIndex=2,Scale=1}]{ヒラギノ明朝 ProN}',
            r'\newjfontfamily\TestPdfSemiJP[Path=/System/Library/Fonts/,FontIndex=2,Scale=1]{ヒラギノ明朝 ProN}',
            r'\newfontfamily\TestPdfSemiLatin[Path=/System/Library/Fonts/,FontIndex=2,Scale=1]{ヒラギノ明朝 ProN}',
            r'\newcommand{\TestPdfSemi}{\TestPdfSemiJP\TestPdfSemiLatin}',
        ])
    # Fallback bundled with TeX Live.
    return '\n'.join([
        r'\setmainjfont{HaranoAjiMincho-Regular}[BoldFont=HaranoAjiMincho-Bold,Scale=1]',
        r'\setmainfont{HaranoAjiMincho-Regular}[BoldFont=HaranoAjiMincho-Bold,Scale=1]',
        r'\newjfontfamily\TestPdfSemiJP{HaranoAjiMincho-Bold}',
        r'\newfontfamily\TestPdfSemiLatin{HaranoAjiMincho-Bold}',
        r'\newcommand{\TestPdfSemi}{\TestPdfSemiJP\TestPdfSemiLatin}',
    ])


# ---------------------------------------------------------------------------
# SVG / PDF helper bridge
# ---------------------------------------------------------------------------

class Tools:
    def __init__(self, site_root):
        self.site_root = site_root
        self.svg_python = self._find_svg_python()
        self.lualatex = self._find_lualatex()

    def _find_svg_python(self):
        candidates = [sys.executable]
        for path in (
            '/Library/Frameworks/Python.framework/Versions/3.14/bin/python3',
            '/opt/homebrew/bin/python3',
            '/usr/local/bin/python3',
            '/usr/bin/python3',
        ):
            if path not in candidates and Path(path).exists():
                candidates.append(path)
        for which in ('python3', 'python'):
            p = shutil.which(which)
            if p and p not in candidates:
                candidates.append(p)
        for cand in candidates:
            try:
                proc = subprocess.run(
                    [cand, '-c', 'import pymupdf'],
                    capture_output=True, text=True, timeout=15,
                )
            except Exception:
                continue
            if proc.returncode == 0:
                return cand
            try:
                proc = subprocess.run(
                    [cand, '-c', 'import fitz'],
                    capture_output=True, text=True, timeout=15,
                )
            except Exception:
                continue
            if proc.returncode == 0:
                return cand
        raise BuildError(
            'SVGをベクターPDFへ変換するPyMuPDFが見つかりません。'
            'Python環境（pymupdf）を確認してください。'
        )

    def _find_lualatex(self):
        candidates = [
            shutil.which('lualatex'),
            '/Library/TeX/texbin/lualatex',
            '/usr/local/texlive/2026/bin/universal-darwin/lualatex',
            '/usr/local/texlive/2025/bin/universal-darwin/lualatex',
        ]
        for cand in candidates:
            if cand and Path(cand).exists():
                return cand
        raise BuildError(
            'lualatex が見つかりません。TeX Live（LuaLaTeX）をインストールし、'
            '/Library/TeX/texbin をPATHに加えてください。'
        )

    def convert_svg(self, svg_path, out_path, crop=None, cut=None):
        if not svg_path.is_file():
            raise BuildError('SVGが見つかりません: %s' % svg_path.name)
        cmd = [
            self.svg_python, str(HELPER_PATH),
            '--svg', str(svg_path), '--out', str(out_path),
        ]
        if crop:
            cmd += ['--crop', ','.join(fmt_num(v) for v in crop)]
        if cut:
            cmd += ['--cut', ','.join(fmt_num(v) for v in cut)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if proc.returncode != 0:
            msg = (proc.stderr or proc.stdout or '').strip()
            raise BuildError('SVG→PDF変換に失敗しました（%s）: %s' % (svg_path.name, msg))

    def page_count(self, pdf_path):
        try:
            import pymupdf  # type: ignore
            doc = pymupdf.open(str(pdf_path))
            try:
                return int(doc.page_count)
            finally:
                doc.close()
        except Exception:
            pass
        try:
            import fitz  # type: ignore
            doc = fitz.open(str(pdf_path))
            try:
                return int(doc.page_count)
            finally:
                doc.close()
        except Exception:
            pass
        proc = subprocess.run(
            [self.svg_python, str(HELPER_PATH), '--page-count', str(pdf_path)],
            capture_output=True, text=True, timeout=30,
        )
        if proc.returncode != 0:
            raise BuildError('PDFページ数を取得できません: %s' % (proc.stderr or '').strip())
        return int(proc.stdout.strip())


# ---------------------------------------------------------------------------
# Job validation
# ---------------------------------------------------------------------------

def normalize_job_options(raw):
    raw = raw if isinstance(raw, dict) else {}
    def b(key, default):
        value = raw.get(key, default)
        return value if isinstance(value, bool) else default
    title = single_line(raw.get('title'), 200) or '入試数学演習'
    return {
        'title': title,
        'round': single_line(raw.get('round'), 100),
        'examName': single_line(raw.get('examName'), 200),
        'points': single_line(raw.get('points'), 100),
        'time': single_line(raw.get('time'), 200),
        'calcSheet': b('calcSheet', True),
        'answers': b('answers', False),
        'meiFields': b('meiFields', True),
        'useReviewTex': b('useReviewTex', True),
        'useScanDraft': b('useScanDraft', False),
    }


def load_job(path):
    path = Path(path)
    if not path.is_file():
        raise BuildError('設定JSONが見つかりません: %s' % path)
    if path.stat().st_size > 8 * 1024 * 1024:
        raise BuildError('設定JSONが大きすぎます（8MB超）。')
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except Exception as exc:
        raise BuildError('設定JSONを読み込めません: %s' % exc)
    if not isinstance(data, dict):
        raise BuildError('設定JSONの形式が正しくありません。')
    if data.get('app') != APP_NAME or data.get('kind') != JOB_KIND:
        raise BuildError('このファイルはテストPDF設定JSON（testpdf-job）ではありません。')
    items_raw = data.get('items')
    if not isinstance(items_raw, list) or not items_raw or len(items_raw) > MAX_ITEMS:
        raise BuildError('設定JSONに出力できる問題（items）がありません。')
    options = normalize_job_options(data.get('options'))
    items = []
    warnings = []
    for idx, raw in enumerate(items_raw, 1):
        if not isinstance(raw, dict):
            warnings.append('項目%d: 形式が不正なため除外しました。' % idx)
            continue
        item = {
            'id': single_line(raw.get('id'), 200),
            'title': single_line(raw.get('title'), 300),
            'catalog': raw.get('catalog') is True,
        }
        if item['catalog']:
            ctype = raw.get('catalogType')
            if ctype not in ('math', 'chem'):
                warnings.append('項目%d: 科目種別が不正なため除外しました。' % idx)
                continue
            raw_id = raw.get('rawId')
            if not isinstance(raw_id, str) or not re.match(r'^[A-Za-z0-9_-]{1,160}$', raw_id):
                warnings.append('項目%d: 問題IDが不正なため除外しました。' % idx)
                continue
            item['catalogType'] = ctype
            item['rawId'] = raw_id
            if ctype == 'chem':
                source_key = raw.get('sourceKey')
                if source_key not in ('chem-univ', 'chem-center'):
                    source_key = 'chem-center' if raw_id.startswith('c_') else 'chem-univ'
                item['sourceKey'] = source_key
                pages = raw.get('pages')
                clean_pages = []
                if isinstance(pages, list):
                    for name in pages[:200]:
                        if not isinstance(name, str):
                            continue
                        name = name.replace('\\', '/').split('/')[-1]
                        if re.match(r'^[A-Za-z0-9_.-]{1,200}\.svg$', name) and '..' not in name:
                            clean_pages.append(name)
                item['pages'] = clean_pages
            else:
                item['sourceKey'] = 'math-uee'
        else:
            item['catalog'] = False
            item['question'] = multiline(raw.get('question'), 20000)
            item['answer'] = multiline(raw.get('answer'), 30000)
        items.append(item)
    if not items:
        raise BuildError('安全チェック後に出力できる問題がありません。')
    list_info = data.get('list') if isinstance(data.get('list'), dict) else {}
    return {
        'options': options,
        'items': items,
        'list': {
            'id': single_line(list_info.get('id'), 200),
            'name': single_line(list_info.get('name'), 200),
        },
        'warnings': warnings,
        'createdAt': single_line(data.get('createdAt'), 100),
    }


# ---------------------------------------------------------------------------
# Booklet assembly
# ---------------------------------------------------------------------------

def cover_tex(options, content_pages):
    lines = []
    notes = [n.replace('@@CONTENT_PAGES@@', str(content_pages)) for n in COVER_NOTES]
    # target span-box tops measured from the reference PDF
    lines.append(tikz_text_node(options['title'], 145.7, 19.0, PAGE_CENTER_X,
                                semi=True, tracking=0.20, max_width=525))
    if options['round']:
        lines.append(tikz_text_node(options['round'], 183.6, 19.4, PAGE_CENTER_X,
                                    semi=True, tracking=0.105, max_width=525))
    if options['examName']:
        lines.append(tikz_text_node(options['examName'], 220.8, 18.9, PAGE_CENTER_X,
                                    semi=True, tracking=0.007, max_width=525))
    if options['points']:
        lines.append(tikz_text_node(options['points'], 261.2, 11.5, PAGE_CENTER_X,
                                    semi=True, tracking=0.064, palt=True, max_width=525))
    if options['time']:
        lines.append(tikz_text_node(options['time'], 302.0, 12.0, PAGE_CENTER_X,
                                    semi=True, tracking=0.109, palt=True, max_width=525))
    lines.append(tikz_text_node('注意事項', 352.7, 11.5, PAGE_CENTER_X,
                                semi=True, tracking=0.978, max_width=525))

    note_top = 387.4
    pitch = 16.6
    line_index = 0
    for number, item in enumerate(notes, 1):
        for line_idx, line in enumerate(item.split('\n')):
            top = note_top + line_index * pitch
            if line_idx == 0:
                lines.append(tikz_text_node(str(number), top, 9.6, 91.0,
                                            anchor='base west', semi=False,
                                            tracking=0.0, palt=True))
            lines.append(tikz_text_node(line, top, 9.6, 105.5,
                                        anchor='base west', semi=False,
                                        tracking=0.0, palt=True))
            line_index += 1

    if options['meiFields']:
        # Matches the reference box geometry (outer path 142.875..453.375 /
        # 700.125..736.125, 0.75bp rule, inner bars at 184.875/245.625/277.875).
        lines.append(
            r'\draw[line width=0.75bp] ([xshift=142.875bp,yshift=-700.125bp]current page.north west) '
            r'rectangle ([xshift=453.375bp,yshift=-736.125bp]current page.north west);'
        )
        for x in (184.875, 245.625, 277.875):
            lines.append(
                r'\draw[line width=0.75bp] ([xshift=%sbp,yshift=-700.5bp]current page.north west) '
                r'-- ([xshift=%sbp,yshift=-735.75bp]current page.north west);'
                % (fmt_num(x), fmt_num(x))
            )
        lines.append(tikz_text_node('クラス', 712.3, 9.85, 164.1, semi=True, palt=True))
        lines.append(tikz_text_node('氏名', 712.3, 9.85, 261.8, semi=True, palt=True))
    return '\n'.join(x for x in lines if x)


def calc_sheet_tex():
    return '\n'.join([
        r'\null',
        r'\begin{tikzpicture}[remember picture,overlay]',
        tikz_text_node('計算用紙', 98.6, 10.5, PAGE_CENTER_X, semi=True),
        tikz_text_node('（切り離さないで用いよ。）', 133.1, 10.5, PAGE_CENTER_X, semi=True),
        r'\end{tikzpicture}',
        r'\clearpage',
    ])


def header_tex(label):
    return tikz_text_node(label, 84.8, 12.5, PAGE_CENTER_X, semi=True)


def make_report_label(item, number):
    title = item.get('title') or ''
    if item.get('catalog'):
        raw = item.get('rawId') or item.get('id') or ''
        return '第%d問（%s）' % (number, raw)
    return '第%d問（個人問題）' % number


def prepare_booklet(job, site_root, tools, build_dir, options, notifier=None):
    """Build TeX strings (cover generated later) and convert SVG figures.

    Returns dict with body_tex, footnote config, estimate, report lines.
    """
    warnings = list(job.get('warnings', []))
    report = []
    review_lines = []
    estimate = 0
    body_blocks = []
    answer_blocks = []
    question_number = 0
    fig_counter = [0]

    crops = parse_print_crops(site_root)
    status_maps = {
        'math': load_status(site_root, 'math'),
        'chem': load_status(site_root, 'chem'),
    }
    layout_file = site_root / 'tex' / 'chem' / 'layout.json'
    native_file = site_root / 'tex' / 'chem' / 'native.json'
    positioned = set()
    if layout_file.is_file():
        positioned.update(json.loads(layout_file.read_text(encoding='utf-8')))
    if native_file.is_file():
        native_data = json.loads(native_file.read_text(encoding='utf-8'))
        positioned.update(native_data.keys() if isinstance(native_data, dict) else native_data)
    warnings_if_missing = []

    def next_fig_name():
        fig_counter[0] += 1
        return 'fig-%03d.pdf' % fig_counter[0]

    def asset_paths_for(item):
        ctype = item['catalogType']
        raw_id = item['rawId']
        if ctype == 'math':
            return [(site_root / 'assets' / 'uee' / (raw_id + '.svg'))]
        base_dir = 'chem-center' if item.get('sourceKey') == 'chem-center' else 'chem-univ'
        out = []
        for name in item.get('pages', []):
            out.append(site_root / 'assets' / base_dir / name)
        return out

    def svg_available(item):
        if not item.get('catalog'):
            return False
        if item.get('catalogType') == 'math':
            crop = crops.get(item['rawId'])
            if not crop:
                return False
            svg = site_root / 'assets' / 'uee' / (item['rawId'] + '.svg')
            return svg.is_file()
        pages = asset_paths_for(item)
        return bool(pages) and all(p.is_file() for p in pages)

    def build_svg_pages(item, number, label, header_label, is_review_fallback):
        nonlocal estimate
        ctype = item['catalogType']
        raw_id = item['rawId']
        if ctype == 'math':
            crop = crops.get(raw_id)
            if not crop:
                return False, '図版情報（print-crops.js）がありません'
            svg = site_root / 'assets' / 'uee' / (raw_id + '.svg')
            if not svg.is_file():
                return False, 'SVGファイルが見つかりません'
            x0, y0, x1, y1, full_w, full_h = crop[:6]
            cut = crop[6:8] if len(crop) == 8 else None
            cw, ch = x1 - x0, y1 - y0
            if cw <= 0 or ch <= 0:
                return False, '図版範囲が不正です'
            scale = TEXT_W / (cw * 0.75)
            if scale > 1.6:
                scale = 1.6
            if ch * 0.75 * scale > BODY_MAX_H:
                scale = BODY_MAX_H / (ch * 0.75)
            out_w = cw * 0.75 * scale
            out_h = ch * 0.75 * scale
            pad_l = max(0.0, (TEXT_W - out_w) / 2.0)
            left = 25.597 * 72.0 / 25.4 + pad_l
            fig = next_fig_name()
            try:
                tools.convert_svg(svg, build_dir / fig, crop=(x0, y0, x1, y1), cut=cut)
            except Exception as exc:
                return False, str(exc)
            lines = [
                r'\null',
                r'\begin{tikzpicture}[remember picture,overlay]',
                header_tex(header_label),
                r'\node[anchor=north west,inner sep=0,outer sep=0] at '
                r'([xshift=%sbp,yshift=-%sbp]current page.north west) '
                r'{\includegraphics[width=%sbp,height=%sbp]{%s}};'
                % (fmt_num(left), fmt_num(BODY_TOP), fmt_num(out_w), fmt_num(out_h), fig),
                r'\end{tikzpicture}',
                r'\clearpage',
            ]
            body_blocks.append('\n'.join(lines))
            estimate += 1
            return True, ''

        # chem pages
        paths = asset_paths_for(item)
        if not paths or not all(p.is_file() for p in paths):
            return False, '化学のページSVGが見つかりません'
        for page_idx, svg in enumerate(paths):
            size = parse_svg_size(svg)
            if not size:
                return False, 'SVGサイズを取得できません: %s' % svg.name
            w, h = size
            scale = 1.0
            if w * 0.75 > TEXT_W:
                scale = min(scale, TEXT_W / (w * 0.75))
            if h * 0.75 > BODY_MAX_H:
                scale = min(scale, BODY_MAX_H / (h * 0.75))
            out_w = w * 0.75 * scale
            out_h = h * 0.75 * scale
            left = 25.597 * 72.0 / 25.4 + max(0.0, (TEXT_W - out_w) / 2.0)
            top = BODY_TOP if page_idx == 0 else CONT_TOP
            fig = next_fig_name()
            try:
                tools.convert_svg(svg, build_dir / fig)
            except Exception as exc:
                return False, str(exc)
            lines = [r'\null', r'\begin{tikzpicture}[remember picture,overlay]']
            if page_idx == 0:
                lines.append(header_tex(header_label))
            lines += [
                r'\node[anchor=north west,inner sep=0,outer sep=0] at '
                r'([xshift=%sbp,yshift=-%sbp]current page.north west) '
                r'{\includegraphics[width=%sbp,height=%sbp]{%s}};'
                % (fmt_num(left), fmt_num(top), fmt_num(out_w), fmt_num(out_h), fig),
                r'\end{tikzpicture}',
                r'\clearpage',
            ]
            body_blocks.append('\n'.join(lines))
            estimate += 1
        return True, ''

    for item in job['items']:
        question_number += 1
        number = question_number
        label = make_report_label(item, number)
        header_label = '第%d問' % number

        if not item.get('catalog'):
            tex = personal_text_to_tex(item.get('question', ''), warnings, label)
            lines = [
                r'\noindent\begin{tikzpicture}[remember picture,overlay]',
                header_tex(header_label),
                r'\end{tikzpicture}',
                r'{\fontsize{12bp}{16.6bp}\selectfont ' + tex + r'\par}',
                r'\clearpage',
            ]
            body_blocks.append('\n'.join(lines))
            estimate += 1
            if options['calcSheet']:
                body_blocks.append(calc_sheet_tex())
                estimate += 1
            if options['answers']:
                answer_raw = item.get('answer', '').strip()
                if not answer_raw:
                    answer_raw = '（解答・解説は登録されていません）'
                answer_label = '第%d問の解答' % number
                ans_tex = personal_text_to_tex(answer_raw, warnings, answer_label)
                ans_lines = [
                    r'\noindent\begin{tikzpicture}[remember picture,overlay]',
                    header_tex('解答'),
                    r'\end{tikzpicture}',
                    r'{\fontsize{12bp}{16.6bp}\selectfont ' + ans_tex + r'\par}',
                    r'\clearpage',
                ]
                answer_blocks.append('\n'.join(ans_lines))
                estimate += 1
            report.append('%s: 個人問題をTeX組版%s' % (label, '（解答ページあり）' if options['answers'] else ''))
            continue

        ctype = item['catalogType']
        raw_id = item['rawId']
        folder = 'math' if ctype == 'math' else 'chem'
        tex_path = site_root / 'tex' / folder / (raw_id + '.tex')
        status = status_maps[folder].get(raw_id)
        tex_text = None
        tex_problem = ''
        if tex_path.is_file():
            try:
                if tex_path.stat().st_size > 3 * 1024 * 1024:
                    tex_problem = 'TeX断片が大きすぎます'
                else:
                    tex_text = tex_path.read_text(encoding='utf-8')
                    ok, bad = scan_tex_security(tex_text, is_preamble=False)
                    if not ok:
                        tex_problem = '安全チェックによりTeX断片を使用しません（%s）' % bad
                        tex_text = None
            except Exception as exc:
                tex_problem = 'TeX断片を読み込めません（%s）' % exc
                tex_text = None
        has_tex = tex_text is not None
        can_svg = svg_available(item)

        mode = None
        mode_note = ''
        if status == 'ready':
            if has_tex:
                mode = 'tex'
                mode_note = 'TeX本文（ready）'
            else:
                reason = tex_problem or 'tex/%s/%s.tex がありません' % (folder, raw_id)
                warnings.append('%s: readyですがTeX本文を使えないため既存SVGで代用（%s）' % (label, reason))
                if can_svg:
                    mode = 'svg'
                    mode_note = '既存SVGで代用（readyのTeX本文なし）'
        elif status == 'review':
            if (folder == 'chem' and raw_id not in positioned and not options.get('useScanDraft') and can_svg):
                mode = 'svg'
                mode_note = 'スキャン原版をLuaLaTeXで組版'
                review_lines.append('%s: OCR誤読を避けるため原版を使用' % label)
            elif not can_svg and has_tex:
                mode = 'tex'
                mode_note = 'TeX本文（review・SVGなし）'
                review_lines.append('%s: review のTeX本文を使用（SVGなし）' % label)
            elif options['useReviewTex'] and has_tex:
                mode = 'tex'
                mode_note = 'TeX下書き（review・要確認）'
                warnings.append('%s: reviewのTeX下書きを使用しました（内容を確認してください）' % label)
                review_lines.append('%s: review のTeX下書きを使用' % label)
            else:
                if options['useReviewTex'] and not has_tex:
                    warnings.append('%s: reviewのTeX下書きを指定しましたが使えないため既存SVGで代用（%s）' % (label, tex_problem or 'TeX断片なし'))
                else:
                    warnings.append('%s: reviewのため既存SVGで組版しました（TeX下書きは未使用）' % label)
                review_lines.append('%s: review を既存SVGで組版（TeX下書き未使用）' % label)
                if can_svg:
                    mode = 'svg'
                    mode_note = '既存SVG（review・TeX下書き未使用）'
        else:
            reason = 'status.json に登録がありません' if status is None else 'status=%s' % status
            warnings.append('%s: %s。既存SVGで代用します。' % (label, reason))
            if can_svg:
                mode = 'svg'
                mode_note = '既存SVG（status未登録）'

        if mode is None and can_svg:
            mode = 'svg'
            mode_note = '既存SVGで代用'
        if mode is None:
            reason = tex_problem or ('TeX本文なし・SVGなし' if status else 'TeX本文なし・SVGなし（status未登録）')
            warnings.append('%s: 出力できる本文がないためスキップしました（%s）' % (label, reason))
            report.append('%s: スキップ' % label)
            continue

        if mode == 'tex':
            lines = [
                r'\noindent\begin{tikzpicture}[remember picture,overlay]',
                header_tex(header_label),
                r'\end{tikzpicture}',
                r'\input{tex/%s/%s.tex}' % (folder, raw_id),
                r'\clearpage',
            ]
            body_blocks.append('\n'.join(lines))
            estimate += 1 + tex_text.count(r'\clearpage')
            report.append('%s: %s' % (label, mode_note))
        else:
            ok, reason = build_svg_pages(item, number, label, header_label,
                                         is_review_fallback=(status == 'review'))
            if not ok:
                warnings.append('%s: 既存SVGでの組版に失敗したためスキップしました（%s）' % (label, reason))
                report.append('%s: スキップ（%s）' % (label, reason))
                continue
            report.append('%s: %s' % (label, mode_note))

        if options['calcSheet']:
            body_blocks.append(calc_sheet_tex())
            estimate += 1

    if not body_blocks:
        raise BuildError('出力できる問題がありませんでした。\n' + '\n'.join(warnings[:8]))

    # Preamble files (optional, one per folder), safety-checked.
    preamble_lines = []
    for folder in ('math', 'chem'):
        ppath = site_root / 'tex' / folder / 'preamble.tex'
        if not ppath.is_file():
            continue
        try:
            if ppath.stat().st_size > 1024 * 1024:
                warnings.append('tex/%s/preamble.tex が大きいため読み込みませんでした。' % folder)
                continue
            ptext = ppath.read_text(encoding='utf-8')
            ok, bad = scan_tex_security(ptext, is_preamble=True)
            if not ok:
                warnings.append('tex/%s/preamble.tex は安全チェックにより読み込みませんでした（%s）。' % (folder, bad))
                continue
            preamble_lines.append(r'\input{tex/%s/preamble.tex}' % folder)
        except Exception as exc:
            warnings.append('tex/%s/preamble.tex を読み込めませんでした（%s）。' % (folder, exc))

    return {
        'body_tex': '\n\n'.join(body_blocks + answer_blocks),
        'preamble_tex': '\n'.join(preamble_lines),
        'estimate_content_pages': max(1, estimate),
        'warnings': warnings,
        'review_lines': review_lines,
        'report': report,
    }


def compile_booklet(job, site_root, tools, build_dir, assembled):
    template = TEMPLATE_PATH.read_text(encoding='utf-8')
    options = job['options']
    content_pages = assembled['estimate_content_pages']
    main_tex = build_dir / 'main.tex'
    main_pdf = build_dir / 'main.pdf'
    env = os.environ.copy()
    env['TEXINPUTS'] = str(build_dir) + os.pathsep + env.get('TEXINPUTS', '') + os.pathsep
    # Keep persistent cache folder; avoid any dependence on TMPDIR.
    cmd = [
        tools.lualatex,
        '-interaction=nonstopmode',
        '-halt-on-error',
        '-file-line-error',
        '-no-shell-escape',
        '-output-directory=' + str(build_dir),
        str(main_tex),
    ]

    def run_once():
        proc = subprocess.run(
            cmd, cwd=str(site_root), env=env,
            capture_output=True, text=True, timeout=240,
        )
        if proc.returncode != 0:
            log_path = build_dir / 'main.log'
            tail = ''
            if log_path.is_file():
                try:
                    tail = log_path.read_text(encoding='utf-8', errors='replace')[-2500:]
                except Exception:
                    tail = ''
            if not tail:
                tail = ((proc.stdout or '') + '\n' + (proc.stderr or ''))[-2500:]
            raise BuildError('LuaLaTeXの組版に失敗しました。\nログ: %s\n\n%s' % (log_path, tail))

    final_total = None
    for attempt in range(5):
        cover = cover_tex(options, content_pages)
        tex = template
        tex = tex.replace('@@FONT_SETUP@@', font_setup_tex())
        tex = tex.replace('@@PREAMBLES@@', assembled['preamble_tex'])
        tex = tex.replace('@@COVER_CONTENT@@', cover)
        tex = tex.replace('@@BODY_CONTENT@@', assembled['body_tex'])
        main_tex.write_text(tex, encoding='utf-8')
        run_once()
        total = tools.page_count(main_pdf)
        new_cp = total - 2
        if new_cp < 1:
            raise BuildError('PDFページ数が不正です（%dページ）。' % total)
        if new_cp == content_pages:
            # Second pass resolves TikZ remember-picture positions / references.
            run_once()
            total2 = tools.page_count(main_pdf)
            if total2 == total:
                final_total = total
                break
            content_pages = total2 - 2
        else:
            content_pages = new_cp
    if final_total is None:
        raise BuildError('ページ数が安定しませんでした。')
    return main_pdf, content_pages, final_total


def safe_output_path(job_path, site_root, explicit):
    if explicit:
        out = Path(explicit).expanduser()
        if out.exists() and out.is_dir():
            stamp = time.strftime('%Y%m%d-%H%M%S')
            out = out / ('テストPDF_%s.pdf' % stamp)
        out.parent.mkdir(parents=True, exist_ok=True)
        return out
    stamp = time.strftime('%Y%m%d-%H%M%S')
    name = 'テストPDF_%s.pdf' % stamp
    try:
        candidate = job_path.parent / name
        candidate.parent.mkdir(parents=True, exist_ok=True)
        # test writability without leaving a file behind
        probe = candidate.parent
        if os.access(str(probe), os.W_OK):
            return candidate
    except Exception:
        pass
    downloads = Path.home() / 'Downloads'
    downloads.mkdir(parents=True, exist_ok=True)
    return downloads / name


def cleanup_old_runs(keep=3):
    try:
        runs = sorted(
            [p for p in BUILD_ROOT.iterdir() if p.is_dir() and p.name.startswith('run-')],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for old in runs[keep:]:
            shutil.rmtree(old, ignore_errors=True)
    except Exception:
        pass


def make_report_text(out_path, content_pages, total_pages, options, assembled):
    lines = []
    lines.append('PDF: %s' % out_path)
    lines.append('ページ数: 全体 %d ページ（表紙・白紙を含む）／問題冊子 %d ページ' % (total_pages, content_pages))
    lines.append('LuaLaTeX設定: %s%s%s%s' % (
        '計算用紙あり' if options['calcSheet'] else '計算用紙なし',
        '／解答あり' if options['answers'] else '',
        '／reviewのTeX下書き使用' if options['useReviewTex'] else '／reviewは既存SVG',
        '／クラス・氏名欄あり' if options['meiFields'] else '',
    ))
    if assembled['review_lines']:
        lines.append('')
        lines.append('【review（要確認）】')
        lines.extend(assembled['review_lines'])
    if assembled['warnings']:
        lines.append('')
        lines.append('【注意・警告】')
        lines.extend(assembled['warnings'][:20])
        if len(assembled['warnings']) > 20:
            lines.append('…ほか %d 件' % (len(assembled['warnings']) - 20))
    if assembled['report']:
        lines.append('')
        lines.append('【出力内訳】')
        lines.extend(assembled['report'][:30])
    return '\n'.join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description='LuaLaTeXでテストPDFを作成する')
    parser.add_argument('job_path', nargs='?', help='testpdf-job-*.json')
    parser.add_argument('--job', dest='job_opt', help='testpdf-job-*.json')
    parser.add_argument('--site-root', help='入試問題ライブラリのフォルダ')
    parser.add_argument('--out', help='出力PDFパス')
    parser.add_argument('--no-open', action='store_true', help='PDFを自動で開かない')
    parser.add_argument('--no-dialog', action='store_true', help='GUIダイアログを出さない')
    parser.add_argument('--use-review-tex', dest='use_review', action='store_true', default=None)
    args = parser.parse_args(argv)

    site_root = Path(args.site_root).expanduser().resolve() if args.site_root else DEFAULT_SITE_ROOT
    notifier = Notify(not args.no_dialog)
    job_path_arg = args.job_opt or args.job_path
    build_dir = None
    try:
        if not job_path_arg:
            chosen = notifier.choose_job()
            if chosen is None:
                return 0
            job_path = Path(chosen).expanduser()
        else:
            job_path = Path(job_path_arg).expanduser()
        job = load_job(job_path)
        if args.use_review is True:
            job['options']['useReviewTex'] = True

        if not TEMPLATE_PATH.is_file():
            raise BuildError('テンプレートが見つかりません: %s' % TEMPLATE_PATH)
        if not HELPER_PATH.is_file():
            raise BuildError('SVG変換ヘルパーが見つかりません: %s' % HELPER_PATH)

        tools = Tools(site_root)
        BUILD_ROOT.mkdir(parents=True, exist_ok=True)
        run_id = 'run-%s-%d' % (time.strftime('%Y%m%d-%H%M%S'), os.getpid())
        build_dir = BUILD_ROOT / run_id
        build_dir.mkdir(parents=True, exist_ok=True)

        assembled = prepare_booklet(job, site_root, tools, build_dir, job['options'], notifier)
        main_pdf, content_pages, total_pages = compile_booklet(job, site_root, tools, build_dir, assembled)

        out_path = safe_output_path(job_path, site_root, args.out)
        shutil.copyfile(str(main_pdf), str(out_path))
        report_text = make_report_text(out_path, content_pages, total_pages, job['options'], assembled)
        print(report_text)
        if not args.no_open:
            try:
                subprocess.run(['open', str(out_path)], check=False)
            except Exception:
                pass
        # Keep a small text report next to the PDF for later inspection.
        try:
            out_path.with_suffix('.report.txt').write_text(report_text + '\n', encoding='utf-8')
        except Exception:
            pass
        if assembled['review_lines'] or assembled['warnings']:
            notifier.info('テストPDFを作成しました（確認事項あり）', report_text)
        else:
            notifier.info('テストPDFを作成しました', report_text)
        cleanup_old_runs()
        return 0
    except BuildError as exc:
        message = str(exc)
        if build_dir:
            message += '\n\n作業フォルダ: %s' % build_dir
        notifier.alert('テストPDFを作成できませんでした', message)
        print(message, file=sys.stderr)
        return 1
    except Exception as exc:
        message = '予期しないエラー: %s' % exc
        if build_dir:
            message += '\n作業フォルダ: %s' % build_dir
        notifier.alert('テストPDFを作成できませんでした', message)
        print(message, file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
