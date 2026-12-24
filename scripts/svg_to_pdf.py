#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""SVG -> vector PDF helper for the LuaLaTeX test-paper builder.

Uses PyMuPDF (MuPDF) when available.  The output keeps vector graphics; no
rasterisation is performed.  This script is invoked by lualatex_testpdf.py).

Examples:
  svg_to_pdf.py --svg input.svg --out out.pdf
  svg_to_pdf.py --svg input.svg --out crop.pdf --crop 29.5,43.5,512.5,216.5 \
                --cut 389.33,93.33
  svg_to_pdf.py --page-count out.pdf
  svg_to_pdf.py --info input.svg
"""
import argparse
import json
import sys


def load_pymupdf():
    try:
        import pymupdf  # type: ignore
        return pymupdf
    except Exception:
        try:
            import fitz  # type: ignore
            return fitz
        except Exception:
            return None


def parse_pair(text):
    if text is None:
        return None
    parts = [p.strip() for p in str(text).split(',')]
    if len(parts) != 2:
        raise ValueError('expected x,y')
    return float(parts[0]), float(parts[1])


def parse_quad(text):
    if text is None:
        return None
    parts = [p.strip() for p in str(text).split(',')]
    if len(parts) != 4:
        raise ValueError('expected x0,y0,x1,y1')
    return tuple(float(p) for p in parts)


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--svg')
    parser.add_argument('--out')
    parser.add_argument('--crop', help='x0,y0,x1,y1 in SVG user units')
    parser.add_argument('--cut', help='cutX,cutY absolute SVG user units; white-fill bottom-right')
    parser.add_argument('--page-count')
    parser.add_argument('--info', action='store_true')
    parser.add_argument('--version', action='store_true')
    args = parser.parse_args(argv)

    pdf = load_pymupdf()
    if pdf is None:
        print('PyMuPDF is not available in this Python interpreter', file=sys.stderr)
        return 3
    if args.version:
        print(getattr(pdf, '__version__', 'unknown'))
        return 0
    if args.page_count:
        doc = pdf.open(args.page_count)
        try:
            print(doc.page_count)
        finally:
            doc.close()
        return 0
    if not args.svg or not args.out:
        parser.error('--svg and --out are required')

    src_svg = pdf.open(args.svg)
    try:
        if not src_svg.page_count:
            print('SVG has no page', file=sys.stderr)
            return 2
        info = {
            'width': float(src_svg[0].rect.width),
            'height': float(src_svg[0].rect.height),
            'pages': int(src_svg.page_count),
        }
        if args.info:
            print(json.dumps(info))
            return 0
        pdf_bytes = src_svg.convert_to_pdf()
    finally:
        src_svg.close()

    src = pdf.open(stream=pdf_bytes, filetype='pdf')
    try:
        if not src.page_count:
            print('SVG conversion produced no page', file=sys.stderr)
            return 2
        if args.crop:
            x0, y0, x1, y1 = parse_quad(args.crop)
            if not (x1 > x0 and y1 > y0):
                raise ValueError('invalid crop rectangle')
            cw, ch = x1 - x0, y1 - y0
            out = pdf.open()
            try:
                page = out.new_page(width=cw, height=ch)
                page.show_pdf_page(page.rect, src, 0, clip=pdf.Rect(x0, y0, x1, y1))
                if args.cut:
                    cx, cy = parse_pair(args.cut)
                    lx = max(0.0, min(cw, cx - x0))
                    ly = max(0.0, min(ch, cy - y0))
                    if lx < cw and ly < ch:
                        page.draw_rect(
                            pdf.Rect(lx, ly, cw, ch),
                            color=None,
                            fill=(1.0, 1.0, 1.0),
                            overlay=True,
                        )
                out.save(args.out, garbage=3, deflate=True)
            finally:
                out.close()
        else:
            src.save(args.out, garbage=3, deflate=True)
    finally:
        src.close()
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as exc:  # pragma: no cover - command line error path
        print('svg_to_pdf error: %s' % exc, file=sys.stderr)
        sys.exit(1)
