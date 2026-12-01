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

# O relatório carrega o literal original (chinês): stdout em cp1252 estourava no
# build chamado pelo Node. Força UTF-8 independente do console.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # pragma: no cover
    pass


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


def _cint_write(value: int) -> bytes:
    """Inteiro comprimido do CLI (mesmo formato do prefixo de tamanho do #US)."""
    if value < 0x80:
        return bytes([value])
    if value < 0x4000:
        return bytes([0x80 | (value & 0x3F), value >> 6])
    return bytes([0xC0 | (value & 0x3F), (value >> 6) & 0x7F, value >> 13])


def us_entry(text: str) -> bytes:
    """Um literal no formato do heap `#US`: prefixo + UTF-16 + terminador."""
    body = text.encode("utf-16-le") + b"\x00"
    return _cint_write(len(body)) + body


def replace(data, entries, mapping, base=0, relocate=True):
    """Reescreve os literais mapeados; devolve (bytes, relatório).

    Tradução maior que o original é recusada **no lugar**, mas com ``relocate``
    pode ir para o espaço liberado por outra tradução mais curta: o literal
    doador passa a ocupar só o texto novo (sem o preenchimento de espaços) e o
    texto maior vira uma entrada `#US` completa naquela folga, com o operando do
    `ldstr` (token `0x70xxxxxx`) reescrito para o novo offset. Sem isso literal
    chinês curto (`'.试炼场'`, `'音效'`) nunca cabe em PT-BR.
    """
    applied, missing, too_long, ambiguous = 0, [], [], []
    relocated, no_room, compacted = [], [], []
    buf = bytearray(data)
    donors = []       # (folga_bytes, offset_da_folga, entrada_doadora, texto_novo)
    pending = []      # traduções maiores: resolvidas depois das curtas
    for original, translation in mapping.items():
        hits = [e for e in entries if e["text"] == original]
        if not hits:
            missing.append(original)
            continue
        if len(hits) > 1:
            ambiguous.append({"text": original, "count": len(hits)})
        if len(translation) > len(original):
            pending.append((original, translation, hits))
            continue
        padded = translation + " " * (len(original) - len(translation))
        payload = padded.encode("utf-16-le")
        for e in hits:
            start = base + e["data_off"]
            buf[start:start + len(payload)] = payload
            applied += 1
            if relocate and len(hits) == 1 and len(translation) < len(original):
                old_total = (e["data_off"] - e["offset"]) + e["bytes"]
                compact = us_entry(translation)
                free = old_total - len(compact)
                if free >= 6:
                    donors.append((free, e["offset"] + len(compact), e, translation))
    donors.sort(key=lambda d: -d[0])
    for original, translation, hits in pending:
        entry = us_entry(translation)
        slot = None
        for i, (free, off, donor_entry, donor_text) in enumerate(donors):
            if free >= len(entry):
                slot = i
                break
        if slot is None or len(hits) > 1:
            too_long.append({"text": original, "translation": translation,
                             "max": len(original), "got": len(translation)})
            if slot is None:
                no_room.append(original)
            continue
        free, off, donor_entry, donor_text = donors.pop(slot)
        # o doador perde o preenchimento: passa a declarar só o texto traduzido
        compact = us_entry(donor_text)
        buf[base + donor_entry["offset"]:base + donor_entry["offset"] + len(compact)] = compact
        compacted.append({"text": donor_entry["text"], "translation": donor_text})
        buf[base + off:base + off + len(entry)] = entry
        # o resto da região do doador vira byte 0 (entrada `#US` vazia): leitor que
        # percorre o heap em sequência continua sincronizado; nada referencia ali
        tail = base + off + len(entry)
        region_end = base + donor_entry["offset"] + (donor_entry["data_off"] - donor_entry["offset"]) + donor_entry["bytes"]
        for i in range(tail, region_end):
            buf[i] = 0
        for e in hits:
            old_token = struct.pack("<I", 0x70000000 | e["offset"])
            new_token = struct.pack("<I", 0x70000000 | off)
            pos = bytes(buf).find(old_token)
            patched = 0
            while pos != -1:
                buf[pos:pos + 4] = new_token
                patched += 1
                pos = bytes(buf).find(old_token, pos + 4)
            relocated.append({"text": original, "translation": translation,
                              "tokens": patched, "offset": off})
            applied += 1
    return bytes(buf), {"applied": applied, "missing": missing,
                        "tooLong": too_long, "ambiguous": ambiguous,
                        "relocated": relocated, "noRoom": no_room,
                        "compacted": compacted}


def cmd_selftest(a):
    """Heap sintético: padding, tradução longa realocada pelo token e ausente."""
    heap = bytearray(b"\x00")
    for text in ("Hello", "Tip: ok text agora", "Nada", "Tree"):
        body = text.encode("utf-16-le") + b"\x00"
        heap += bytes([len(body)]) + body
    entries = scan_heap(heap, 0, len(heap))
    assert [e["text"] for e in entries] == ["Hello", "Tip: ok text agora", "Nada", "Tree"], entries
    # código falso: ldstr (0x72) + token do literal "Tree"
    token = struct.pack("<I", 0x70000000 | entries[3]["offset"])
    data = bytearray(b"\x72" + token) + bytearray(heap)
    base = 5
    entries = scan_heap(data, base, len(data) - base)
    new, rep = replace(data, entries,
                       {"Tip: ok text agora": "Curto", "Tree": "Arvore"}, base=base)
    assert rep["applied"] == 2 and not rep["tooLong"], rep
    assert rep["relocated"] and rep["relocated"][0]["tokens"] == 1, rep
    # o token antigo sumiu e o novo aponta para o texto realocado
    new_off = rep["relocated"][0]["offset"]
    assert token not in bytes(new), "token antigo continuou no arquivo"
    assert struct.pack("<I", 0x70000000 | new_off) in bytes(new)
    again = {e["offset"]: e["text"] for e in scan_heap(new, base, len(new) - base)}
    assert again.get(new_off) == "Arvore", again
    assert again.get(entries[0]["offset"]) == "Hello", again
    # sem espaço livre: recusa em vez de escrever por cima de outro literal
    _n, rep2 = replace(data, entries, {"Nada": "Um texto bem maior que dois"}, base=base)
    assert rep2["tooLong"] and "Nada" in rep2["noRoom"], rep2
    _n, rep3 = replace(data, entries, {"Sumiu": "x"}, base=base)
    assert rep3["missing"] == ["Sumiu"], rep3
    print(json.dumps({"ok": True, "entries": len(entries),
                      "relocated": rep["relocated"][0]["translation"]}, ensure_ascii=False))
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
        moved = {r["text"]: r for r in report.get("relocated") or []}
        compacted = {c["text"]: c["translation"] for c in report.get("compacted") or []}
        for original, translation in mapping.items():
            if original in compacted:
                # doador da folga: ficou só com o texto, sem preenchimento
                for e in entries:
                    if e["text"] == original and by_off.get(e["offset"], {}).get("text") != compacted[original]:
                        wrong.append({"offset": e["offset"], "expected": compacted[original],
                                      "got": by_off.get(e["offset"], {}).get("text")})
                continue
            if original in moved:
                # realocado: confere lendo o offset que o token aponta agora
                for e in entries:
                    if e["text"] != original:
                        continue
                    token = struct.pack("<I", 0x70000000 | e["offset"])
                    if token in open(out, "rb").read():
                        wrong.append({"offset": e["offset"], "expected": "token realocado"})
                    target = by_off.get(moved[original]["offset"], {}).get("text")
                    if target != translation:
                        wrong.append({"offset": moved[original]["offset"], "expected": translation,
                                      "got": target})
                continue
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
