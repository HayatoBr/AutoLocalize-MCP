#!/usr/bin/env python3
"""Tabela de UI do jogo (MonoBehaviour key -> [zh, en, ja]).

O menu principal, as opções e os minigames não ficam em `TextAsset` nem nos
rótulos de cena: eles vêm de uma tabela serializada no `resources.assets`, com
uma string por idioma. Esta tool lê (`dump`) e reescreve (`apply`) essa tabela,
para a tradução PT-BR aparecer com o jogo em inglês.

Layout confirmado por hexdump:

    [u32 len][chave][pad4][u32 0][u32 0][u32 count] count x (u32 len + utf8 + pad4)

Uso:
    py -3 scripts/unity-l10n-table.py dump  --assets resources.assets --out rows.json
    py -3 scripts/unity-l10n-table.py apply --assets resources.assets --map pt.json --column 1
"""

import argparse
import json
import os
import struct
import sys

MARKER = b"workshop/workshop"
DEFAULT_COLUMN = 1  # 0 = zh, 1 = en, 2 = ja


def pad4(n):
    return n + ((4 - n % 4) % 4)


def u32(raw, p):
    return int.from_bytes(raw[p:p + 4], "little")


def read_str(raw, p):
    ln = u32(raw, p)
    if ln > 4000 or p + 4 + ln > len(raw):
        return None, p
    try:
        return raw[p + 4:p + 4 + ln].decode("utf-8"), p + 4 + pad4(ln)
    except UnicodeDecodeError:
        return None, p


def parse_rows(raw):
    """Lista de linhas com offsets, ou [] se o layout não casar."""
    key_re = __import__("re").compile(r"^[A-Za-z0-9_/.\-]{2,80}$")
    rows, i, n = [], 0, len(raw)
    while i < n - 24:
        ln = u32(raw, i)
        if not (2 <= ln <= 80) or i + 4 + ln > n:
            i += 1
            continue
        try:
            key = raw[i + 4:i + 4 + ln].decode("ascii")
        except UnicodeDecodeError:
            i += 1
            continue
        if not key_re.match(key):
            i += 1
            continue
        p = i + 4 + pad4(ln)
        if any(raw[i + 4 + ln:p]) or u32(raw, p) != 0 or u32(raw, p + 4) != 0:
            i += 1
            continue
        count = u32(raw, p + 8)
        if not (1 <= count <= 4):
            i += 1
            continue
        q, vals, starts, ok = p + 12, [], [], True
        for _ in range(count):
            txt, nxt = read_str(raw, q)
            if txt is None:
                ok = False
                break
            vals.append(txt)
            starts.append(q)
            q = nxt
        if not ok:
            i += 1
            continue
        rows.append({"key": key, "values": vals, "row_at": i, "starts": starts, "end": q})
        i = q
    return rows


def sf_file(env):
    files = [f for f in env.files.values() if hasattr(f, "objects")]
    if not files:
        raise SystemExit("assets sem objeto serializado")
    return files[0]


def table_object(env):
    for obj in sf_file(env).objects.values():
        try:
            raw = obj.get_raw_data()
        except Exception:
            continue
        if MARKER in raw or (obj.type.name == "MonoBehaviour" and b"/workshop" in raw):
            return obj, raw
    raise SystemExit("nao achei a tabela de UI (marcador workshop/workshop)")


def string_block(text):
    body = text.encode("utf-8")
    return struct.pack("<I", len(body)) + body + b"\x00" * (pad4(len(body)) - len(body))


def rewrite(raw, rows, mapping, column):
    """Troca a coluna de cada chave e devolve (bytes, aplicados, iguais)."""
    applied = same = 0
    out, cursor = bytearray(), 0
    for row in rows:
        if column >= len(row["starts"]):
            continue
        new = mapping.get(row["key"])
        if not new or new == row["values"][column]:
            continue
        start = row["starts"][column]
        old_block_end = start + 4 + pad4(len(row["values"][column].encode("utf-8")))
        out += raw[cursor:start]
        out += string_block(new)
        cursor = old_block_end
        applied += 1 if new != row["values"][column] else 0
    if not applied:
        return raw, 0, len(rows)
    out += raw[cursor:]
    return bytes(out), applied, len(rows) - applied


def cmd_dump(a):
    import UnityPy
    env = UnityPy.load(a.assets)
    obj, raw = table_object(env)
    rows = parse_rows(raw)
    data = [{"key": r["key"], "values": r["values"]} for r in rows]
    report = {"ok": bool(rows), "path_id": obj.path_id, "rows": len(rows),
              "columns": max((len(r["values"]) for r in rows), default=0)}
    if a.out:
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        with open(a.out, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False))
    return 0 if rows else 1


def cmd_apply(a):
    import UnityPy
    mapping = json.load(open(a.map, encoding="utf-8"))
    if isinstance(mapping, list):        # aceita [{key, pt}] também
        mapping = {r["key"]: (r.get("pt") or r.get("translation")) for r in mapping if r.get("key")}
    mapping = {k: v for k, v in mapping.items() if isinstance(v, str) and v}
    env = UnityPy.load(a.assets)
    obj, raw = table_object(env)
    rows = parse_rows(raw)
    new_raw, applied, same = rewrite(raw, rows, mapping, a.column)
    padded = 0
    if len(new_raw) < len(raw):
        # mantém o tamanho do objeto: assim os offsets das outras tabelas do
        # .assets continuam válidos (o patch de offsets depende disso).
        padded = len(raw) - len(new_raw)
        new_raw = new_raw + b"\x00" * padded
    report = {"ok": bool(rows), "path_id": obj.path_id, "rows": len(rows),
              "column": a.column, "applied": applied, "unchanged": same, "padded": padded,
              "dry_run": bool(a.dry_run), "bytes_before": len(raw), "bytes_after": len(new_raw)}
    if not rows:
        print(json.dumps(report, ensure_ascii=False))
        return 2
    if not a.dry_run and applied:
        obj.set_raw_data(new_raw)
        data = sf_file(env).save()
        data = data if isinstance(data, (bytes, bytearray)) else bytes(data)
        out = a.out or a.assets
        os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
        with open(out, "wb") as fh:
            fh.write(data)
    print(json.dumps(report, ensure_ascii=False))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="Tabela de UI (zh/en/ja) do Unity assets.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("dump", help="lista as chaves e valores")
    d.add_argument("--assets", required=True)
    d.add_argument("--out", default="")
    d.set_defaults(func=cmd_dump)
    p = sub.add_parser("apply", help="reescreve uma coluna com o mapa {chave: texto}")
    p.add_argument("--assets", required=True)
    p.add_argument("--map", required=True)
    p.add_argument("--out", default="")
    p.add_argument("--column", type=int, default=DEFAULT_COLUMN)
    p.add_argument("--dry-run", action="store_true")
    p.set_defaults(func=cmd_apply)
    a = ap.parse_args(argv)
    return a.func(a)


if __name__ == "__main__":
    sys.exit(main())
