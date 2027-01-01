#!/usr/bin/env python3
"""Gera a tabela de avanços (em/1000) das fontes de UI do Flexi.

O `flexi-build.mjs` usa essa tabela para estimar a largura do texto PT-BR e
decidir alargamento de caixa / redução de corpo da fonte (estouro de texto).

Uso:
  python scripts/flexi-font-metrics.py --ttf sgktjw=<sgktjw.ttf> --ttf fzcy=<fzcy.ttf> --out engines/flexi/ui_font_metrics.json

Acentos e cedilha usam o avanço da letra base (o patch de fontes do projeto
injetou os acentos com o avanço do glifo base).
"""
import argparse, json, unicodedata
from fontTools.ttLib import TTFont

MAX_CP = 0x250


def base_advance(cp, cmap, hmtx, upem):
    ch = chr(cp)
    decomp = unicodedata.normalize("NFD", ch)
    for cand in [ch] + list(decomp):
        name = cmap.get(ord(cand))
        if name and name in hmtx:
            return int(round(hmtx[name][0] * 1000 / upem))
    return None


def build(ttf_path):
    font = TTFont(ttf_path, lazy=True)
    upem = font["head"].unitsPerEm
    cmap = font.getBestCmap()
    hmtx = font["hmtx"].metrics
    adv = {}
    for cp in range(32, MAX_CP):
        a = base_advance(cp, cmap, hmtx, upem)
        if a is not None:
            adv[str(cp)] = a
    font.close()
    return {"upem": upem, "adv": adv}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ttf", action="append", default=[], help="nome=caminho do TTF")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = {}
    for item in args.ttf:
        name, _, path = item.partition("=")
        out[name.lower()] = build(path)
        print(f"{name}: {len(out[name.lower()]['adv'])} glifos")
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(out, fh, separators=(",", ":"), sort_keys=True)


if __name__ == "__main__":
    main()
