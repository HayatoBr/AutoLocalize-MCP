#!/usr/bin/env python3
"""Aplica mapa EN->PT em .assets Unity via roundtrip UnityPy (get_raw_data/set_raw_data/save).

Uso: tools/env/Scripts/python.exe scripts/unity-patch.py <orig.assets> <map.json> <saida.assets> [--types MonoBehaviour] [--lang en]
So substitui strings com prefixo-de-tamanho valido (evita falsos positivos).
Gera relatorio em <saida.assets>.report.json
"""
import argparse
import json
import struct
import sys

import UnityPy


def find_string_slots(raw: bytes, text: bytes):
    """Retorna offsets (pos do len) onde `text` aparece como string Unity valida."""
    slots = []
    start = 0
    want = len(text)
    while True:
        i = raw.find(text, start)
        if i < 0:
            break
        if i >= 4:
            (ln,) = struct.unpack_from("<I", raw, i - 4)
            if ln == want:
                slots.append(i - 4)
        start = i + 1
    return slots


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("assets")
    ap.add_argument("map")
    ap.add_argument("out")
    ap.add_argument("--types", default="MonoBehaviour")
    ap.add_argument("--lang", default="en")
    a = ap.parse_args()

    themap = json.load(open(a.map, encoding="utf-8"))
    types = set(t.strip() for t in a.types.split(",") if t.strip())
    # ordena por tamanho desc (evita que texto curto case dentro de texto longo ja substituido)
    items = sorted(themap.items(), key=lambda kv: -len(kv[0].encode("utf-8")))

    env = UnityPy.load(a.assets)
    sf = env.file
    patched_objects = 0
    patched_strings = 0
    skipped = 0
    for obj in sf.objects.values():
        if types and obj.type.name not in types:
            continue
        try:
            raw = bytearray(obj.get_raw_data())
        except Exception:
            continue
        changed = False
        for en, pt in items:
            enb = en.encode("utf-8")
            ptb = pt.encode("utf-8")
            if enb == ptb:
                continue
            # ORDEM DECRESCENTE: cada splice desloca bytes a direita;
            # editando da direita p/ esquerda as posicoes anteriores seguem validas.
            for pos in sorted(find_string_slots(bytes(raw), enb), reverse=True):
                # monta: [novo len][novo texto][pad 4]
                new_field = struct.pack("<I", len(ptb)) + ptb
                pad = (4 - len(new_field) % 4) % 4
                new_field += b"\x00" * pad
                old_end = pos + 4 + len(enb)
                old_end += (4 - old_end % 4) % 4
                raw[pos:old_end] = new_field
                changed = True
                patched_strings += 1
        if changed:
            try:
                obj.set_raw_data(bytes(raw))
                patched_objects += 1
            except Exception as e:
                print(f"AVISO path {obj.path_id}: {e}", flush=True)
                skipped += 1

    data = sf.save()
    with open(a.out, "wb") as f:
        f.write(data if isinstance(data, (bytes, bytearray)) else bytes(data))

    # verificacao: recarrega e conta objetos
    env2 = UnityPy.load(a.out)
    rep = {
        "in": a.assets,
        "out": a.out,
        "objects_in": len(list(sf.objects.values())),
        "objects_out": len(list(env2.file.objects.values())),
        "patched_objects": patched_objects,
        "patched_strings": patched_strings,
        "skipped": skipped,
    }
    json.dump(rep, open(a.out + ".report.json", "w", encoding="utf-8"), indent=2)
    print(f"OK objetos={rep['objects_out']} patch_objs={patched_objects} strings={patched_strings}", flush=True)
    assert rep["objects_in"] == rep["objects_out"], "contagem de objetos mudou!"


if __name__ == "__main__":
    main()
