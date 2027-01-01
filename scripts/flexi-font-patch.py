#!/usr/bin/env python3
"""Flexi 3.0 — corrige acentos PT-BR nas fontes bitmap/TTF do jogo.

Problema: as fontes de UI (`SGktjw.ttf`, `fzcy_gbk.ttf`, `SGdbs_GBK.ttf`, `sghtjw2.ttf`,
`sgshjw.ttf`, `sgszjw.ttf`) têm os glifos acentuados com avanço de largura cheia (em)
ou não têm o glifo (ç ã â ô õ e maiúsculas acentuadas) -> no jogo "Resolução" vira
"Resolu o", "câmera" vira "c mera" e o texto estoura/quebra no meio da palavra.

Este script:
1. extrai as fontes de `res_1.package` (via `scripts/flexi-package.mjs extract`);
2. usa o doador `fonts/wrya.ttf` (Microsoft YaHei, cobre Latin-1 completo);
3. recria os glifos acentuados (U+00A1..U+00FF, exceto ×/÷/soft-hyphen, + travessões,
   aspas curvas e reticências) mapeando o desenho do doador para a caixa do glifo base
   do destino (ex.: caixa de 'a' -> 'á') e com avanço = avanço do glifo base;
4. grava os TTF corrigidos em `--out` (mesma árvore relativa: `font/…`, `fonts/…`).

Depois: `node scripts/flexi-font-build.mjs --orig <res_1.package> --patched <dir> --out <pkg>`.

Uso:
  python scripts/flexi-font-patch.py --orig "<jogo>/res_1.package" --out temp/fonts_patched
"""
import argparse
import os
import shutil
import subprocess
import sys
import unicodedata

from fontTools.ttLib import TTFont
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

TARGETS = {"sgktjw.ttf", "fzcy_gbk.ttf", "sgdbs_gbk.ttf", "sghtjw2.ttf", "sgshjw.ttf", "sgszjw.ttf"}
DONOR = "wrya.ttf"

EXTRA = {0x00AA, 0x00BA, 0x00B0, 0x00B2, 0x00B3, 0x00B9,
         0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2026}
# Símbolos sem decomposição NFD (não têm "base" para herdar caixa/avanço):
# ª º – travessão — sem glifo no SGktjw o texto sai em coluna vertical de glifos errados.
SYMBOLS = {0x00AA, 0x00BA, 0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2026}


def char_set():
    out = []
    for cp in list(range(0x00A1, 0x0100)) + sorted(EXTRA):
        ch = chr(cp)
        cat = unicodedata.category(ch)
        if not cat.startswith("L"):
            if cp not in EXTRA:
                continue
        out.append(cp)
    return out


def glyph_bounds(glyph_set, name):
    pen = BoundsPen(glyph_set)
    glyph_set[name].draw(pen)
    return pen.bounds


def base_char(ch):
    decomp = unicodedata.normalize("NFD", ch)
    base = decomp[0]
    return base


def patch_font(src, dst, donor, stats):
    font = TTFont(src)
    cmap = font.getBestCmap()
    glyph_set = font.getGlyphSet()
    hmtx = font["hmtx"]
    glyf = font["glyf"] if "glyf" in font else None
    if glyf is None:
        shutil.copyfile(src, dst)
        return
    upm = font["head"].unitsPerEm
    dcmap = donor.getBestCmap()
    dgs = donor.getGlyphSet()
    glyph_order = list(font.getGlyphOrder())

    added = 0
    fixed = 0
    skipped = 0
    new_names = []
    metrics = {}

    for cp in char_set():
        ch = chr(cp)
        dname = dcmap.get(cp)
        if not dname:
            skipped += 1
            continue
        base = base_char(ch)
        if base == ch or not base.strip():
            continue
        tbase = cmap.get(ord(base))
        dbase = dcmap.get(ord(base))
        if not tbase or not dbase:
            skipped += 1
            continue
        tb = glyph_bounds(glyph_set, tbase)
        db = glyph_bounds(dgs, dbase)
        if not tb or not db:
            skipped += 1
            continue
        t_adv, _ = hmtx[tbase]
        t_xmin, t_ymin, t_xmax, t_ymax = tb
        d_xmin, d_ymin, d_xmax, d_ymax = db
        if d_xmax - d_xmin <= 0 or d_ymax - d_ymin <= 0:
            skipped += 1
            continue
        sx = (t_xmax - t_xmin) / (d_xmax - d_xmin)
        sy = (t_ymax - t_ymin) / (d_ymax - d_ymin)
        tx = t_xmin - d_xmin * sx
        ty = t_ymin - d_ymin * sy

        tname = cmap.get(cp)
        if tname:
            old_adv, _ = hmtx[tname]
            # glifo existente mas com avanço de largura cheia (ou caixa deslocada) -> refaz
            if old_adv < upm * 0.80 and old_adv <= t_adv * 1.6:
                skipped += 1
                continue
            is_new = False
            # i acentuado (í, ì): o glifo nativo já tem o desenho certo (i sem pingo
            # + acento da própria fonte), só está centralizado no em e com avanço cheio.
            # O doador (YaHei) esticado na caixa estreita do "i" virava um bloco largo;
            # aqui só desloca o glifo nativo para o centro do avanço base e troca o avanço.
            if base == "i" and glyf is not None:
                tb2 = glyph_bounds(glyph_set, tname)
                if tb2 and tb2[2] > tb2[0]:
                    bc = (t_xmin + t_xmax) / 2.0
                    dx = int(round(bc - (tb2[0] + tb2[2]) / 2.0))
                    rec0 = DecomposingRecordingPen(glyph_set)
                    glyph_set[tname].draw(rec0)
                    pen0 = TTGlyphPen(None)
                    rec0.replay(TransformPen(pen0, (1, 0, 0, 1, dx, 0)))
                    g0 = pen0.glyph()
                    g0.recalcBounds(glyf)
                    lsb0 = int(g0.xMin) if g0.numberOfContours else 0
                    glyf.glyphs[tname] = g0
                    metrics[tname] = (t_adv, lsb0)
                    fixed += 1
                    continue
        else:
            tname = "uni%04X" % cp
            if tname in glyph_order:
                tname = "uni%04X.local" % cp
            is_new = True

        # decompõe o glifo do doador (pode ser composto: base + acento) e aplica a
        # transformação afim que leva o glifo base do doador na caixa do base destino
        rec = DecomposingRecordingPen(dgs)
        dgs[dname].draw(rec)
        pen = TTGlyphPen(None)
        tpen = TransformPen(pen, (sx, 0, 0, sy, tx, ty))
        rec.replay(tpen)
        g = pen.glyph()
        adv = t_adv
        # se o glifo ficou mais largo que o avanço, centraliza dentro do avanço
        if g.numberOfContours:
            g.recalcBounds(glyf)
            if g.xMin < 0 or g.xMax > adv:
                shift = int(round((adv - (g.xMax - g.xMin)) / 2 - g.xMin))
                from fontTools.ttLib.tables._g_l_y_f import GlyphCoordinates
                g.coordinates = GlyphCoordinates([(x + shift, y) for (x, y) in g.coordinates])
                g.recalcBounds(glyf)
        lsb = int(g.xMin) if g.numberOfContours else 0
        glyf.glyphs[tname] = g
        metrics[tname] = (adv, lsb)
        if is_new:
            glyph_order.append(tname)
            new_names.append(tname)
            for table in font["cmap"].tables:
                if table.isUnicode():
                    table.cmap[cp] = tname
            added += 1
        else:
            fixed += 1

    # Símbolos/pontuação sem decomposição: copia o desenho do doador com escala
    # uniforme (upm destino / upm doador) e o avanço proporcional do doador.
    ds = upm / float(donor["head"].unitsPerEm)
    for cp in sorted(SYMBOLS):
        dname = dcmap.get(cp)
        if not dname:
            skipped += 1
            continue
        tname = cmap.get(cp)
        if tname:
            old_adv, _ = hmtx[tname]
            if old_adv and old_adv <= upm * 1.2:
                skipped += 1
                continue
            is_new = False
        else:
            tname = "uni%04X" % cp
            if tname in glyph_order:
                tname = "uni%04X.local" % cp
            is_new = True
        rec = DecomposingRecordingPen(dgs)
        dgs[dname].draw(rec)
        pen = TTGlyphPen(None)
        rec.replay(TransformPen(pen, (ds, 0, 0, ds, 0, 0)))
        g = pen.glyph()
        adv = max(1, int(round(donor["hmtx"][dname][0] * ds)))
        if g.numberOfContours:
            g.recalcBounds(glyf)
            if g.xMin < 0 or g.xMax > adv:
                shift = int(round((adv - (g.xMax - g.xMin)) / 2 - g.xMin))
                from fontTools.ttLib.tables._g_l_y_f import GlyphCoordinates
                g.coordinates = GlyphCoordinates([(x + shift, y) for (x, y) in g.coordinates])
                g.recalcBounds(glyf)
        lsb = int(g.xMin) if g.numberOfContours else 0
        glyf.glyphs[tname] = g
        metrics[tname] = (adv, lsb)
        if is_new:
            glyph_order.append(tname)
            new_names.append(tname)
            for table in font["cmap"].tables:
                if table.isUnicode():
                    table.cmap[cp] = tname
            added += 1
        else:
            fixed += 1

    if new_names:
        font.setGlyphOrder(glyph_order)
        glyf.glyphOrder = glyph_order
        font["maxp"].numGlyphs = len(glyph_order)
    for name, val in metrics.items():
        hmtx.metrics[name] = val
    # carrega tudo em memória e solta o reader: evita o fontTools reler o hmtx
    # antigo do arquivo (2 bytes a menos que o esperado em algumas fontes GBK)
    font.ensureDecompiled()
    font.close()
    font.save(dst)
    stats.append({"file": os.path.basename(src), "added": added, "fixed": fixed, "skipped": skipped})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--orig", required=True, help="res_1.package original")
    ap.add_argument("--out", required=True, help="pasta de saída dos TTF corrigidos")
    ap.add_argument("--work", default="temp/flexi_font_src", help="pasta temporária de extração")
    a = ap.parse_args()

    if os.path.isdir(a.work):
        shutil.rmtree(a.work)
    os.makedirs(a.work, exist_ok=True)
    cmd = ["node", "scripts/flexi-package.mjs", "extract", a.orig, a.work,
           r"res/fonts?/[^/]+\.ttf$"]
    subprocess.run(cmd, check=True)

    donor_path = None
    files = []
    for root, _dirs, names in os.walk(a.work):
        for n in sorted(names):
            p = os.path.join(root, n)
            rel = os.path.relpath(p, a.work)
            if n.lower() == DONOR:
                donor_path = p
            if n.lower() in TARGETS:
                files.append((p, rel))

    if not donor_path:
        sys.exit("doador %s não encontrado na extração" % DONOR)
    donor = TTFont(donor_path)
    stats = []
    failed = []
    for src, rel in files:
        dst = os.path.join(a.out, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        try:
            patch_font(src, dst, donor, stats)
        except Exception as e:  # fonte malformada p/ fontTools: mantém a original
            failed.append({"file": rel.replace(os.sep, "/"), "error": repr(e)})

    print({"patched": len(stats), "failed": failed, "files": stats})


if __name__ == "__main__":
    main()
