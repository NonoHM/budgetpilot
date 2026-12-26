# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools==4.60.1", "brotli==1.1.0", "uharfbuzz==0.51.6"]
# ///
"""Outlines « BudgetPilot » from the app's own heading font and writes path.mjs beside this file.

Usage: uv run --no-project scripts/brand/wordmark/outline.py, then npm run brand:build
"""

import io
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

TEXT = "BudgetPilot"
WEIGHT = 700

here = Path(__file__).parent
font = TTFont(here.parents[2] / "src/lib/assets/fonts/bricolage-grotesque.woff2")
font = instantiateVariableFont(font, {"wght": WEIGHT})
font.flavor = None
data = io.BytesIO()
font.save(data)

# HarfBuzz applies the font's kerning, as the browser does for the live name.
buf = hb.Buffer()
buf.add_str(TEXT)
buf.guess_segment_properties()
hb.shape(hb.Font(hb.Face(data.getvalue())), buf)

glyphs, order = font.getGlyphSet(), font.getGlyphOrder()
svg = SVGPathPen(glyphs, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
ink = BoundsPen(glyphs)
x = 0
for info, pos in zip(buf.glyph_infos, buf.glyph_positions, strict=True):
    for pen in (svg, ink):
        # Flip y so the path reads top-down like the rest of the SVG.
        glyphs[order[info.codepoint]].draw(TransformPen(pen, (1, 0, 0, -1, x + pos.x_offset, 0)))
    x += pos.x_advance
x0, top, x1, bottom = (round(v, 1) for v in ink.bounds)

(here / "path.mjs").write_text(
    f"""// Outlined "{TEXT}": Bricolage Grotesque {WEIGHT}, optical size 96, kerned by HarfBuzz.
// Font units ({font["head"].unitsPerEm}/em), y down, baseline y=0. Written by outline.py beside this file.
export const CAP_HEIGHT = {font["OS/2"].sCapHeight};
export const INK = {{ x0: {x0}, x1: {x1}, top: {top}, bottom: {bottom} }};
export const WORDMARK_PATH =
	'{svg.getCommands()}';
"""
)
print("path.mjs", TEXT, (x0, top, x1, bottom))
