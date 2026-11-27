#!/usr/bin/env python3
"""Troca a coluna English por PT-BR no TextAsset 'Localization' (KEY,English,Russian).

Uso: tools/env/Scripts/python.exe scripts/unity-csv-patch.py <resources.assets> <csv-map.json> <saida.assets>
- Preserva KEY e Russian, troca só a coluna do meio.
- Substitui o script INTEIRO do TextAsset (sem re-search; a prova de corrupcao).
- Rode sobre o resources.assets JA patchado (soma com o patch MonoBehaviour).
"""
import json
import struct
import sys

import UnityPy


def rebuild_csv(orig_text: str, pt_map: dict) -> str:
    norm = orig_text.replace("\r\n", "\n").replace("\r", "\n")
    ends_crlf = "\r\n" in orig_text
    out_lines = []
    for line in norm.split("\n"):
        if not line.strip():
            out_lines.append(line)
            continue
        if line.startswith("KEY,"):
            out_lines.append(line)
            continue
        f = line.find(",")
        r = line.rfind(",")
        if f < 0 or r <= f:
            out_lines.append(line)
            continue
        key, en, ru = line[:f], line[f + 1 : r], line[r + 1 :]
        pt = pt_map.get(en, en)
        # nunca quebrar colunas: sem \n nem virgula solta? virgula e permitida (parse por 1a/ultima)
        pt = pt.replace("\n", " ").replace("\r", " ")
        out_lines.append(f"{key},{pt},{ru}")
    text = "\n".join(out_lines)
    return text.replace("\n", "\r\n") if ends_crlf else text


def main():
    src, map_path, dst = sys.argv[1], sys.argv[2], sys.argv[3]
    pt_map = json.load(open(map_path, encoding="utf-8"))
    env = UnityPy.load(src)
    sf = env.file
    done = 0
    for obj in sf.objects.values():
        if obj.type.name != "TextAsset":
            continue
        raw = bytearray(obj.get_raw_data())
        i = bytes(raw).find(b"KEY,English,Russian")
        if i < 0:
            continue
        (script_len,) = struct.unpack_from("<I", raw, i - 4)
        script = raw[i : i + script_len].decode("utf-8")
        assert script.startswith("KEY,English"), "cabecalho inesperado"
        new_text = rebuild_csv(script, pt_map)
        new_b = new_text.encode("utf-8")
        new_field = struct.pack("<I", len(new_b)) + new_b
        new_field += b"\x00" * ((4 - len(new_field) % 4) % 4)
        old_end = i - 4 + 4 + script_len
        old_end += (4 - old_end % 4) % 4
        raw[i - 4 : old_end] = new_field
        obj.set_raw_data(bytes(raw))
        done += 1
        print(f"CSV trocado: {script_len} -> {len(new_b)} bytes", flush=True)
    assert done == 1, f"esperava 1 CSV, achei {done}"
    data = sf.save()
    with open(dst, "wb") as f:
        f.write(data if isinstance(data, (bytes, bytearray)) else bytes(data))
    env2 = UnityPy.load(dst)
    assert len(list(env2.file.objects.values())) == len(list(sf.objects.values()))
    print(f"OK {dst}", flush=True)


if __name__ == "__main__":
    main()
