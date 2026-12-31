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


def pe_sections(data):
    """[(nome, rawptr, rawsize, characteristics)] das secoes do PE."""
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    nsec = struct.unpack_from("<H", data, pe + 6)[0]
    opt_size = struct.unpack_from("<H", data, pe + 20)[0]
    secoff = pe + 24 + opt_size
    out = []
    for i in range(nsec):
        o = secoff + i * 40
        name = data[o:o + 8].rstrip(b"\0").decode("ascii", "replace")
        _vsize, _va, rawsize, rawptr = struct.unpack_from("<IIII", data, o + 8)
        chars = struct.unpack_from("<I", data, o + 36)[0]
        out.append((name, rawptr, rawsize, chars))
    return out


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
    """Lista [{offset, bytes, text, refs}] do heap `#US`.

    A contagem de referências varre o arquivo UMA vez (o byte alto do token
    `ldstr` é 0x70), não uma vez por literal: o heap tem milhares de entradas e
    o `data.count` por entrada deixava o build lento em O(n²).
    """
    _sections, md = parse_pe(data)
    base, size = parse_streams(data, md)["#US"]
    out = scan_heap(data, base, size)
    wanted = {0x70000000 | e["offset"] for e in out}
    counts = {}
    pos = data.find(b"\x70")
    while pos != -1:
        # Só conta o operando de um `ldstr` de verdade (opcode 0x72 antes do
        # token): bytes soltos 0x70..0x70 em metadados não são referências.
        if pos >= 4:
            v = struct.unpack_from("<I", data, pos - 3)[0]
            if v in wanted and data[pos - 4] == 0x72:
                counts[v] = counts.get(v, 0) + 1
        pos = data.find(b"\x70", pos + 1)
    for e in out:
        e["refs"] = counts.get(0x70000000 | e["offset"], 0)
    return out


def _in_ranges(pos, ranges):
    return bool(ranges) and any(lo <= pos < hi for lo, hi in ranges)


def _cint_write(value: int) -> bytes:
    """Inteiro comprimido do CLI (bits altos primeiro, como o `_cint` lê)."""
    if value < 0x80:
        return bytes([value])
    if value < 0x4000:
        return bytes([0x80 | (value >> 8), value & 0xFF])
    return bytes([0xC0 | ((value >> 24) & 0x1F), (value >> 16) & 0xFF,
                  (value >> 8) & 0xFF, value & 0xFF])


def us_entry(text: str) -> bytes:
    """Um literal no formato do heap `#US`: prefixo + UTF-16 + terminador."""
    body = text.encode("utf-16-le") + b"\x00"
    return _cint_write(len(body)) + body


def replace(data, entries, mapping, base=0, relocate=True, size=None,
            code_ranges=None, skip_ranges=None):
    """Reescreve os literais mapeados; devolve (bytes, relatório).

    Com ``relocate`` o heap `#US` inteiro é remontado em ordem: cada literal
    vira uma entrada ``us_entry`` com o texto original ou a tradução e todo
    token `ldstr` (`0x70xxxxxx`) do arquivo é reescrito para o novo offset. O
    heap mantém o mesmo tamanho (a cauda vira zero), então o ganho das
    traduções curtas fica contíguo e disponível para as longas, sem
    fragmentação: basta o total caber. Sem ``relocate``, só reescreve no
    mesmo lugar com padding de espaços (tradução maior é recusada).
    """
    applied, missing, too_long, ambiguous = 0, [], [], []
    relocated, no_room, compacted = [], [], []
    buf = bytearray(data)
    found = {}
    for original, translation in mapping.items():
        hits = [e for e in entries if e["text"] == original]
        if not hits:
            missing.append(original)
            continue
        if len(hits) > 1:
            ambiguous.append({"text": original, "count": len(hits)})
        found[original] = (translation, hits)
    if not relocate:
        for original, (translation, hits) in found.items():
            if len(translation) > len(original):
                too_long.append({"text": original, "translation": translation,
                                 "max": len(original), "got": len(translation)})
                no_room.append(original)
                continue
            padded = translation + " " * (len(original) - len(translation))
            payload = padded.encode("utf-16-le")
            for e in hits:
                start = base + e["data_off"]
                buf[start:start + len(payload)] = payload
                applied += 1
        return bytes(buf), {"applied": applied, "missing": missing,
                            "tooLong": too_long, "ambiguous": ambiguous,
                            "relocated": relocated, "noRoom": no_room,
                            "compacted": compacted}
    if size is None:
        size = max((e["offset"] + (e["data_off"] - e["offset"]) + e["bytes"]
                    for e in entries), default=0)
    heap = bytearray(b"\x00")
    new_off = {}
    for e in entries:
        tr = found.get(e["text"])
        text = tr[0] if tr is not None else e["text"]
        new_off[e["offset"]] = len(heap)
        heap += us_entry(text)
    if len(heap) > size:
        for original, (translation, hits) in found.items():
            if len(translation) > len(original):
                too_long.append({"text": original, "translation": translation,
                                 "max": len(original), "got": len(translation)})
                no_room.append(original)
        return bytes(buf), {"applied": 0, "missing": missing,
                            "tooLong": too_long, "ambiguous": ambiguous,
                            "relocated": relocated, "noRoom": no_room,
                            "compacted": compacted,
                            "heapBytes": len(heap), "heapSize": size}
    # Tokens ldstr fora da região do heap apontam para os offsets novos. O
    # operando TEM de estar precedido pelo opcode 0x72 e fora dos streams de
    # metadados: varrer só o byte 0x70 no arquivo inteiro reescrevia por
    # engano 4 bytes de qualquer dado/string que casasse com um token antigo
    # (foi assim que '#Strings' virou 'RemoveRan<0x8d>e' e o jogo passou a
    # lancar MissingMethodException em List<string>.RemoveRange).
    rewrites = {}
    for old, new in new_off.items():
        if new != old:
            rewrites[0x70000000 | old] = struct.pack("<I", 0x70000000 | new)
    tok_hits = {}
    heap_lo, heap_hi = base, base + size
    pos = buf.find(b"\x70")
    while pos != -1:
        start = pos - 3
        if start >= 1 and not (heap_lo <= start < heap_hi) \
                and buf[start - 1] == 0x72 \
                and not _in_ranges(start, skip_ranges) \
                and (code_ranges is None or _in_ranges(start, code_ranges)):
            v = struct.unpack_from("<I", buf, start)[0]
            rep = rewrites.get(v)
            if rep is not None:
                buf[start:start + 4] = rep
                tok_hits[v] = tok_hits.get(v, 0) + 1
        pos = buf.find(b"\x70", pos + 1)
    buf[base:base + size] = heap + b"\x00" * (size - len(heap))
    for original, (translation, hits) in found.items():
        offs = [new_off[e["offset"]] for e in hits]
        changed = any(new_off[e["offset"]] != e["offset"] for e in hits)
        tokens = sum(tok_hits.get(0x70000000 | e["offset"], 0) for e in hits)
        if changed or tokens:
            row = {"text": original, "translation": translation,
                   "offset": offs[0], "tokens": tokens}
            if len(offs) > 1:
                row["offsets"] = offs
            relocated.append(row)
        applied += len(hits)
    return bytes(buf), {"applied": applied, "missing": missing,
                        "tooLong": too_long, "ambiguous": ambiguous,
                        "relocated": relocated, "noRoom": no_room,
                        "compacted": compacted,
                        "heapBytes": len(heap), "heapSize": size}


def cmd_selftest(a):
    """Heap sintético: padding, tradução longa realocada pelo token e ausente."""
    heap = bytearray(b"\x00")
    for text in ("Hello", "Tip: ok text agora", "Nada", "Tree"):
        body = text.encode("utf-16-le") + b"\x00"
        heap += bytes([len(body)]) + body
    entries = scan_heap(heap, 0, len(heap))
    assert [e["text"] for e in entries] == ["Hello", "Tip: ok text agora", "Nada", "Tree"], entries
    # prefixo comprimido de 2 bytes (corpo >= 0x80) tem de ida e volta
    longo = "x" * 70
    blob = b"\x00" + us_entry(longo)
    assert scan_heap(blob, 0, len(blob))[0]["text"] == longo
    blob = b"\x00" + us_entry("y" * 9000)
    assert scan_heap(blob, 0, len(blob))[0]["text"] == "y" * 9000
    # código falso: ldstr (0x72) + token do literal "Tree"
    token = struct.pack("<I", 0x70000000 | entries[3]["offset"])
    # dado com os mesmos 4 bytes de token, sem opcode ldstr (nao pode mudar)
    fake_meta = bytearray(b"\x00\x00" + token)
    data = fake_meta + bytearray(b"\x72" + token) + bytearray(heap)
    base = len(fake_meta) + 5
    entries = scan_heap(data, base, len(data) - base)
    new, rep = replace(data, entries,
                       {"Tip: ok text agora": "Curto", "Tree": "Arvore"}, base=base)
    assert rep["applied"] == 2 and not rep["tooLong"], rep
    moved = {r["text"]: r for r in rep["relocated"]}
    assert moved.get("Tree") and moved["Tree"]["tokens"] == 1, rep
    # o token antigo sumiu e o novo aponta para o texto no offset novo
    new_off = moved["Tree"]["offset"]
    new_tok = struct.pack("<I", 0x70000000 | new_off)
    assert token not in bytes(new[base - 5:]), "token antigo continuou no arquivo"
    assert new_tok in bytes(new)
    assert bytes(new[:len(fake_meta)]) == bytes(fake_meta), "dado fora do ldstr foi reescrito"
    again = {e["offset"]: e["text"] for e in scan_heap(new, base, len(new) - base)}
    assert again.get(new_off) == "Arvore", again
    assert again.get(entries[0]["offset"]) == "Hello", again
    # um ldstr dentro de um stream de metadados (skip_ranges) fica intacto
    mapa = {"Tip: ok text agora": "Curto", "Tree": "Arvore"}
    new_skip, rep_skip = replace(data, entries, mapa, base=base,
                                 skip_ranges=[(len(fake_meta), base - 1)])
    assert bytes(new_skip[base - 5:base]) == b"\x72" + token, rep_skip
    new_code, rep_code = replace(data, entries, mapa, base=base,
                                 code_ranges=[(base - 5, len(data))])
    assert new_tok in bytes(new_code), rep_code
    # heap pequeno demais para o total: recusa em vez de cortar outro literal
    _n, rep2 = replace(data, entries, {"Nada": "Um texto bem maior que dois"}, base=base)
    assert rep2["tooLong"] and "Nada" in rep2["noRoom"], rep2
    _n, rep3 = replace(data, entries, {"Sumiu": "x"}, base=base)
    assert rep3["missing"] == ["Sumiu"], rep3
    # traduções maiores usam o total liberado pelas curtas, sem fragmentar
    heap2 = bytearray(b"\x00")
    for text in ("Doador curto", "Este texto doador e bem comprido para liberar espaco",
                 "Um", "Dois"):
        heap2 += us_entry(text)
    entries2 = scan_heap(heap2, 0, len(heap2))
    new2, rep4 = replace(heap2, entries2,
                         {"Este texto doador e bem comprido para liberar espaco": "Doador",
                          "Um": "Texto maior um", "Dois": "Texto maior dois"},
                         base=0)
    assert not rep4["tooLong"] and len(rep4["relocated"]) == 2, rep4
    again2 = {e["text"] for e in scan_heap(new2, 0, len(new2))}
    assert {"Doador curto", "Doador", "Texto maior um", "Texto maior dois"} <= again2, again2
    print(json.dumps({"ok": True, "entries": len(entries),
                      "relocated": moved["Tree"]["translation"],
                      "packed": len(rep4["relocated"])}, ensure_ascii=False))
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
    sections, md = parse_pe(data)
    streams = parse_streams(data, md)
    base, heap_size = streams["#US"]
    meta_ranges = [(o, o + s) for o, s in streams.values() if s > 0]
    # So a secao .text (IMAGE_SCN_CNT_CODE) tem corpos IL: .rsrc/.reloc tem
    # bytes que imitam `0x72 + token` (ex.: 'p\0' de "Description") e nao entram.
    code_ranges = [(rawptr, min(len(data), rawptr + rawsize))
                   for _name, rawptr, rawsize, chars in pe_sections(data)
                   if (chars & 0x20) and rawsize > 0]
    new, report = replace(data, entries, mapping, base=base, size=heap_size,
                          code_ranges=code_ranges, skip_ranges=meta_ranges)
    report.update({"ok": not report["missing"] and not report["tooLong"],
                   "dll": a.dll, "entries": len(mapping), "dryRun": bool(a.dry_run),
                   "bytesBefore": len(data), "bytesAfter": len(new)})
    if not a.dry_run and report["ok"]:
        out = a.out or a.dll
        os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
        with open(out, "wb") as fh:
            fh.write(new)
        # relê e confere: tradução em cada offset novo + heap preservado
        raw_out = open(out, "rb").read()
        check = us_strings(raw_out)
        by_off = {e["offset"]: e for e in check}
        wrong = []
        moved = {r["text"]: r for r in report.get("relocated") or []}
        for original, translation in mapping.items():
            hits = [e for e in entries if e["text"] == original]
            if not hits:
                continue
            r = moved.get(original)
            offs = (r.get("offsets") or [r.get("offset")]) if r else [e["offset"] for e in hits]
            for off in offs:
                got = by_off.get(off, {}).get("text")
                if got != translation:
                    wrong.append({"offset": off, "expected": translation, "got": got})
        want_counts, got_counts = {}, {}
        for e in entries:
            t = mapping.get(e["text"], e["text"])
            want_counts[t] = want_counts.get(t, 0) + 1
        for e in check:
            got_counts[e["text"]] = got_counts.get(e["text"], 0) + 1
        if want_counts != got_counts:
            diff = sorted(set(want_counts) ^ set(got_counts))[:8]
            wrong.append({"heap": "multiset divergente", "diff": diff})
        # streams de metadados (#~, #Strings, #GUID, #Blob) NAO podem mudar:
        # so o heap #US e os operandos dos ldstr podem diferir do pristino.
        changed_streams = []
        for name, (off, size) in streams.items():
            if name == "#US" or size <= 0:
                continue
            if raw_out[off:off + size] != data[off:off + size]:
                changed_streams.append(name)
        if changed_streams:
            wrong.append({"metadata": "stream alterado", "streams": changed_streams})
        # nenhum ldstr pode continuar apontando para um offset antigo realocado
        out_entries = scan_heap(raw_out, base, heap_size)
        if len(out_entries) != len(entries):
            wrong.append({"heap": "numero de entradas mudou",
                          "expected": len(entries), "got": len(out_entries)})
        else:
            new_offsets = {e["offset"] for e in out_entries} | {0}
            stale = []
            pos = raw_out.find(b"\x70")
            while pos != -1:
                st = pos - 3
                if st >= 1 and not _in_ranges(st, meta_ranges) \
                        and _in_ranges(st, code_ranges) \
                        and raw_out[st - 1] == 0x72:
                    v = struct.unpack_from("<I", raw_out, st)[0]
                    off = v & 0x00FFFFFF
                    # off >= heap_size nao e offset de literal: e um byte 0x70
                    # dentro do operando de outro ldstr (falso positivo).
                    if (v & 0xFF000000) == 0x70000000 and off < heap_size \
                            and off not in new_offsets:
                        stale.append({"pos": st, "token": hex(v)})
                pos = raw_out.find(b"\x70", pos + 1)
            if stale:
                wrong.append({"ldstr": "token apontando fora do heap novo", "stale": stale[:8]})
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
