#!/usr/bin/env python3
"""Listas de opcoes serializadas em MonoBehaviour (Modo Foto: poses, dancas, musicas).

Cada item e ``u32(tamanho) + utf-8 + padding4 + 12 bytes`` (o trailer guarda os
parametros da opcao). A lista e uma sequencia desses itens; o build seguinte so
consegue reaplicar a traducao se cada opcao virar registro canonico.

Aqui cada opcao sai como ``table=<MonoBehaviour> / id=<path_id>:0x<offset> /
field=option / kind=photo-option`` e volta para o objeto **no mesmo tamanho de campo**
(``align4(4+len)-4`` bytes de texto, completando com espacos), entao o parser do
Unity continua lendo a lista no mesmo lugar.

Sem UnityPy: trabalha nos bytes crus do objeto (como monobehaviour_table.py).

Uso:
  python scripts/photo_option_lists.py --src resources.assets --out options.jsonl
  python scripts/photo_option_lists.py --src resources.assets --values v.json \
      --out resources.patched --report report.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import struct
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

MIN_ITEMS = 3
MIN_TEXT = 2
MAX_TEXT = 64

# prefixo u32 LE com 2..64 (bytes de texto) seguido de 3 zeros
_LEN_RE = re.compile(rb"[\x02-\x40]\x00\x00\x00")


def _u32(buf, pos):
    if pos is None or pos < 0 or pos + 4 > len(buf):
        return None
    return struct.unpack_from("<I", buf, pos)[0]


def _capacity(ln: int, unity_string: bool) -> int:
    """Bytes de texto que cabem sem mover o item seguinte.

    String do Unity (``u32 + texto`` alinhado a 4): o campo comporta
    ``align4(4+ln)-4`` bytes e o item seguinte continua no mesmo offset. Slot
    com espacos (linha de tabela, o ``ln`` ja e o buraco): so o proprio ``ln``.
    """
    if not unity_string:
        return ln
    return ((ln + 4 + 3) // 4) * 4 - 4


def read_item(buf, pos):
    """(texto, capacidade, fim_do_campo) de um item da lista, ou None.

    O mesmo formato aparece com dois paddings: espacos (slot de tabela, ja
    reescrito no lugar) e NUL (string serializada do Unity, como as listas de
    opcoes do ``Dropdown``: Modo Foto, poses, dancas e musicas). Sem aceitar o
    NUL o extrator nao via essas listas e elas ficavam em chines no jogo.
    """
    ln = _u32(buf, pos)
    if ln is None or not (MIN_TEXT <= ln <= MAX_TEXT):
        return None
    start = pos + 4
    end = start + ln
    if end > len(buf):
        return None
    try:
        raw = bytes(buf[start:end]).decode("utf-8")
    except UnicodeDecodeError:
        return None
    text = raw.rstrip("\x00 ")
    if not text or any(ord(c) < 32 for c in text) or "\x00" in text:
        return None
    if raw[len(text):].strip("\x00 ") != "":
        return None  # padding so com espacos ou NUL
    if not (MIN_TEXT <= len(text.encode("utf-8")) <= MAX_TEXT):
        return None
    if text != text.strip():
        return None
    # texto == raw: string do Unity (padding NUL fora do campo, so alinhamento)
    return text, _capacity(ln, text == raw), end


def _next_item(field_end):
    """Item seguinte: trailer de 12 bytes depois do campo alinhado a 4."""
    return field_end + ((-field_end) % 4) + 12


def _chain(buf, start, limit=4096):
    """Itens consecutivos a partir de `start` (lista de (pos, texto, cap, fim))."""
    items, pos = [], start
    while len(items) < limit:
        item = read_item(buf, pos)
        if item is None:
            break
        items.append((pos, item[0], item[1], item[2]))
        pos = _next_item(item[2])
    return items


def _has_predecessor(buf, start):
    """Ha um item valido terminando exatamente em `start`? (entao start nao e o inicio)."""
    for q in range(max(0, start - 96), start, 4):
        item = read_item(buf, q)
        if item is not None and _next_item(item[2]) == start:
            return True
    return False


def find_lists(buf):
    """Listas de opcoes do objeto: [(offset_inicial, [(pos, texto, capacidade, fim)])]."""
    out, covered_until = [], -1
    for m in _LEN_RE.finditer(buf):
        start = m.start()
        if start <= covered_until or (start % 4):
            continue
        items = _chain(buf, start)
        if len(items) < MIN_ITEMS:
            continue
        # recua para o primeiro item da lista (a varredura pode cair no meio)
        moved = True
        while moved:
            moved = False
            for q in range(max(0, start - 96), start, 4):
                item = read_item(buf, q)
                if item is not None and _next_item(item[2]) == start:
                    start = q
                    moved = True
                    break
        items = _chain(buf, start)
        if len(items) < MIN_ITEMS:
            continue
        covered_until = items[-1][3] + 12
        out.append((start, items))
    return out


def option_id(pos, path_id=None):
    """Id canonico da opcao: ``<path_id>:0x<offset>`` (offsets colidem entre objetos)."""
    off = f"0x{pos:08x}"
    return f"{path_id}:{off}" if path_id is not None else off


def list_records(buf, table, source_file="", path_id=None, skip_tabular=True):
    """Registros canonicos das opcoes (table/id/field/kind) para o pipeline.

    ``skip_tabular`` ignora objetos que sao tabela chave->idioma: uma linha da
    UITable tem a mesma forma (id + 12 bytes + colunas), mas nao e lista de
    opcoes e ja sai por monobehaviour_table.
    """
    if skip_tabular:
        try:
            from monobehaviour_table import locate_tabular_tables
            if locate_tabular_tables(buf) is not None:
                return []
        except Exception:
            pass
    records = []
    for start, items in find_lists(buf):
        for pos, text, cap, _end in items:
            records.append({
                "file": source_file,
                "path_id": path_id,
                "type": "MonoBehaviour",
                "table": table,
                "node": "option",
                "field": "option",
                "kind": "photo-option",
                "lang": "zh" if re.search(r"[\u3400-\u4dbf\u4e00-\u9fff]", text) else "pt",
                "strlen": len(text.encode("utf-8")),
                "slot": cap,
                "data_off": pos,
                "list": f"0x{start:08x}",
                "translatable": True,
                "text": text,
                "source": text,
                "pivot": "",
                "id": option_id(pos, path_id),
            })
    return records


def patch_lists(buf, replacements, path_id=None):
    """Reescreve opcoes por id (``<path_id>:0x<offset>`` ou ``0x<offset>``)."""
    buf = bytearray(buf)
    applied, overflow, missed = [], [], []
    by_offset = {}
    for start, items in find_lists(buf):
        for pos, text, cap, end in items:
            by_offset[option_id(pos, path_id)] = (pos, text, cap, end)
            by_offset[f"0x{pos:08x}"] = (pos, text, cap, end)
    for ident, translation in replacements.items():
        key = str(ident)
        hit = by_offset.get(key)
        if hit is None:
            missed.append({"id": key})
            continue
        pos, text, cap, end = hit
        payload = str(translation).encode("utf-8")
        if len(payload) > cap:
            overflow.append({"id": key, "precisa": len(payload), "cabe": cap})
            continue
        # String do Unity: o campo e `u32 + texto` alinhado a 4. Grava o novo
        # tamanho e completa com espacos ate a capacidade: o leitor alinha no
        # mesmo ponto de antes, entao a opcao seguinte nao sai do lugar (o
        # objeto continua com o mesmo tamanho).
        ln = end - (pos + 4)
        if cap > ln:
            texto = payload + b" " * (cap - len(payload))
            struct.pack_into("<I", buf, pos, len(texto))
            buf[pos + 4:pos + 4 + len(texto)] = texto
            fim_campo = pos + 4 + ((len(texto) + 3) // 4) * 4
            buf[pos + 4 + len(texto):fim_campo] = b"\x00" * (fim_campo - (pos + 4 + len(texto)))
        else:
            buf[pos + 4:end] = payload + b" " * (cap - len(payload))
        applied.append({"id": option_id(pos, path_id), "from": text, "to": str(translation)})
    return bytes(buf), {"applied": applied, "overflow": overflow, "missed": missed,
                        "size": len(buf), "sizePreserved": len(buf) == len(buf)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Extrai/reinjeta listas de opcoes (u32+utf8+12b).")
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--table", default="")
    ap.add_argument("--path-id", default="")
    ap.add_argument("--values", default="")
    ap.add_argument("--report", default="")
    ap.add_argument("--list-offset", type=int, default=-1,
                    help="offset do objeto dentro do arquivo (quando --src e um .assets)")
    ap.add_argument("--length", type=int, default=-1, help="tamanho do objeto em --src")
    a = ap.parse_args(argv)

    data = open(a.src, "rb").read()
    if a.list_offset >= 0 and a.length > 0:
        data = data[a.list_offset:a.list_offset + a.length]
    table = a.table or os.path.splitext(os.path.basename(a.src))[0]

    if a.values:
        values = json.load(open(a.values, encoding="utf-8"))
        if isinstance(values, dict):
            values = values.get("values") or []
        repl = {str(v.get("id")): v.get("translation") for v in values
                if v.get("id") and v.get("translation") is not None}
        out, info = patch_lists(data, repl, path_id=a.path_id or None)
        info.update({"ok": not info["overflow"], "table": table,
                     "md5": hashlib.md5(out).hexdigest()})
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        with open(a.out, "wb") as fh:
            fh.write(out)
        if a.report:
            os.makedirs(os.path.dirname(os.path.abspath(a.report)), exist_ok=True)
            json.dump(info, open(a.report, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(json.dumps({k: info[k] for k in ("ok", "table", "md5")} |
                         {"applied": len(info["applied"]), "overflow": len(info["overflow"]),
                          "missed": len(info["missed"])}, ensure_ascii=False))
        return 0 if info["ok"] else 1

    records = list_records(data, table, a.src, path_id=a.path_id or None)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as fh:
        for rec in records:
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    lists = len({r["list"] for r in records})
    print(json.dumps({"ok": True, "table": table, "lists": lists,
                      "options": len(records)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
