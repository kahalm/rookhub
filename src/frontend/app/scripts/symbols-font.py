#!/usr/bin/env python3
"""Baut public/fonts/rookhub-symbols-<hash>.woff2: die Bewertungszeichen aus CALC_EVALS, die Roboto nicht enthält.

Selbst gezeichnet (keine fremde Schrift, keine Lizenz). Aufruf aus src/frontend/app, braucht fonttools + brotli:
    python3 scripts/symbols-font.py
Neuer Name im Ergebnis -> in public/fonts/fonts.css eintragen, alte Datei löschen.
"""
import glob
import hashlib
import io
import math
import os

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

W, T = 600, 64  # Dickte (wie Courier New), Strichstärke


def poly(pen, pts):
    """Ein Vieleck, immer im selben Umlaufsinn — überlappende Teile füllen sich so, statt sich auszusparen."""
    area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))
    pts = [(round(x), round(y)) for x, y in (pts if area < 0 else pts[::-1])]
    pen.moveTo(pts[0])
    for p in pts[1:]:
        pen.lineTo(p)
    pen.closePath()


def line(pen, a, b, t=T):
    dx, dy = b[0] - a[0], b[1] - a[1]
    n = math.hypot(dx, dy)
    ox, oy = -dy / n * t / 2, dx / n * t / 2
    poly(pen, [(a[0] + ox, a[1] + oy), (b[0] + ox, b[1] + oy), (b[0] - ox, b[1] - oy), (a[0] - ox, a[1] - oy)])


def curve(pen, f, steps=64, t=T):
    pts = [f(2 * math.pi * i / steps) for i in range(steps)]
    for i, a in enumerate(pts):
        b = pts[(i + 1) % steps]
        ex, ey = (b[0] - a[0]) * .15, (b[1] - a[1]) * .15  # leicht überlappen: keine Fugen
        line(pen, (a[0] - ex, a[1] - ey), (b[0] + ex, b[1] + ey), t)


def plus(pen, y, r=170):
    line(pen, (300 - r, y), (300 + r, y))
    line(pen, (300, y - r), (300, y + r))


def equals(pen, y):
    for d in (-70, 70):
        line(pen, (80, y + d), (520, y + d))


def arrow(pen, a, b, h=130):
    line(pen, a, b)
    n = math.hypot(b[0] - a[0], b[1] - a[1])
    ux, uy = (b[0] - a[0]) / n, (b[1] - a[1]) / n
    for s in (1, -1):
        line(pen, (b[0] - ux * h - uy * h * s, b[1] - uy * h + ux * h * s), (b[0] + ux * T / 3, b[1] + uy * T / 3))


def infinity(pen):
    curve(pen, lambda a: (300 + 235 * math.cos(a), 130 + 215 * math.sin(a) * math.cos(a)))


def dot(pen):
    poly(pen, [(300 + 60 * math.cos(math.pi * i / 12), 330 + 60 * math.sin(math.pi * i / 12)) for i in range(24)])


GLYPHS = {
    0x2191: lambda p: arrow(p, (300, 0), (300, 640)),
    0x2192: lambda p: arrow(p, (50, 330), (550, 330)),
    0x21C6: lambda p: (arrow(p, (550, 470), (50, 470), 110), arrow(p, (50, 190), (550, 190), 110)),
    0x2213: lambda p: (line(p, (90, 610), (510, 610)), plus(p, 290, 210)),
    0x2A00: lambda p: (curve(p, lambda a: (300 + 235 * math.cos(a), 330 + 235 * math.sin(a))), dot(p)),
    0x2A71: lambda p: (equals(p, 520), plus(p, 180)),
    0x2A72: lambda p: (plus(p, 500), equals(p, 130)),
    0x2BF9: lambda p: (equals(p, 510), infinity(p)),
}


def glyph(draw=None):
    pen = TTGlyphPen(None)
    if draw:
        draw(pen)
    return pen.glyph()


names = {cp: f"uni{cp:04X}" for cp in GLYPHS}
fb = FontBuilder(1000, isTTF=True)
fb.setupGlyphOrder([".notdef", *names.values()])
fb.setupCharacterMap(names)
fb.setupGlyf({".notdef": glyph(), **{names[cp]: glyph(d) for cp, d in GLYPHS.items()}})
fb.setupHorizontalMetrics({n: (W, 0) for n in [".notdef", *names.values()]})
fb.setupHorizontalHeader(ascent=800, descent=-200)
fb.setupNameTable({"familyName": "RookHub Symbols", "styleName": "Regular"})
fb.setupOS2(sTypoAscender=800, sTypoDescender=-200, usWinAscent=800, usWinDescent=200)
fb.setupPost()
fb.font["head"].created = fb.font["head"].modified = 0  # gleicher Inhalt, gleicher Hash
fb.font.recalcTimestamp = False
fb.font.flavor = "woff2"
buf = io.BytesIO()
fb.save(buf)
data = buf.getvalue()
for old in glob.glob("public/fonts/rookhub-symbols-*.woff2"):
    os.remove(old)
name = f"rookhub-symbols-{hashlib.sha256(data).hexdigest()[:8]}.woff2"
with open(f"public/fonts/{name}", "wb") as f:
    f.write(data)
print(name, len(data), "unicode-range:", ", ".join(f"U+{cp:04X}" for cp in GLYPHS))
