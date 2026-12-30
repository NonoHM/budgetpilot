# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools==4.60.1", "brotli==1.1.0"]
# ///
"""Writes the two web fonts under src/lib/assets/fonts/, and those a PDF export can embed under
src/lib/pdf/fonts/, from pinned Google Fonts sources.

Usage: npm run fonts:build   (needs uv and network access; run only to change a font)

- Bricolage Grotesque, headings and wordmark: optical size pinned at 96 (the display drawing), width
  at 100, weights 600 to 800.
- Stack Sans Text, everything else: weights 400 to 700.
- Geist, Nunito, Archivo Narrow, Source Serif 4 and IBM Plex Mono: the other faces a member can pick for
  a PDF (#1722). A browser loads them on the page of that choice alone.

The first two lack U+202F, the space French puts inside « 2 850,00 € ». The browser would draw it from a
fallback font of another width, so it is mapped to the no-break space glyph. Both also lack U+25CF, the
dot that stands for a hidden amount (#1826), and Stack Sans Text's bullet is too small for it: at 12 px a
row of them reads as a dashed line. It is drawn here, the same in both. The licence allows such changes:
neither font reserves its name.

A PDF takes one file per weight, as plain TrueType: from a woff2, pdfkit copies packed outlines as
they are, and every letter comes out blank. It takes no composite glyph (« é » made of « e » and an
accent) either: pdfkit leaves their parts out of the list of glyphs it writes, which PDF/UA-1
refuses (7.21.4.2). Its figures are all of one width from the start: asked for by feature, pdfkit
lays every word out again instead of once.
"""

import hashlib
import io
import json
import os
import sys
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

COMMIT = "d50d12f162efc7bde4ce60f64b03949c56c9f317"
SOURCE = f"https://raw.githubusercontent.com/google/fonts/{COMMIT}/ofl"
# Latin-1 and Latin Extended-A, Romanian comma letters, punctuation, currencies, arrows and the math
# signs the app writes. Anything else in a member's own text falls back to the system face.
UNICODES = (
    "0000-017F,0192,0218-021B,02C6-02DD,0300-0308,1E9E,2010-2027,202F-203A,2044,"
    "20A0-20BF,2116,2122,2190-2193,2212,2215,2248,2260,2264-2265"
)
FONTS = {
    "bricolage-grotesque": {
        "path": "bricolagegrotesque/BricolageGrotesque%5Bopsz%2Cwdth%2Cwght%5D.ttf",
        "sha256": "413e7357809ddd12fd80a96a8a396de0e401638d4acd3cb3e37532f0472ac682",
        "limits": {"opsz": 96, "wdth": 100, "wght": (600, 700, 800)},
        "widen_space": 0,
    },
    "stack-sans-text": {
        "path": "stacksanstext/StackSansText%5Bwght%5D.ttf",
        "sha256": "6a9be24c1371f9344d5b1f243a08928e6324a6426e9f3b3716a7936ae4751256",
        "limits": {"wght": (400, 400, 700)},
        # Its word space is 0.235 em: at 11 px « PROCHE LIMITE » read as one word.
        "widen_space": 35,
    },
}

# Read by the PDF export alone. A list of sources: one drawn per weight.
PRINT_FONTS = {
    "geist": {
        "path": "geist/Geist%5Bwght%5D.ttf",
        "sha256": "73894e0448cae90a92b6c2f8732b7bb9acb7b94c418bff559dad4a18e1de9659",
        "limits": {},
        "widen_space": 0,
    },
    "nunito": {
        "path": "nunito/Nunito%5Bwght%5D.ttf",
        "sha256": "bb55a5ca5c2042335b3991af27c4d0705d0ef41cac6164ac737fd8f2a1e85207",
        "limits": {},
        "widen_space": 0,
    },
    "archivo-narrow": {
        "path": "archivonarrow/ArchivoNarrow%5Bwght%5D.ttf",
        "sha256": "adbe027f625c8393ae0f6e174e32e233dda485bc3eda5153ce428275394ef97f",
        "limits": {},
        "widen_space": 0,
    },
    "source-serif": {
        "path": "sourceserif4/SourceSerif4%5Bopsz%2Cwght%5D.ttf",
        "sha256": "97b2d4da6e3cb494b5a1e66ae176914d852ccabef49e0c02c0df25f3e39aca0b",
        "limits": {},
        "widen_space": 0,
    },
    "plex-mono-400": {
        "path": "ibmplexmono/IBMPlexMono-Regular.ttf",
        "sha256": "6a3412f058c7d8dfd9170c41e85ade48e5156ecb89356110ca57a0a27734af46",
        "limits": None,
        "widen_space": 0,
    },
    "plex-mono-700": {
        "path": "ibmplexmono/IBMPlexMono-Bold.ttf",
        "sha256": "ac27abd6450a64dd94467580a02fe6235156d5b92f2926ebbc8e7489df64e0be",
        "limits": None,
        "widen_space": 0,
    },
}
# Each face a PDF can be set in: file of the source, then the axes of each drawing. `text` and
# `strong` draw the amounts, so their figures are of one width.
PRINT = {
    "budgetpilot": {
        "text": ("stack-sans-text", {"wght": 400}),
        "strong": ("stack-sans-text", {"wght": 700}),
        "title": ("bricolage-grotesque", {"wght": 700}),
    },
    "geist": {
        "text": ("geist", {"wght": 400}),
        "strong": ("geist", {"wght": 600}),
        "title": ("geist", {"wght": 700}),
    },
    "rounded": {
        "text": ("nunito", {"wght": 400}),
        "strong": ("nunito", {"wght": 700}),
        "title": ("nunito", {"wght": 800}),
    },
    "narrow": {
        "text": ("archivo-narrow", {"wght": 400}),
        "strong": ("archivo-narrow", {"wght": 600}),
        "title": ("archivo-narrow", {"wght": 700}),
    },
    "serif": {
        "text": ("source-serif", {"wght": 400, "opsz": 9}),
        "strong": ("source-serif", {"wght": 600, "opsz": 14}),
        "title": ("source-serif", {"wght": 600, "opsz": 60}),
    },
    "mono": {
        "text": ("plex-mono-400", {}),
        "strong": ("plex-mono-700", {}),
        "title": ("plex-mono-700", {}),
    },
}


def fetch(path: str) -> bytes:
    with urllib.request.urlopen(f"{SOURCE}/{path}", timeout=60) as r:
        return r.read()


def source(name: str) -> bytes:
    spec = (FONTS | PRINT_FONTS)[name]
    data = fetch(spec["path"])
    digest = hashlib.sha256(data).hexdigest()
    if digest != spec["sha256"]:
        sys.exit(f"{name}: sha256 {digest}, expected {spec['sha256']}")
    return data


def draw_hidden_dot(font: TTFont) -> None:
    """A disc of 0.34 em in a cell of 0.44, at mid-height of the figures it replaces."""
    centre, middle, radius, off = 220, 350, 170, 70  # off: tan(22.5°) of the radius
    pen = TTGlyphPen(None)
    pen.moveTo((centre + radius, middle))
    for on, a, b in (
        ((0, -radius), (radius, -off), (off, -radius)),
        ((-radius, 0), (-off, -radius), (-radius, -off)),
        ((0, radius), (-radius, off), (-off, radius)),
        ((radius, 0), (off, radius), (radius, off)),
    ):
        pen.qCurveTo(*((centre + x, middle + y) for x, y in (a, b, on)))
    pen.closePath()
    name = "hiddendot"
    font.ensureDecompiled()  # tables count the glyphs as they are read
    font.setGlyphOrder([*font.getGlyphOrder(), name])
    font["glyf"][name] = pen.glyph()
    font["hmtx"][name] = (440, centre - radius)
    if "gvar" in font:
        font["gvar"].variations[name] = []
        # The map gives each glyph its width deltas: this one takes those of a glyph that has none.
        font["HVAR"].table.AdvWidthMap.mapping[name] = 0xFFFFFFFF
    for table in font["cmap"].tables:
        if table.isUnicode():
            table.cmap[0x25CF] = name


def build(data: bytes, limits: dict | None, widen_space: int, hidden_dot: bool = False) -> TTFont:
    font = TTFont(io.BytesIO(data), recalcTimestamp=False)
    if limits is not None:
        font = instantiateVariableFont(font, limits)
    # The instancer drops glyphs with no variation from gvar and the subsetter expects them all;
    # a save and reload fills them in.
    whole = io.BytesIO()
    font.save(whole)
    font = TTFont(io.BytesIO(whole.getvalue()), recalcTimestamp=False)
    for table in font["cmap"].tables:
        if table.isUnicode():
            table.cmap.setdefault(0x202F, table.cmap[0x00A0])
    if hidden_dot:
        draw_hidden_dot(font)
    cmap = font.getBestCmap()
    for glyph in {cmap[0x20], cmap[0xA0]}:
        advance, bearing = font["hmtx"][glyph]
        font["hmtx"][glyph] = (advance + widen_space, bearing)
    options = subset.Options()
    options.layout_features = ["ccmp", "kern", "liga", "locl", "mark", "tnum"]
    options.name_IDs = ["*"]  # keeps the copyright and licence records inside each file
    options.flavor = "woff2"
    s = subset.Subsetter(options)
    s.populate(unicodes=[*subset.parse_unicodes(UNICODES), *([0x25CF] if hidden_dot else [])])
    s.subset(font)
    font.flavor = "woff2"
    return font


def without_composites(font: TTFont) -> None:
    glyphs = font.getGlyphSet()
    for name in font.getGlyphOrder():
        if font["glyf"][name].isComposite():
            drawing = DecomposingRecordingPen(glyphs)
            glyphs[name].draw(drawing)
            pen = TTGlyphPen(None)
            drawing.replay(pen)
            font["glyf"][name] = pen.glyph()


def with_tabular_figures(font: TTFont) -> None:
    gsub = font["GSUB"].table
    wide: dict[str, str] = {}
    for record in gsub.FeatureList.FeatureRecord:
        if record.FeatureTag == "tnum":
            for index in record.Feature.LookupListIndex:
                for table in gsub.LookupList.Lookup[index].SubTable:
                    wide |= getattr(table, "ExtSubTable", table).mapping
    for table in font["cmap"].tables:
        table.cmap = {code: wide.get(name, name) for code, name in table.cmap.items()}
    if len({font["hmtx"][font.getBestCmap()[ord(figure)]][0] for figure in "0123456789"}) != 1:
        sys.exit("the figures are not of one width")


def save(font: TTFont, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    font.save(target)
    print(target.name, target.stat().st_size, "bytes,", len(font.getBestCmap()), "characters")


def as_ranges(codes: set[int]) -> list[list[int]]:
    """What the three drawings of a face all hold, as [first, last] ranges."""
    ranges: list[list[int]] = []
    for code in sorted(codes):
        if ranges and ranges[-1][1] == code - 1:
            ranges[-1][1] = code
        else:
            ranges.append([code, code])
    return ranges


def main() -> None:
    os.environ["SOURCE_DATE_EPOCH"] = "0"  # same bytes on every run
    root = Path(__file__).parents[2]
    def save_licence(name: str, spec: dict) -> None:
        # Under static/, so the built app carries each licence beside its font.
        (root / "static/fonts" / f"{name}.OFL.txt").write_bytes(fetch(f"{spec['path'].split('/')[0]}/OFL.txt"))

    sources = {name: source(name) for name in FONTS | PRINT_FONTS}
    for name, spec in FONTS.items():
        font = build(sources[name], spec["limits"], spec["widen_space"], hidden_dot=True)
        save(font, root / "src/lib/assets/fonts" / f"{name}.woff2")
        save_licence(name, spec)
    for name in ("geist", "nunito", "archivo-narrow", "source-serif", "plex-mono-400"):
        save_licence(name.removesuffix("-400"), PRINT_FONTS[name])
    characters = {}
    for face, drawings in PRINT.items():
        held = []
        for use, (name, axes) in drawings.items():
            spec = (FONTS | PRINT_FONTS)[name]
            limits = None if spec["limits"] is None else {**spec["limits"], **axes}
            font = build(sources[name], limits, spec["widen_space"])
            without_composites(font)
            if use != "title":
                with_tabular_figures(font)
            font.flavor = None
            save(font, root / "src/lib/pdf/fonts" / f"{face}-{use}.ttf")
            held.append(set(font.getBestCmap()))
        characters[face] = as_ranges(set.intersection(*held))
    (root / "src/lib/pdf/fonts/characters.json").write_text(json.dumps(characters) + "\n")


if __name__ == "__main__":
    main()
