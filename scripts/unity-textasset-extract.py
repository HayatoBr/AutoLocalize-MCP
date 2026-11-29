#!/usr/bin/env python3
"""Reextrai somente TextAssets de um .assets, de forma estruturada (XML/CSV/JSON).

Uso:
  tools/env/Scripts/python.exe scripts/unity-textasset-extract.py <arquivo.assets> <saida.jsonl>
  ... --names equipment_en,Dialog_en    (so essas tabelas)
  ... --list                            (lista tabelas sem extrair)
  ... --no-empty                        (nao emite atributo vazio)

Saida: um registro por campo (table, id, node, field, kind, text), pronto para
traducao por campo e conferencia contra uma auditoria.
"""
import argparse
import json
import os
import sys

import UnityPy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from textasset_structured import build_records  # noqa: E402


def textasset_text(obj):
    data = obj.read()
    name = str(getattr(data, "m_Name", "") or "")
    script = getattr(data, "m_Script", None)
    if isinstance(script, (bytes, bytearray)):
        from textasset_structured import decode_bytes
        script = decode_bytes(bytes(script))
    if script is None:
        return name, None
    return name, str(script).rstrip("\x00")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("assets")
    ap.add_argument("out", nargs="?")
    ap.add_argument("--names", default="", help="lista separada por virgula (m_Name)")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--no-empty", action="store_true")
    a = ap.parse_args()
    wanted = {n.strip() for n in a.names.split(",") if n.strip()}

    env = UnityPy.load(a.assets)
    rows, tables, listed = [], {}, []
    for obj in env.file.objects.values():
        if obj.type.name != "TextAsset":
            continue
        try:
            name, text = textasset_text(obj)
        except Exception as e:
            print(f"ERRO TextAsset path_id={obj.path_id}: {str(e)[:120]}", file=sys.stderr)
            continue
        if wanted and name not in wanted:
            continue
        if a.list:
            listed.append(name)
            print(f"{name}\t{obj.path_id}\t{len(text or '')} chars")
            continue
        recs = build_records(text or "", table=name, asset_file=a.assets,
                             path_id=obj.path_id, include_empty=not a.no_empty)
        tables[name] = len(recs)
        rows.extend(recs)

    if a.list:
        print(f"total={len(listed)} (--list nao grava)", file=sys.stderr)
        return
    if not a.out:
        ap.error("informe <saida.jsonl> (ou use --list)")
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    formats = {}
    for r in rows:
        formats[r["format"]] = formats.get(r["format"], 0) + 1
    print(f"OK tabelas={len(tables)} registros={len(rows)} formatos={formats} saida={a.out}")
    print("tabelas: " + ", ".join(f"{k}={v}" for k, v in sorted(tables.items())))


if __name__ == "__main__":
    main()
