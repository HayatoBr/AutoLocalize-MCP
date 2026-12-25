#!/usr/bin/env python3
"""Falas de cena (dialogo) serializadas nos arquivos ``level*`` do Unity.

As legendas do tutorial e dos eventos nao estao em ``TextAsset``, tabela de UI
nem DLL: cada fala e um ``MonoBehaviour`` minusculo com o texto como
``u32(tamanho) + utf-8 + NUL`` no blob. Sem esta superficie o build nao tem como
traduzir/reaplicar essas falas (elas ficavam em chines).

Extracao:
  python scripts/unity-scene-dialogs.py extract --root "<BloodySpell_Data>" \
      --out 01_extracted/scene_dialogs.jsonl
Reinjecao (mesmo numero de bytes, ``u32`` original preservado e o resto do slot
preenchido com espaco, sem deslocar os campos seguintes do MonoBehaviour):
  python scripts/unity-scene-dialogs.py apply --src level2 --values values.json \
      --out level2.patched --report report.json
Teste do slot sintetico (sem jogo):
  python scripts/unity-scene-dialogs.py --selftest
"""
from __future__ import annotations

import argparse
import glob
import hashlib
import json
import os
import re
import struct
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

MIN_LEN = 6
MAX_LEN = 400
CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
# u32 LE de comprimento entre 6 e 511 bytes.
LEN_RE = re.compile(rb"[\x06-\xff][\x00\x01]\x00\x00")


def _u32(data: bytes, pos: int) -> int:
    return struct.unpack_from("<I", data, pos)[0]


def looks_like_dialog(text: str) -> bool:
    """Fala de cena: CJK, sem caractere de controle e sem espaco nas pontas."""
    if not text or text != text.strip():
        return False
    if "\x00" in text or "\ufffd" in text:
        return False
    if any(ord(c) < 32 for c in text):
        return False
    if not CJK_RE.search(text):
        return False
    return len(text) >= 2


def find_dialogs(data: bytes) -> list:
    """Falas ``u32 + utf-8 + NUL`` do blob, em ordem de offset."""
    out = []
    for m in LEN_RE.finditer(data):
        ln = m.group(0)[0] | (m.group(0)[1] << 8)
        if not (MIN_LEN <= ln <= MAX_LEN):
            continue
        pos = m.end()
        if pos + ln >= len(data):
            continue
        try:
            text = data[pos:pos + ln].decode("utf-8")
        except UnicodeDecodeError:
            continue
        if data[pos + ln] != 0:
            continue
        if not looks_like_dialog(text):
            continue
        out.append({"offset": pos, "length": ln, "text": text})
    return out


def dialog_records(data: bytes, table: str, source_file: str = "") -> list:
    records = []
    for item in find_dialogs(data):
        records.append({
            "file": source_file,
            "table": table,
            "id": "0x%08x" % item["offset"],
            "node": "dialog",
            "field": "dialogue",
            "kind": "scene-dialog",
            "lang": "zh",
            "strlen": item["length"],
            "data_off": item["offset"],
            "translatable": True,
            "text": item["text"],
            "source": item["text"],
            "pivot": "",
        })
    return records


def _occurrences(data: bytes, source: bytes) -> list:
    """Todos os slots (offset do texto, tamanho) cujo conteudo e ``source``."""
    found, start = [], 0
    while True:
        i = data.find(source, start)
        if i < 0:
            return found
        start = i + 1
        if i < 4:
            continue
        slot = _u32(data, i - 4)
        if slot != len(source):
            continue
        if i + slot >= len(data) or data[i + slot] != 0:
            continue
        found.append((i, slot))


def apply_dialogs(data: bytearray, values: list) -> dict:
    """Reescreve cada fala no mesmo numero de bytes.

    O ``u32`` original (tamanho do slot) fica intacto e o resto do slot e
    preenchido com espaco: o Unity le a string ate o fim do slot e o campo
    seguinte nao anda (o layout do MonoBehaviour e sequencial; regravar um
    ``u32`` menor com NUL deslocava todo o resto do objeto e corrompia a cena).
    Fala cuja traducao nao cabe no slot vira ``overflow`` (nunca e escrita pela
    metade).
    """
    applied, unchanged, overflow, missed = [], [], [], []
    for item in values:
        source = str(item.get("source") or "")
        translation = item.get("translation")
        if translation is None or not source:
            continue
        payload = str(translation).encode("utf-8")
        offsets = _occurrences(bytes(data), source.encode("utf-8"))
        if not offsets:
            # Slot ja traduzido (build repetido): o ``u32`` guarda o tamanho
            # novo e o texto novo esta no offset do registro.
            ident = item.get("id")
            try:
                off = int(ident, 16) if isinstance(ident, str) and ident.startswith("0x") else -1
            except ValueError:
                off = -1
            if 4 <= off < len(data):
                atual = _u32(data, off - 4)
                if (0 < atual <= MAX_LEN and len(payload) <= atual
                        and bytes(data[off:off + atual]) == payload + b" " * (atual - len(payload))):
                    unchanged.append({"id": item.get("id"), "source": source, "offset": off})
                    continue
            missed.append({"id": item.get("id"), "source": source})
            continue
        for offset, slot in offsets:
            if len(payload) > slot:
                overflow.append({"id": item.get("id"), "source": source,
                                 "slot": slot, "bytes": len(payload), "translation": str(translation)})
                break
            padded = payload + b" " * (slot - len(payload))
            current = bytes(data[offset:offset + slot])
            if current == padded and _u32(data, offset - 4) == slot:
                unchanged.append({"id": item.get("id"), "source": source,
                                  "offset": offset, "slot": slot})
                continue
            data[offset:offset + slot] = padded
            applied.append({"id": item.get("id"), "source": source, "translation": str(translation),
                            "offset": offset, "slot": slot, "bytes": len(payload)})
    return {"applied": applied, "unchanged": unchanged, "overflow": overflow, "missed": missed}


def _blob(text: str, prefix: bytes = b"\x55" * 8, suffix: bytes = b"\x66" * 8) -> bytearray:
    raw = text.encode("utf-8")
    return bytearray(prefix + struct.pack("<I", len(raw)) + raw + b"\x00" + suffix)


def _selftest() -> int:
    fonte = "无面：这...这没那么难吧..."
    largo = len(fonte.encode("utf-8"))
    curta = "Sem Rosto: Isto não é difícil..."
    assert len(curta.encode("utf-8")) <= largo

    bufs = _blob(fonte)
    tamanho = len(bufs)
    repo = apply_dialogs(bufs, [{"id": "0x0000000c", "source": fonte, "translation": curta}])
    assert len(repo["applied"]) == 1 and not repo["overflow"], repo
    assert len(bufs) == tamanho
    largura = len(curta.encode("utf-8"))
    assert _u32(bytes(bufs), 8) == largo  # u32 original preservado (layout intacto)
    assert bytes(bufs[12:12 + largura]) == curta.encode("utf-8")
    assert bytes(bufs[12 + largura:12 + largo]) == b" " * (largo - largura)
    assert bytes(bufs[:8]) == b"\x55" * 8 and bytes(bufs[13 + largo:]) == b"\x66" * 8

    # idempotente: segunda passada nao escreve nada
    repo2 = apply_dialogs(bufs, [{"id": "0x0000000c", "source": fonte, "translation": curta}])
    assert not repo2["applied"] and repo2["unchanged"], repo2

    # traducao maior que o slot e recusada sem tocar no buffer
    outros = _blob(fonte)
    antes = bytes(outros)
    grande = "Sem Rosto: Isto não é tão difícil assim, não..."
    repo3 = apply_dialogs(outros, [{"id": "0x0000000c", "source": fonte, "translation": grande}])
    assert repo3["overflow"] and bytes(outros) == antes, repo3

    # blob sem a fala reporta missed
    repo4 = apply_dialogs(bytearray(b"\x00" * 32), [{"source": fonte, "translation": curta}])
    assert repo4["missed"] and not repo4["applied"], repo4

    # extracao acha o slot e ignora bytes aleatorios
    achados = find_dialogs(bytes(_blob(fonte)))
    assert len(achados) == 1 and achados[0]["text"] == fonte and achados[0]["offset"] == 12, achados
    print(json.dumps({"ok": True, "checks": 5}, ensure_ascii=False))
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Extrai/reaplica falas de cena (u32+utf-8+NUL).")
    ap.add_argument("--selftest", action="store_true")
    sub = ap.add_subparsers(dest="cmd")
    ex = sub.add_parser("extract")
    ex.add_argument("--root", required=True, help="pasta BloodySpell_Data")
    ex.add_argument("--out", required=True)
    ex.add_argument("--json", default="")
    ex.add_argument("--glob", default="level*")
    ap2 = sub.add_parser("apply")
    ap2.add_argument("--values", required=True)
    ap2.add_argument("--src", required=True)
    ap2.add_argument("--out", required=True)
    ap2.add_argument("--report", default="")
    a = ap.parse_args(argv)

    if a.selftest:
        return _selftest()
    if a.cmd == "extract":
        files = [p for p in sorted(glob.glob(os.path.join(a.root, a.glob))) if os.path.isfile(p)]
        total = 0
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        with open(a.out, "w", encoding="utf-8") as fh:
            for fp in files:
                data = open(fp, "rb").read()
                recs = dialog_records(data, os.path.basename(fp), fp)
                for rec in recs:
                    fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
                total += len(recs)
                print(f"{os.path.basename(fp)}: {len(recs)}", flush=True)
        res = {"ok": True, "files": len(files), "records": total, "out": a.out}
        if a.json:
            json.dump(res, open(a.json, "w", encoding="utf-8"), ensure_ascii=False)
        print(json.dumps(res, ensure_ascii=False))
        return 0
    if a.cmd == "apply":
        values = json.load(open(a.values, encoding="utf-8"))
        if isinstance(values, dict):
            values = values.get("values") or []
        data = bytearray(open(a.src, "rb").read())
        outcome = apply_dialogs(data, values)
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        open(a.out, "wb").write(bytes(data))
        res = {
            "ok": not outcome["overflow"], "src": a.src, "out": a.out, "size": len(data),
            "applied": len(outcome["applied"]), "unchanged": len(outcome["unchanged"]),
            "overflow": outcome["overflow"], "missed": outcome["missed"],
            "appliedIds": [x["id"] for x in outcome["applied"]],
            "md5": hashlib.md5(bytes(data)).hexdigest(),
        }
        if a.report:
            json.dump(res, open(a.report, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(json.dumps({k: v for k, v in res.items() if k not in ("overflow", "missed")}, ensure_ascii=False))
        return 0 if res["ok"] else 1
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
