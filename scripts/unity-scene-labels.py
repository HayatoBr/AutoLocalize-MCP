#!/usr/bin/env python3
"""Rotulos de UI e dicas de carregamento serializados dentro de cenas Unity (level*).

Cenas guardam texto de ``UILabel`` (e as dicas de carregamento, em zh) como
``u32(tamanho) + utf-8`` no meio do blob, fora de qualquer ``TextAsset``/
``MonoBehaviour`` tabular. Sem isso o pipeline perde as dicas de tutorial e as
dicas de tela no build seguinte. Aqui eles entram como registros canonicos
``table=<cena> / id=0x<offset> / field=label`` (``kind=scene-label`` ou
``kind=loading-tip``) e voltam para o arquivo **com o mesmo numero de bytes**
(padding de espacos), preservando offsets.

Extracao:
  python scripts/unity-scene-labels.py --src level4 --out labels.jsonl [--table level4] [--no-tips]
Reinjecao:
  python scripts/unity-scene-labels.py --src level4 --out level4.patched \\
      --values values.json --report report.json [--emit-records recs.jsonl]

``values.json``: ``[{id, source, translation}]`` (``id`` = ``0x<offset>`` do
registro extraido; sem ``id`` o par ``source`` e procurado no arquivo).
"""
from __future__ import annotations

import argparse
import bisect
import hashlib
import json
import os
import re
import struct
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

from unity_text_filters import is_technical, lang_of  # noqa: E402

MIN_LEN = 6
MAX_LEN = 400

# Nomes de objeto/prefab do Unity que passam no filtro de "texto" mas nao sao UI.
UNITY_NAMES = {
    "main camera", "point light", "directional light", "spotlight", "reflection probe",
    "sun transform", "clouds shadows", "celestial axis", "left border", "right border",
    "top border", "bottom border", "fps player", "audio source", "event system",
    "you should never see me", "particles", "explosion", "sphere", "capsule", "plane",
    "cube", "cylinder", "quad", "canvas", "camera", "terrain", "water", "skybox",
}
BONE_RE = re.compile(r"^(?:Bip0?0?1|Bone\d)")
TRAILING_INDEX_RE = re.compile(r"\s\d+$")
PAREN_INDEX_RE = re.compile(r"\(\d+\)$")
TITLE_CASE_RE = re.compile(r"^(?:[A-Z][a-z]+ ){1,3}[A-Z][a-z]+$")
WORDISH_RE = re.compile(r"\b[a-z]{2,}")
UI_PUNCT_RE = re.compile(r"[:?!]")


def label_like(text: str) -> bool:
    """Parece rotulo de UI (e nao nome de prefab/osso/caminho/nome de tipo)?

    Cenas misturam, no mesmo blob, rotulos de ``UILabel`` com nomes de objeto
    (``heibian``, ``dian3nq``), nomes de prefab (``Combined Mesh (root: scene)``)
    e nomes de tipo (``UnityEngine.Events.UnityEvent, ...``). Rotulo de UI tem
    frase (espaco) ou dois-pontos de atalho; nome de objeto Unity e Title Case
    curto ou token minusculo sem espaco.
    """
    if not text or text != text.strip() or "\x00" in text:
        return False
    if not (MIN_LEN <= len(text) <= MAX_LEN):
        return False
    # frase ou atalho: descarta token isolado antes de qualquer regex
    if " " not in text and not UI_PUNCT_RE.search(text):
        return False
    letters = sum(1 for c in text if c.isalpha())
    if letters < 4 or letters < len(text) * 0.5:
        return False
    if is_technical(text):
        return False
    if "_" in text or "/" in text or "\\" in text:
        return False
    if "@" in text or "(" in text or ")" in text:
        return False  # assets e nomes compostos de prefab ("Mesh (root: scene)")
    if "Version=" in text or "PublicKeyToken=" in text or text.startswith("UnityEngine."):
        return False  # nome de tipo serializado (UnityEvent, CullStateChangedEvent...)
    if re.search(r"[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]", text):
        return False  # dialogo por idioma da cena nao e rotulo de UI
    if PAREN_INDEX_RE.search(text):
        return False
    if BONE_RE.match(text):
        return False
    if text.lower() in UNITY_NAMES:
        return False
    # frase (ou atalho com ':'/'?'/'!') e rotulo, desde que nao seja nome de
    # objeto em Title Case ("Splatter Stretch", "Main Camera").
    return not TITLE_CASE_RE.match(text)


# Marcas de componente de UI no blob: o texto de UILabel/Text mora ao lado do
# nome do tipo do componente. Sem isso a cena devolve milhares de nomes de
# objeto/prefab ("heibian", "dian3nq") misturados com os rotulos.
UI_ANCHOR_RE = re.compile(rb"(?:UnityEngine\.UI\.|TMPro\.|NGUI)")
UI_WINDOW = 8192


# Prefixo u32 LE de comprimento entre 6 e 400 (bytes: lo, hi em {0,1}, 00 00).
_LEN_RE = re.compile(rb"[\x06-\xff][\x00\x01]\x00\x00")


def _candidate(pos: int, ln: int, data: bytes):
    """Rotulo em `data[pos:pos+ln]` (ja sem padding de espacos) ou None."""
    chunk = data[pos:pos + ln]
    if len(chunk) < ln:
        return None
    if b" " not in chunk and b":" not in chunk and b"?" not in chunk and b"!" not in chunk:
        return None  # token isolado: nem tenta decodificar
    try:
        text = chunk.decode("utf-8")
    except UnicodeDecodeError:
        return None
    # Rotulo ja traduzido guarda padding de espacos no slot: classifica sem ele.
    stripped = text.rstrip(" ")
    if len(stripped) < MIN_LEN or not label_like(stripped):
        return None
    return {"offset": pos, "length": ln, "text": stripped}


def _near(anchors: list, pos: int, window: int) -> bool:
    """`pos` esta a <= window de alguma ancora (lista ordenada)?"""
    i = bisect.bisect_left(anchors, pos)
    if i < len(anchors) and anchors[i] - pos <= window:
        return True
    return i > 0 and pos - anchors[i - 1] <= window


def _scan_range(data: bytes, start: int, end: int, anchors=None, window: int = UI_WINDOW) -> list:
    """Rotulos length-prefixed UTF-8 numa faixa [start, end), em tempo linear C."""
    start, end = max(0, start), min(len(data), end)
    out = []
    for m in _LEN_RE.finditer(data, start, end):
        ln = m.group(0)[0] | (m.group(0)[1] << 8)
        if not (MIN_LEN <= ln <= MAX_LEN):
            continue
        pos = m.end()
        if pos + ln > len(data):
            continue
        if anchors is not None and not _near(anchors, pos, window):
            continue
        item = _candidate(pos, ln, data)
        if item is not None:
            out.append(item)
    return out


def _merge_ranges(spans: list) -> list:
    spans = sorted(spans)
    merged = []
    for lo, hi in spans:
        if merged and lo <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], hi)
        else:
            merged.append([lo, hi])
    return [(lo, hi) for lo, hi in merged]


def find_labels(data: bytes) -> list:
    """Rotulos de UI do blob, em ordem de offset.

    Varre as faixas ao redor de componentes de UI (``UnityEngine.UI.*``,
    ``TMPro.*``, ``NGUI``); sem nenhuma ancora, cai na varredura do arquivo
    inteiro.
    """
    anchors = sorted(m.start() for m in UI_ANCHOR_RE.finditer(data))
    if not anchors:
        # Cena sem nenhuma marca de componente de UI no blob: nao ha rotulo de
        # UILabel para achar (varrer tudo devolve nome de objeto/prefab, nao texto).
        return []
    else:
        spans = _merge_ranges([(a - UI_WINDOW, a + UI_WINDOW) for a in anchors])
        out, seen = [], set()
        for lo, hi in spans:
            for item in _scan_range(data, lo, hi, anchors):
                if item["offset"] in seen:
                    continue
                seen.add(item["offset"])
                out.append(item)
    out.sort(key=lambda i: i["offset"])
    return out


# Dicas de carregamento: mesmo layout (u32 + utf-8), mas com texto em zh (prefixo
# "提示") fora da janela dos componentes de UI — `label_like` as descarta por serem
# CJK. Sem esta varredura o build seguinte perde a traducao das dicas.
TIP_PREFIX = "\u63d0\u793a"
_TIP_RE = re.compile(TIP_PREFIX.encode("utf-8"))


def find_tips(data: bytes) -> list:
    """Dicas de carregamento do blob (u32+utf-8 com prefixo zh), em ordem de offset."""
    out = []
    for m in _TIP_RE.finditer(data):
        pos = m.start()
        if pos < 4:
            continue
        ln = _u32(data, pos - 4)
        if not (MIN_LEN <= ln <= MAX_LEN) or pos + ln > len(data):
            continue
        try:
            text = data[pos:pos + ln].decode("utf-8")
        except UnicodeDecodeError:
            continue
        stripped = text.rstrip(" ")
        if not stripped.startswith(TIP_PREFIX) or "\x00" in stripped:
            continue
        out.append({"offset": pos, "length": ln, "text": stripped})
    return out


def tip_records(tips: list, table: str, source_file: str = "") -> list:
    """Registros canonicos das dicas (mesmo slot dos rotulos, kind=loading-tip)."""
    records = []
    for item in tips:
        text = item["text"]
        records.append({
            "file": source_file,
            "path_id": None,
            "type": "scene-tip",
            "table": table,
            "id": f"0x{item['offset']:08x}",
            "node": "tip",
            "field": "label",
            "kind": "loading-tip",
            "lang": lang_of(text),
            "strlen": item["length"],
            "data_off": item["offset"],
            "translatable": True,
            "text": text,
            "source": text,
            "pivot": "",
        })
    return records


def scene_records(data: bytes, table: str, source_file: str = "", tips: bool = True) -> list:
    """Rotulos de UI + dicas de carregamento da cena, em ordem de offset."""
    records = label_records(find_labels(data), table, source_file)
    if tips:
        records += tip_records(find_tips(data), table, source_file)
    records.sort(key=lambda r: (r.get("data_off") or 0, r.get("kind") or ""))
    return records


def label_records(labels: list, table: str, source_file: str = "") -> list:
    """Registros canonicos do pipeline (table/id/field) para os rotulos."""
    records = []
    for item in labels:
        text = item["text"]
        records.append({
            "file": source_file,
            "path_id": None,
            "type": "scene-label",
            "table": table,
            "id": f"0x{item['offset']:08x}",
            "node": "label",
            "field": "label",
            "kind": "scene-label",
            "lang": lang_of(text),
            "strlen": item["length"],
            "data_off": item["offset"],
            "translatable": True,
            "text": text,
            "source": text,
            "pivot": "",
        })
    return records


def _u32(data: bytes, pos: int) -> int:
    return struct.unpack_from("<I", data, pos)[0]


def slot_capacity(data: bytes, offset: int, length: int) -> int:
    """Bytes de texto que o slot aceita sem mover nada.

    O Unity alinha em 4 o campo seguinte a uma string, entao `u32+texto` quase
    sempre sobra 0..3 bytes de padding NUL depois do texto. Uma traducao ate
    esse padding cabe no mesmo objeto (o `u32` de tamanho muda, o total nao): e
    o caso de ``默认`` (6 B) -> ``Padrão`` (7 B) nas legendas do Modo Foto. Sem
    padding NUL o slot e o proprio texto e crescer continua sendo overflow.
    """
    pad = (4 - length % 4) % 4
    if pad and data[offset + length:offset + length + pad] == b"\x00" * pad:
        return length + pad
    return length


def find_slot(data: bytes, item: dict):
    """(offset_do_texto, tamanho_do_slot) do rotulo, validando o prefixo u32."""
    offset = item.get("offset")
    if isinstance(offset, int) and 0 <= offset - 4 and offset + 4 <= len(data):
        length = _u32(data, offset - 4)
        source = item.get("source")
        fits = length == int(item.get("length") or length)
        if source:
            raw = str(source).encode("utf-8")
            fits = fits and data[offset:offset + len(raw)] == raw
            # slot ja traduzido guarda padding de espacos depois do texto
            if fits and length > len(raw):
                fits = data[offset + len(raw):offset + length].strip(b" ") == b""
        if fits:
            return offset, length
    # id hex = offset do texto: necessario quando a mesma frase aparece varias
    # vezes na tabela (dica repetida), senao toda gravacao cai na 1a ocorrencia.
    ident = item.get("id")
    if isinstance(ident, str) and ident.lower().startswith("0x"):
        try:
            off = int(ident, 16)
        except ValueError:
            off = -1
        if 4 <= off < len(data):
            length = _u32(data, off - 4)
            source = item.get("source")
            ok = 0 < length <= 4096
            if ok and source:
                raw = str(source).encode("utf-8")
                ok = (data[off:off + len(raw)] == raw
                      and data[off + len(raw):off + length].strip(b" ") == b"")
            if ok:
                return off, length
    source = item.get("source")
    if not source:
        return None
    raw = str(source).encode("utf-8")
    start = 0
    while True:
        i = data.find(raw, start)
        if i < 0:
            return None
        if i >= 4:
            slot = _u32(data, i - 4)
            if len(raw) <= slot <= len(raw) + 8 and data[i + len(raw):i + slot].strip(b" ") == b"":
                return i, slot
        start = i + 1


def find_slots(data: bytes, item: dict) -> list:
    """Todas as ocorrencias validas do rotulo (offset, slot) pelo texto de origem.

    Usado por ``--all-matches``: o mesmo texto pode aparecer varias vezes na cena
    (dica repetida, prefab duplicado) e o id salvo no jsonl pode estar velho, entao
    o offset e re-derivado aqui a cada build.
    """
    source = item.get("source")
    if not source:
        return []
    raw = str(source).encode("utf-8")
    want = item.get("length")
    found, start = [], 0
    while True:
        i = data.find(raw, start)
        if i < 0:
            return found
        start = i + 1
        if i < 4:
            continue
        slot = _u32(data, i - 4)
        if not (len(raw) <= slot <= len(raw) + 8):
            continue
        if isinstance(want, int) and want > 0 and slot != want:
            continue
        if data[i + len(raw):i + slot].strip(b" ") != b"":
            continue
        found.append((i, slot))


def has_text_slot(data: bytes, text: str, limit: int = 4096) -> bool:
    """O arquivo ja tem `text` num slot u32+utf-8 (padding de espacos)?"""
    raw = str(text or "").encode("utf-8")
    if not raw or len(raw) > limit:
        return False
    start = 0
    while True:
        i = data.find(raw, start)
        if i < 0:
            return False
        start = i + 1
        if i < 4:
            continue
        slot = _u32(data, i - 4)
        if not (len(raw) <= slot <= limit):
            continue
        if data[i + len(raw):i + slot].strip(b" ") == b"":
            return True


def apply_labels(data: bytearray, values: list, all_matches: bool = False) -> dict:
    """Reescreve cada rotulo no mesmo numero de bytes (padding com espaco).

    `missed` e separado em duas causas: o texto de origem nao esta na cena
    (`not_found`, problema) e o texto de origem nao esta mas a TRADUCAO ja esta
    no slot (`already_translated`, build repetido sobre uma cena ja traduzida).
    """
    applied, overflow, missed, unchanged, already_translated = [], [], [], [], []
    for item in values:
        source = item.get("source") or ""
        translation = item.get("translation")
        if translation is None:
            continue
        if all_matches:
            slots = find_slots(bytes(data), item)
        else:
            slot = find_slot(bytes(data), item)
            slots = [slot] if slot else []
        if not slots:
            # Origem fora da cena mas traducao no lugar: nada a fazer, e nao e perda.
            if has_text_slot(bytes(data), str(translation)):
                already_translated.append({"id": item.get("id"), "source": source})
            else:
                missed.append({"id": item.get("id"), "source": source})
            continue
        payload = str(translation).encode("utf-8")
        for offset, length in slots:
            # Slot alinhado: o texto pode ocupar tambem o padding NUL do fim.
            size = length if len(payload) <= length else slot_capacity(bytes(data), offset, length)
            if len(payload) > size:
                overflow.append({"id": item.get("id"), "source": source, "slot": size, "bytes": len(payload)})
                break
            current = bytes(data[offset:offset + size])
            if current == payload + b" " * (size - len(payload)):
                unchanged.append({"id": item.get("id"), "source": source,
                                  "offset": offset, "slot": size})
                continue
            if size != length:
                struct.pack_into("<I", data, offset - 4, len(payload))
            data[offset:offset + size] = payload + b" " * (size - len(payload))
            applied.append({"id": item.get("id"), "source": source, "translation": str(translation),
                            "offset": offset, "slot": size})
    return {"applied": applied, "overflow": overflow, "missed": missed,
            "unchanged": unchanged, "already_translated": already_translated}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Extrai/reaplica rotulos e dicas de cena (u32+utf-8).")
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--table", default="")
    ap.add_argument("--values", default="")
    ap.add_argument("--report", default="")
    ap.add_argument("--emit-records", default="")
    ap.add_argument("--json", default="")
    ap.add_argument("--no-tips", action="store_true",
                    help="nao extrai as dicas de carregamento (prefixo 提示), so os rotulos de UI")
    ap.add_argument("--all-matches", action="store_true",
                    help="reaplica em TODAS as ocorrencias do texto de origem (offset re-derivado)")
    a = ap.parse_args(argv)

    table = a.table or os.path.basename(a.src)
    data = open(a.src, "rb").read()
    result = {"ok": True, "src": a.src, "out": a.out, "table": table,
              "bytes": len(data), "labels": 0, "tips": 0,
              "mode": "patch" if a.values else "extract"}

    if a.values:
        values = json.load(open(a.values, encoding="utf-8"))
        if isinstance(values, dict):
            values = values.get("values") or []
        buf = bytearray(data)
        outcome = apply_labels(buf, values, all_matches=a.all_matches)
        result.update({
            "applied": len(outcome["applied"]),
            "unchanged": len(outcome["unchanged"]),
            "appliedIds": [a["id"] for a in outcome["applied"]],
            "unchangedIds": [u["id"] for u in outcome["unchanged"]],
            "overflow": outcome["overflow"],
            "missed": outcome["missed"],
            "alreadyTranslated": outcome["already_translated"],
            "missedIds": [m["id"] for m in outcome["missed"]],
            # Offset final de cada rotulo aplicado/inalterado: o build grava isso de
            # volta no 03_translated, entao o `id` do jsonl deixa de envelhecer.
            "offsets": [{"source": it["source"], "id": it["id"], "offset": it["offset"]}
                        for it in outcome["applied"] + outcome["unchanged"]
                        if isinstance(it.get("offset"), int)],
            "size": len(buf),
            "sizePreserved": len(buf) == len(data),
            "md5": hashlib.md5(bytes(buf)).hexdigest(),
        })
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        with open(a.out, "wb") as fh:
            fh.write(bytes(buf))
        if a.emit_records:
            patched = bytes(buf)
            records = label_records(find_labels(patched), table, a.out)
            tips_out = [] if a.no_tips else find_tips(patched)
            if tips_out:
                records += tip_records(tips_out, table, a.out)
            os.makedirs(os.path.dirname(os.path.abspath(a.emit_records)), exist_ok=True)
            with open(a.emit_records, "w", encoding="utf-8") as fh:
                for rec in records:
                    fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            result["labels"] = len(records)
            result["tips"] = len(tips_out)
        if a.report:
            os.makedirs(os.path.dirname(os.path.abspath(a.report)), exist_ok=True)
            with open(a.report, "w", encoding="utf-8") as fh:
                json.dump(result, fh, indent=1, ensure_ascii=False)
        result["ok"] = not outcome["overflow"]
    else:
        labels = find_labels(data)
        records = label_records(labels, table, a.src)
        tips = [] if a.no_tips else find_tips(data)
        if tips:
            records += tip_records(tips, table, a.src)
        records.sort(key=lambda r: (r.get("data_off") or 0, r.get("kind") or ""))
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        with open(a.out, "w", encoding="utf-8") as fh:
            for rec in records:
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
        result["labels"] = len(records) - len(tips)
        result["tips"] = len(tips)
        result["samples"] = [rec["text"] for rec in records[:20]]
        if a.json:
            os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
            with open(a.json, "w", encoding="utf-8") as fh:
                json.dump(result, fh, indent=1, ensure_ascii=False)

    print(json.dumps({k: v for k, v in result.items() if k not in ("samples",)}, ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
