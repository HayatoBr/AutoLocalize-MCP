#!/usr/bin/env python3
"""Literais de texto do Assembly-CSharp.dll (heap `#US` do .NET).

Uma parte da UI do Bloody Spell **não** vem de `TextAsset`, tabela
`MonoBehaviour` nem rótulo de cena: as dicas da tela de carregamento, o popup
de sincronização e os atalhos do tutorial (``' Next``/``' End``) são literais
C# embutidos no assembly, guardados em UTF-16 no heap ``#US`` da metadata.

Este script lê (`list`) e reescreve (`apply`) esses literais **no mesmo
tamanho**, sem tocar em offsets: o token `ldstr` aponta para o offset absoluto
da string dentro do `#US`, então qualquer mudança de tamanho deslocaria todos
os literais seguintes. Tradução menor que o original é completada com espaços
(invisíveis na UI), como já é feito nos slots de rótulo de cena.

Uso:
    py -3 scripts/unity-dll-strings.py list  --dll Managed/Assembly-CSharp.dll --json out.json
    py -3 scripts/unity-dll-strings.py apply --dll Assembly-CSharp.dll --out patch.dll \
        --map 05_review/dll_strings_pt.json
"""

import argparse
import json
import os
import struct
import sys


def _rva_to_off(sections, rva):
    for va, vspan, rawptr in sections:
        if va <= rva < va + vspan:
            return rawptr + (rva - va)
    raise ValueError(f"RVA {rva:#x} fora das seções")


def parse_pe(data):
    """(sections, metadata_file_offset) de um PE/CLI."""
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe:pe + 4] != b"PE\0\0":
        raise ValueError("não é um PE válido")
    nsec = struct.unpack_from("<H", data, pe + 6)[0]
    opt_size = struct.unpack_from("<H", data, pe + 20)[0]
    opt = pe + 24
    magic = struct.unpack_from("<H", data, opt)[0]
    sections = []
    secoff = opt + opt_size
    for i in range(nsec):
        o = secoff + i * 40
        vsize, va, rawsize, rawptr = struct.unpack_from("<IIII", data, o + 8)
        sections.append((va, max(vsize, rawsize), rawptr))
    dd = opt + (96 if magic == 0x10B else 112)
    cli_rva = struct.unpack_from("<I", data, dd + 14 * 8)[0]
    cli = _rva_to_off(sections, cli_rva)
    md_rva = struct.unpack_from("<I", data, cli + 8)[0]
    return sections, _rva_to_off(sections, md_rva)


def parse_streams(data, md):
    """{nome: (offset_no_arquivo, tamanho)} dos streams de metadata."""
    version_len = struct.unpack_from("<I", data, md + 12)[0]
    p = md + 16 + version_len
    nstreams = struct.unpack_from("<H", data, p + 2)[0]
    p += 4
    streams = {}
    for _ in range(nstreams):
        off, size = struct.unpack_from("<II", data, p)
        p += 8
        end = data.index(b"\0", p)
        name = data[p:end].decode("ascii", "replace")
        p = end + 1
        p += (4 - (p - md) % 4) % 4
        streams[name] = (md + off, size)
    return streams


def _cint(data, q):
    b = data[q]
    if b & 0x80 == 0:
        return b, q + 1
    if b & 0xC0 == 0x80:
        return ((b & 0x3F) << 8) | data[q + 1], q + 2
    return ((b & 0x1F) << 24) | (data[q + 1] << 16) | (data[q + 2] << 8) | data[q + 3], q + 4


def scan_heap(data, base, size):
    """Literais [{offset, bytes, text}] de um heap `#US` em (base, size)."""
    out, q = [], base + 1  # o heap começa com um byte 0 (string vazia)
    while q < base + size:
        ln, body = _cint(data, q)
        if ln == 0:
            q = body
            continue
        if body + ln > base + size:
            break
        raw = data[body:body + ln]
        text = raw[:-1].decode("utf-16-le", "replace")
        # offset = prefixo de tamanho (alvo do token ldstr); data_off = texto
        out.append({"offset": q - base, "data_off": body - base, "bytes": ln, "text": text})
        q = body + ln
    return out


def us_strings(data):
    """Lista [{offset, bytes, text, refs}] do heap `#US`."""
    _sections, md = parse_pe(data)
    base, size = parse_streams(data, md)["#US"]
    out = scan_heap(data, base, size)
    for e in out:
        e["refs"] = data.count(struct.pack("<I", 0x70000000 | e["offset"]))
    return out


def replace(data, entries, mapping, base=0):
    """Reescreve os literais mapeados no mesmo tamanho; devolve relatório."""
    applied, missing, too_long, ambiguous = 0, [], [], []
    buf = bytearray(data)
    for original, translation in mapping.items():
        hits = [e for e in entries if e["text"] == original]
        if not hits:
            missing.append(original)
            continue
        if len(hits) > 1:
            ambiguous.append({"text": original, "count": len(hits)})
        if len(translation) > len(original):
            too_long.append({"text": original, "translation": translation,
                             "max": len(original), "got": len(translation)})
            continue
        padded = translation + " " * (len(original) - len(translation))
        payload = padded.encode("utf-16-le")
        for e in hits:
            start = base + e["data_off"]
            buf[start:start + len(payload)] = payload
            applied += 1
    return bytes(buf), {"applied": applied, "missing": missing,
                        "tooLong": too_long, "ambiguous": ambiguous}


def cmd_selftest(a):
    """Heap sintético: cobre padding no mesmo tamanho, tradução longa e ausente."""
    heap = bytearray(b"\x00")
    for text in ("Hello", "Tip: ok", "NotUsed"):
        body = text.encode("utf-16-le") + b"\x00"
        heap += bytes([len(body)]) + body
    data = bytearray(b"\x00" * 32) + bytearray(heap)
    base = 32
    entries = scan_heap(data, base, len(heap))
    assert [e["text"] for e in entries] == ["Hello", "Tip: ok", "NotUsed"], entries
    new, rep = replace(data, entries, {"Hello": "Ola!", "Tip: ok": "Dica: um texto bem maior"}, base=base)
    assert rep["applied"] == 1 and len(rep["tooLong"]) == 1, rep
    again = scan_heap(new, base, len(heap))
    assert again[0]["text"] == "Ola! ", again[0]
    assert again[1]["text"] == "Tip: ok", again[1]
    _n, rep2 = replace(data, entries, {"Nada": "x"}, base=base)
    assert rep2["missing"] == ["Nada"], rep2
    print(json.dumps({"ok": True, "entries": len(entries), "padded": again[0]["text"]}, ensure_ascii=False))
    return 0


def cmd_list(a):
    data = open(a.dll, "rb").read()
    strings = us_strings(data)
    rows = strings
    if a.match:
        needle = a.match.lower()
        rows = [s for s in strings if needle in s["text"].lower()]
    if a.min_bytes:
        rows = [s for s in rows if s["bytes"] >= a.min_bytes]
    if a.json:
        os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump(rows, fh, ensure_ascii=False, indent=1)
    print(json.dumps({"ok": True, "strings": len(strings), "listed": len(rows)},
                     ensure_ascii=False))
    for s in rows[:a.limit or 20]:
        print(f'{s["offset"]}\t{s["bytes"]}\trefs={s["refs"]}\t{s["text"]!r}')
    return 0


def cmd_apply(a):
    mapping = json.load(open(a.map, encoding="utf-8"))
    if isinstance(mapping, list):
        mapping = {r["original"]: r["translation"] for r in mapping if r.get("original")}
    data = open(a.dll, "rb").read()
    entries = us_strings(data)
    new, report = replace(data, entries, mapping, base=parse_streams(data, parse_pe(data)[1])["#US"][0])
    report.update({"ok": not report["missing"] and not report["tooLong"],
                   "dll": a.dll, "entries": len(mapping), "dryRun": bool(a.dry_run),
                   "bytesBefore": len(data), "bytesAfter": len(new)})
    if not a.dry_run and report["ok"]:
        out = a.out or a.dll
        os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
        with open(out, "wb") as fh:
            fh.write(new)
        # relê e confere que cada tradução está no offset original
        check = us_strings(open(out, "rb").read())
        by_off = {e["offset"]: e for e in check}
        wrong = []
        for original, translation in mapping.items():
            if len(translation) > len(original):
                continue
            want = (translation + " " * (len(original) - len(translation)))
            for e in entries:
                if e["text"] == original and by_off.get(e["offset"], {}).get("text") != want:
                    wrong.append({"offset": e["offset"], "expected": want})
        report["verify"] = "ok" if not wrong else "falhou"
        report["wrong"] = wrong
        if wrong:
            report["ok"] = False
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report["ok"] else 2


def main(argv=None):
    ap = argparse.ArgumentParser(description="Literais UTF-16 do Assembly-CSharp.dll (heap #US).")
    sub = ap.add_subparsers(dest="cmd", required=True)
    ls = sub.add_parser("list", help="lista literais com offset/tamanho/refs")
    ls.add_argument("--dll", required=True)
    ls.add_argument("--match", default="")
    ls.add_argument("--min-bytes", type=int, default=0)
    ls.add_argument("--limit", type=int, default=20)
    ls.add_argument("--json", default="")
    ls.set_defaults(func=cmd_list)
    st = sub.add_parser("selftest", help="testa o parse/reescrita com um heap sintético")
    st.set_defaults(func=cmd_selftest)
    ap_ = sub.add_parser("apply", help="traduz literais no mesmo tamanho")
    ap_.add_argument("--dll", required=True)
    ap_.add_argument("--out", default="")
    ap_.add_argument("--map", required=True)
    ap_.add_argument("--dry-run", action="store_true")
    ap_.set_defaults(func=cmd_apply)
    a = ap.parse_args(argv)
    return a.func(a)


if __name__ == "__main__":
    sys.exit(main())
