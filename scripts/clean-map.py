#!/usr/bin/env python3
"""Remove do mapa entradas que sao IDENTIFICADORES tecnicos e nunca devem ser traduzidas.

Uso: python clean-map.py <map-in.json> <map-out.json>
Regras (conservadoras — na duvida, MANTEM para traducao):
- nomes de cena com coordenadas: __x<num>_z<num>  (quebram Streamer.SceneNameToPos!)
- arquivos: termina com .unity/.prefab/.asset/.controller/.anim/.mat/.shader
- paths: contem / ou backslash  (bone paths, shader paths, asset paths)
- nomes gerados: contem __ (duplo underscore)
- estados de animacao: comeca com "AnimationPlayableAsset of "
- dados de editor: contem "StyledMessage(" ou "StyledRemapSlider(" (nunca exibidos)
"""
import json
import re
import sys

SCENE_RE = re.compile(r"__x-?\d+_z-?\d+")
EXT_RE = re.compile(r"\.(unity|prefab|asset|controller|anim|mat|shader|png|wav|mp3|fbx|ttf)$", re.IGNORECASE)


def is_technical(k: str) -> str:
    if SCENE_RE.search(k):
        return "scene-coords"
    if EXT_RE.search(k):
        return "file-ext"
    if "/" in k or "\\" in k:
        return "path"
    if "__" in k:
        return "generated-name"
    if k.startswith("AnimationPlayableAsset of "):
        return "anim-state"
    if "StyledMessage(" in k or "StyledRemapSlider(" in k:
        return "editor-only"
    return ""


def main():
    src, dst = sys.argv[1], sys.argv[2]
    m = json.load(open(src, encoding="utf-8"))
    clean, dropped = {}, {}
    for k, v in m.items():
        why = is_technical(k)
        if why:
            dropped[k] = why
        else:
            clean[k] = v
    json.dump(clean, open(dst, "w", encoding="utf-8"), ensure_ascii=False)
    json.dump(dropped, open(dst + ".dropped.json", "w", encoding="utf-8"), indent=2, ensure_ascii=False)
    from collections import Counter
    print(f"in={len(m)} clean={len(clean)} dropped={len(dropped)}", flush=True)
    print(Counter(dropped.values()), flush=True)


if __name__ == "__main__":
    main()
