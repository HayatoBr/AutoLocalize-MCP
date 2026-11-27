#!/usr/bin/env python3
"""Extracao em lote: varios .assets/level -> um JSONL (append, com resume por arquivo).

Uso: tools/env/Scripts/python.exe scripts/unity-extract-all.py <lista.txt> [saida.jsonl] [--project-slug S] [--types MonoBehaviour,TextAsset]
lista.txt: um caminho de arquivo por linha. Arquivos ja registrados em <saida>.done sao pulados.
Usa os mesmos filtros de scripts/unity-extract.py (import relativo, sem path absoluto).
"""
import argparse
import importlib.util
import json
import os
import sys
import time

_HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location(
    "ux", os.path.join(_HERE, "unity-extract.py")
)
ux = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ux)
import UnityPy


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("list")
    ap.add_argument("out", nargs="?", default="")
    ap.add_argument("--project-slug", default="")
    ap.add_argument("--types", default="MonoBehaviour,TextAsset")
    a = ap.parse_args()
    if not a.out:
        if not a.project_slug:
            ap.error("informe <saida.jsonl> ou --project-slug")
        sys.path.insert(0, _HERE)
        import project_paths as pp  # noqa: E402
        a.out = os.path.join(pp.project_paths(a.project_slug)["extracted"], "extracted.jsonl")
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    types = set(t.strip() for t in a.types.split(",") if t.strip())

    done_path = a.out + ".done"
    try:
        done = set(l.strip() for l in open(done_path, encoding="utf-8"))
    except Exception:
        done = set()
    files = [l.strip() for l in open(a.list, encoding="utf-8") if l.strip()]
    todo = [f for f in files if f not in done]
    print(f"arquivos: {len(files)} feitos: {len(done)} faltam: {len(todo)}", flush=True)

    outf = open(a.out, "a", encoding="utf-8")
    seen = set()
    total = 0
    t0 = time.time()
    for i, fp in enumerate(todo):
        try:
            env = UnityPy.load(fp)
            n = 0
            for obj in env.file.objects.values():
                if types and obj.type.name not in types:
                    continue
                try:
                    raw = obj.get_raw_data()
                except Exception:
                    continue
                for pos, t in ux.sweep_utf8(raw):
                    key = (t, obj.type.name)
                    if ux.keep(t) and key not in seen:
                        seen.add(key)
                        outf.write(json.dumps({
                            "file": fp,
                            "path_id": obj.path_id,
                            "type": obj.type.name,
                            "data_off": pos,
                            "strlen": len(t.encode("utf-8")),
                            "lang": ux.lang_of(t),
                            "text": t,
                        }, ensure_ascii=False) + "\n")
                        n += 1
                for pos, t in ux.sweep_utf16le(raw):
                    key = (t, obj.type.name)
                    if ux.keep(t) and key not in seen:
                        seen.add(key)
                        outf.write(json.dumps({
                            "file": fp,
                            "path_id": obj.path_id,
                            "type": obj.type.name,
                            "data_off": pos,
                            "strlen": len(t),
                            "encoding": "utf-16le",
                            "lang": ux.lang_of(t),
                            "text": t,
                        }, ensure_ascii=False) + "\n")
                        n += 1
            total += n
            rate = (i + 1) / max(time.time() - t0, 1)
            print(f"[{i+1}/{len(todo)}] {fp.split('/')[-1]} +{n} ({rate:.2f} arq/s)", flush=True)
        except Exception as e:
            print(f"[{i+1}/{len(todo)}] ERRO {fp.split('/')[-1]}: {str(e)[:100]}", flush=True)
        with open(done_path, "a", encoding="utf-8") as df:
            df.write(fp + "\n")
    print(f"FIM total_strings={total} tempo={time.time()-t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
