# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools==4.60.1", "brotli==1.1.0"]
# ///
"""Writes the two web fonts under src/lib/assets/fonts/ from pinned Google Fonts sources.

Usage: npm run fonts:build   (needs uv and network access; run only to change a font)

- Bricolage Grotesque, headings and wordmark: optical size pinned at 96 (the display drawing), width
  at 100, weights 600 to 800.
- Stack Sans Text, everything else: weights 400 to 700.

Both lack U+202F, the space French puts inside « 2 850,00 € ». The browser would draw it from a
fallback font of another width, so it is mapped to the no-break space glyph. The licence allows such
changes: neither font reserves its name.
"""

import hashlib
import io
import os
import sys
import urllib.request
from pathlib import Path

from fontTools import subset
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


def fetch(path: str) -> bytes:
    with urllib.request.urlopen(f"{SOURCE}/{path}", timeout=60) as r:
        return r.read()


def main() -> None:
    os.environ["SOURCE_DATE_EPOCH"] = "0"  # same bytes on every run
    root = Path(__file__).parents[2]
    out = root / "src/lib/assets/fonts"
    for name, spec in FONTS.items():
        data = fetch(spec["path"])
        digest = hashlib.sha256(data).hexdigest()
        if digest != spec["sha256"]:
            sys.exit(f"{name}: sha256 {digest}, expected {spec['sha256']}")
        font = instantiateVariableFont(TTFont(io.BytesIO(data), recalcTimestamp=False), spec["limits"])
        # The instancer drops glyphs with no variation from gvar and the subsetter expects them all;
        # a save and reload fills them in.
        whole = io.BytesIO()
        font.save(whole)
        font = TTFont(io.BytesIO(whole.getvalue()), recalcTimestamp=False)
        for table in font["cmap"].tables:
            if table.isUnicode():
                table.cmap.setdefault(0x202F, table.cmap[0x00A0])
        cmap = font.getBestCmap()
        for glyph in {cmap[0x20], cmap[0xA0]}:
            advance, bearing = font["hmtx"][glyph]
            font["hmtx"][glyph] = (advance + spec["widen_space"], bearing)
        options = subset.Options()
        options.layout_features = ["ccmp", "kern", "liga", "locl", "mark", "tnum"]
        options.name_IDs = ["*"]  # keeps the copyright and licence records inside each file
        options.flavor = "woff2"
        s = subset.Subsetter(options)
        s.populate(unicodes=subset.parse_unicodes(UNICODES))
        s.subset(font)
        font.flavor = "woff2"
        target = out / f"{name}.woff2"
        font.save(target)
        # Under static/, so the built app carries each licence beside its font.
        (root / "static/fonts" / f"{name}.OFL.txt").write_bytes(fetch(f"{spec['path'].split('/')[0]}/OFL.txt"))
        print(target.name, target.stat().st_size, "bytes,", len(font.getBestCmap()), "characters")


if __name__ == "__main__":
    main()
