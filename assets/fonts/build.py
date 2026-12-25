"""Cuts the two typefaces the interface is set in, from the open originals in node_modules.

    pip install fonttools brotli && python assets/fonts/build.py

Big Shoulders, the City of Chicago's own face, gets what a dashboard needs and it lacks: figures of one width, and a
lean of 13 degrees to match the wordmark. Overpass, the lettering of the interstate signs, sits high on its line, so
its line is moved to put capitals in the middle of a button.
"""
import math
import shutil
from pathlib import Path

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables as ot
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).parents[2]
SOURCE = ROOT / 'node_modules/@fontsource-variable'
OUT = ROOT / 'src/ui/fonts'
LEAN = math.tan(math.radians(13))
FIGURES = 'zero one two three four five six seven eight nine'.split()


def save(font, name):
    """Split the line's height evenly about the middle of a capital, leaving the height as it was. Then sign it and pack it."""
    hhea, os2 = font['hhea'], font['OS/2']
    height, middle = hhea.ascent - hhea.descent, os2.sCapHeight / 2
    top, foot = round(middle + height / 2), round(middle - height / 2)
    hhea.ascent, hhea.descent = os2.sTypoAscender, os2.sTypoDescender = top, foot
    os2.usWinAscent, os2.usWinDescent = top, -foot
    font['name'].setName('This Font Software is licensed under the SIL Open Font License, Version 1.1.', 13, 3, 1, 0x409)
    font['name'].setName('https://openfontlicense.org', 14, 3, 1, 0x409)
    font.save(OUT / f'{name}.woff2')


def tabular(font):
    """Put the figures of one width behind `font-variant-numeric: tabular-nums`, beside the features the face has."""
    gsub = font['GSUB'].table
    table = ot.SingleSubst()
    table.mapping = {f: f'{f}.tnum' for f in FIGURES}
    lookup = ot.Lookup()
    lookup.LookupType, lookup.LookupFlag, lookup.SubTable, lookup.SubTableCount = 1, 0, [table], 1
    gsub.LookupList.Lookup.append(lookup)
    record = ot.FeatureRecord()
    record.FeatureTag, record.Feature = 'tnum', ot.Feature()
    record.Feature.FeatureParams, record.Feature.LookupListIndex = None, [len(gsub.LookupList.Lookup) - 1]
    gsub.FeatureList.FeatureRecord.append(record)
    for script in gsub.ScriptList.ScriptRecord:
        for language in [script.Script.DefaultLangSys, *(r.LangSys for r in script.Script.LangSysRecord)]:
            language.FeatureIndex.append(len(gsub.FeatureList.FeatureRecord) - 1)


def shoulders(name, weight, size):
    font = instantiateVariableFont(TTFont(SOURCE / 'big-shoulders/files/big-shoulders-latin-opsz-normal.woff2'), {'wght': weight, 'opsz': size})
    glyphs, metrics = font.getGlyphSet(), font['hmtx'].metrics
    middle, wide = font['OS/2'].sCapHeight / 2, metrics['zero'][0]

    def draw(glyph, shift=0):
        """Lean a glyph about the middle of a capital, so it stays over its own place on the line."""
        flat, pen = DecomposingRecordingPen(glyphs), TTGlyphPen(None)
        glyphs[glyph].draw(flat)
        flat.replay(TransformPen(pen, (1, 0, LEAN, 1, shift - LEAN * middle, 0)))
        return pen.glyph()

    order = font.getGlyphOrder()
    cut = {glyph: draw(glyph) for glyph in order}
    cut |= {f'{figure}.tnum': draw(figure, (wide - metrics[figure][0]) / 2) for figure in FIGURES}
    for figure in FIGURES:
        metrics[f'{figure}.tnum'] = (wide, 0)
    font.setGlyphOrder(order + [f'{figure}.tnum' for figure in FIGURES])
    for glyph, outline in cut.items():
        font['glyf'][glyph] = outline
        outline.recalcBounds(font['glyf'])
        metrics[glyph] = (metrics[glyph][0], getattr(outline, 'xMin', 0))
    tabular(font)
    font['post'].italicAngle = -13
    save(font, name)


def overpass():
    font = instantiateVariableFont(TTFont(SOURCE / 'overpass/files/overpass-latin-wght-normal.woff2'), {'wght': (400, 900)})
    save(font, 'overpass')


OUT.mkdir(parents=True, exist_ok=True)
shoulders('shoulders-900', 900, 72)
shoulders('shoulders-700', 760, 24)
overpass()
for face in ('big-shoulders', 'overpass'):
    shutil.copyfile(SOURCE / face / 'LICENSE', OUT / f'{face}-OFL.txt')
for file in sorted(OUT.glob('*.woff2')):
    print(f'{file.name}: {file.stat().st_size / 1000:.1f} kB')
