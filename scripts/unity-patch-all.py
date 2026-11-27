#!/usr/bin/env python3
"""Aplica mapa EN->PT em TODOS os .assets listados, salvando em pasta de saida.

Uso: tools/env/Scripts/python.exe scripts/unity-patch-all.py <lista.txt> <map.json> <outdir>
So reescreve arquivos que tiveram ao menos 1 substituicao. Gera patch-report.json.
Suporta resume via <outdir>/patch-report.json (arquivos ok sao pulados).
"""
import argparse
import importlib.util
import json
import os
import struct
import sys
import time

import UnityPy


def find_slots(raw: bytes, text: bytes):
    slots = []
    start, want = 0, len(text)
    while True:
        i = raw.find(text, start)
        if i < 0:
            break
        if i >= 4 and struct.unpack_from("<I", raw, i - 4)[0] == want:
            slots.append(i - 4)
        start = i + 1
    return slots


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("list")
    ap.add_argument("map")
    ap.add_argument("outdir")
    ap.add_argument("--types", default="MonoBehaviour")
    a = ap.parse_args()
    os.makedirs(a.outdir, exist_ok=True)

    rep_path = os.path.join(a.outdir, "patch-report.json")
    try:
        report = json.load(open(rep_path, encoding="utf-8"))
    except Exception:
        report = {"files": {}}
    done = set(report["files"])

    themap = json.load(open(a.map, encoding="utf-8"))
    items = sorted(themap.items(), key=lambda kv: -len(kv[0].encode("utf-8")))
    types = set(t.strip() for t in a.types.split(",") if t.strip())
    files = [l.strip() for l in open(a.list, encoding="utf-8") if l.strip()]
    todo = [f for f in files if f not in done]
    print(f"arquivos: {len(files)} prontos: {len(done)} faltam: {len(todo)}", flush=True)

    t0 = time.time()
    for i, fp in enumerate(todo):
        name = fp.replace("\\", "/").split("/")[-1]
        try:
            env = UnityPy.load(fp)
            sf = env.file
            n_obj = n_str = 0
            for obj in sf.objects.values():
                if types and obj.type.name not in types:
                    continue
                try:
                    raw = bytearray(obj.get_raw_data())
                except Exception:
                    continue
                changed = False
                for en, pt in items:
                    enb, ptb = en.encode("utf-8"), pt.encode("utf-8")
                    if enb == ptb:
                        continue
                    # ORDEM DECRESCENTE: cada splice desloca bytes a direita;
                    # editando da direita p/ esquerda as posicoes anteriores seguem validas.
                    for pos in sorted(find_slots(bytes(raw), enb), reverse=True):
                        newf = struct.pack("<I", len(ptb)) + ptb
                        newf += b"\x00" * ((4 - len(newf) % 4) % 4)
                        old_end = pos + 4 + len(enb)
                        old_end += (4 - old_end % 4) % 4
                        raw[pos:old_end] = newf
                        changed = True
                        n_str += 1
                if changed:
                    obj.set_raw_data(bytes(raw))
                    n_obj += 1
            if n_obj:
                data = sf.save()
                with open(os.path.join(a.outdir, name), "wb") as f:
                    f.write(data if isinstance(data, (bytes, bytearray)) else bytes(data))
                # verifica recarregando
                env2 = UnityPy.load(os.path.join(a.outdir, name))
                assert len(list(env2.file.objects.values())) == len(list(sf.objects.values()))
                report["files"][fp] = {"out": name, "objects": n_obj, "strings": n_str}
                print(f"[{i+1}/{len(todo)}] {name} objs={n_obj} strs={n_str}", flush=True)
            else:
                report["files"][fp] = {"out": None, "objects": 0, "strings": 0}
        except Exception as e:
            report["files"][fp] = {"error": str(e)[:200]}
            print(f"[{i+1}/{len(todo)}] ERRO {name}: {str(e)[:100]}", flush=True)
        if (i + 1) % 5 == 0:
            json.dump(report, open(rep_path, "w", encoding="utf-8"))
    json.dump(report, open(rep_path, "w", encoding="utf-8"), indent=2)
    patched = sum(1 for v in report["files"].values() if v.get("out"))
    strs = sum(v.get("strings", 0) for v in report["files"].values())
    print(f"FIM arquivos_patch={patched} strings={strs} tempo={time.time()-t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
