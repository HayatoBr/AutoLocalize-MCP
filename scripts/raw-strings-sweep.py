#!/usr/bin/env python3
"""Varredura bruta de strings (fallback/reconciliacao): QUALQUER arquivo -> JSONL.

Uso: <python> scripts/raw-strings-sweep.py <arquivo...> --out sweep.jsonl [--min 4]
Saida JSONL por linha: {file, offset_hex, encoding, lang, text}

Serve para o que o extrator estruturado NAO cobre: level* que o UnityPy nao
abre, .bundle/.resource, .dll de Assembly-CSharp, .exe, .csv cru, .json, etc.
Sem dependencias (stdlib) — roda com qualquer Python 3.
Heuristicas de lang iguais as de unity-extract.py (en/ru/zh/ja/es).
"""
import argparse
import json
import os
import re
import sys


def lang_of(t: str) -> str:
    if re.search(r"[\u0400-\u04FF]", t):
        return "ru"
    if re.search(r"[\u3040-\u30FF]", t):
        return "ja"
    if re.search(r"[\u4E00-\u9FFF]", t):
        return "zh"
    if re.search(r"[¡¿ñÑ]", t):
        return "es"
    return "en"


def looks(t: str, min_len: int) -> bool:
    if len(t) < min_len:
        return False
    s = t.strip()
    if len(s) < min_len:
        return False
    alpha = sum(1 for c in s if c.isalpha())
    if alpha < 3:
        return False
    ok = sum(1 for c in s if c.isalpha() or c in " '\"-.,!?():;%")
    if ok < len(s) * 0.7:
        return False
    # rejeita identificadores colados (o extrator estruturado ja os filtra)
    if re.fullmatch(r"[A-Za-z0-9_./\\:$@-]{4,128}", s) and " " not in s and len(s) <= 40:
        if "_" in s or re.search(r"[a-z][A-Z]", s) or s == s.upper():
            return False
    return True


def sweep(path: str, min_len: int):
    data = open(path, "rb").read()
    seen = set()
    # UTF-8: runs de bytes imprimiveis (inclui CJK 3-byte) terminados em controle/nul
    for m in re.finditer(rb"[\x20-\x7e\xc0-\xff][\x20-\x7e\x80-\xff]{%d,2000}" % (min_len - 1), data):
        try:
            t = m.group(0).decode("utf-8")
        except UnicodeDecodeError:
            continue
        t = t.strip()
        if looks(t, min_len) and t not in seen:
            seen.add(t)
            yield {"file": path, "offset_hex": hex(m.start()), "encoding": "utf-8", "lang": lang_of(t), "text": t}
    # UTF-16LE: runs [char][0x00]
    for m in re.finditer(rb"(?:[\x20-\x7e\xc0-\xff]\x00){%d,500}" % min_len, data):
        try:
            t = m.group(0).decode("utf-16-le").strip()
        except UnicodeDecodeError:
            continue
        if looks(t, min_len) and t not in seen:
            seen.add(t)
            yield {"file": path, "offset_hex": hex(m.start()), "encoding": "utf-16le", "lang": lang_of(t), "text": t}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+")
    ap.add_argument("--out", default="")
    ap.add_argument("--project-slug", default="")
    ap.add_argument("--min", type=int, default=4)
    a = ap.parse_args()
    if not a.out:
        if not a.project_slug:
            ap.error("informe --out ou --project-slug")
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import project_paths as pp  # noqa: E402
        a.out = os.path.join(pp.project_paths(a.project_slug)["extracted"], "raw_strings.jsonl")
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    n = 0
    with open(a.out, "w", encoding="utf-8") as f:
        for fp in a.files:
            try:
                for rec in sweep(fp, a.min):
                    f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                    n += 1
            except Exception as e:
                print(f"ERRO {fp}: {str(e)[:120]}", file=sys.stderr)
    print(f"OK arquivos={len(a.files)} strings={n} -> {a.out}")


if __name__ == "__main__":
    main()
