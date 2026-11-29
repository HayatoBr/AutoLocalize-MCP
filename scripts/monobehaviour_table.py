#!/usr/bin/env python3
"""Tabelas chave->idioma em MonoBehaviour (ex.: UITable) lidas de forma estruturada.

Diferente do TextAsset, a tabela de UI nao tem XML/CSV: e um blob serializado com
um cabecalho, um contador de linhas, cada linha {id, a, b, n_slots, slots...} e um
mapa slot->idioma no fim (ex.: Chinese (Simplified)/zh-CN, English/en, Japanese/ja).

Este modulo NAO depende de UnityPy: recebe os bytes crus do objeto e devolve
registros por campo, no mesmo contrato do textasset_structured.py:

  file, path_id, type=MonoBehaviour, table, format="monobehaviour-table",
  id, node, field, kind, lang, strlen, translatable, empty, text, slots, parallel

- id: chave da linha (ex.: "Adv/close")
- field: coluna de idioma escolhida (ex.: "ui_en")
- slots: todos os valores da linha, com o idioma de cada slot
- parallel: {codigo_idioma: texto} para pareamento primario/pivo

Tambem expoe `patch_table_values`, que reinjeta traducoes preservando o tamanho
exato do objeto (preenche com espacos), condicao para o writer do UnityPy nao
corromper os offsets do .assets.
"""

import re
import struct

ID_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_./ \-]{0,63}$")
LANG_CODE_RE = re.compile(r"^[a-z]{2,3}([-_][A-Za-z]{2,4})?$")
MAX_SLOTS = 12
MIN_ROWS = 2
MAX_ROWS = 20000
SCAN_LIMIT = 0x400


def _u32(buf, pos):
    if pos is None or pos < 0 or pos + 4 > len(buf):
        return None
    return struct.unpack_from("<I", buf, pos)[0]


def read_string(buf, pos, max_len=20000):
    """Le uma string length-prefixed (u32 + bytes + alinhamento 4)."""
    n = _u32(buf, pos)
    if n is None or n > max_len or pos + 4 + n > len(buf):
        return None, pos
    try:
        text = buf[pos + 4 : pos + 4 + n].decode("utf-8")
    except UnicodeDecodeError:
        return None, pos
    # Texto de UI pode trazer controles (ex.: marcacao interna do jogo); NUL nao.
    if "\x00" in text:
        return None, pos
    nxt = pos + 4 + n
    nxt += (-n) % 4
    return text, nxt


def parse_language_slots(buf, pos):
    """Mapa slot->idioma gravado depois das linhas: name, code, 8 bytes de flags."""
    count = _u32(buf, pos)
    if count is None or not (1 <= count <= MAX_SLOTS):
        return None, pos
    pos += 4
    slots = []
    for _ in range(count):
        name, pos = read_string(buf, pos, 64)
        code, pos = read_string(buf, pos, 32)
        if name is None or code is None or not LANG_CODE_RE.match(code):
            return None, pos
        if pos + 4 > len(buf):
            return None, pos
        pos += 4  # flag por idioma (ex.: habilitado/default), nao usado aqui
        slots.append({"index": len(slots), "code": code, "name": name})
    return slots, pos


def parse_keyed_table(buf, count_off):
    """Tenta ler a tabela com o contador em `count_off`. None = nao e tabela."""
    count = _u32(buf, count_off)
    if count is None or not (MIN_ROWS <= count <= MAX_ROWS):
        return None
    pos = count_off + 4
    rows = []
    for _ in range(count):
        ident, pos = read_string(buf, pos, 200)
        if ident is None or not ID_RE.match(ident):
            return None
        nvals = _u32(buf, pos + 8)
        if nvals is None or not (1 <= nvals <= MAX_SLOTS):
            return None
        pos += 12
        values = []
        for _ in range(nvals):
            value, pos = read_string(buf, pos, 20000)
            if value is None:
                return None
            values.append(value)
        if pos + 24 > len(buf):
            return None
        pos += 24
        rows.append({"id": ident, "values": values})
    slots, tail = parse_language_slots(buf, pos)
    if slots is None:
        return None
    if len(slots) != len(rows[0]["values"]):
        return None
    # Toda linha tem o mesmo numero de colunas (tabela regular) e ids unicos.
    width = len(slots)
    if any(len(r["values"]) != width for r in rows):
        return None
    if len({r["id"] for r in rows}) != len(rows):
        return None
    # Sobra pequena = flags do componente (nao faz parte da tabela).
    if len(buf) - tail > 4096:
        return None
    return {"count": len(rows), "rows": rows, "slots": slots, "offset": count_off, "end": tail}


def locate_tabular_tables(raw):
    """Varre o blob e devolve a primeira tabela chave->idioma valida encontrada."""
    if not raw or len(raw) < 128:
        return None
    limit = min(len(raw) - 128, SCAN_LIMIT)
    best = None
    for off in range(0x20, limit, 4):
        parsed = parse_keyed_table(raw, off)
        if parsed and (best is None or parsed["count"] > best["count"]):
            best = parsed
            if parsed["count"] >= MIN_ROWS:
                break
    return best


def slot_for_lang(slots, lang="en"):
    """Indice do slot cujo codigo casa com o idioma pedido ('en' casa 'en-US')."""
    want = str(lang or "").strip().lower()
    if not want:
        return 0
    for slot in slots:
        code = str(slot.get("code", "")).lower()
        if code == want or code.split("-")[0] == want.split("-")[0]:
            return slot["index"]
    return 0


def primary_slot(slots, selected):
    """Slot de origem preferencial: chines quando existe, senao o primeiro != selecionado."""
    for slot in slots:
        if slot["index"] != selected and str(slot.get("code", "")).lower().startswith("zh"):
            return slot["index"]
    for slot in slots:
        if slot["index"] != selected:
            return slot["index"]
    return selected


def looks_translatable(text):
    s = (text or "").strip()
    if len(s) < 2:
        return False
    if not re.search(r"[^\W\d_]", s, re.UNICODE):
        return False
    if re.fullmatch(r"[-\d.,%:/+ ]+", s):
        return False
    if s.lower() in ("true", "false", "null", "none"):
        return False
    return True


def records_from_table(table, parsed, *, asset_file="", path_id=None, lang="en", include_empty=False):
    """Uma linha -> um registro no idioma pedido, com os demais slots como pivô."""
    slots = parsed["slots"]
    selected = slot_for_lang(slots, lang)
    primary = primary_slot(slots, selected)
    records = []
    for row in parsed["rows"]:
        values = row["values"]
        text = values[selected] if selected < len(values) else ""
        text = (text or "").strip()
        if not text and not include_empty:
            continue
        code = str(slots[selected].get("code", "und"))
        slots_doc = [
            {"index": s["index"], "code": s["code"], "name": s["name"],
             "text": values[s["index"]] if s["index"] < len(values) else ""}
            for s in slots
        ]
        parallel = {s["code"]: s["text"] for s in slots_doc}
        primary_text = values[primary] if primary < len(values) else ""
        records.append({
            "file": asset_file,
            "path_id": path_id,
            "type": "MonoBehaviour",
            "table": table or "UITable",
            "format": "monobehaviour-table",
            "id": row["id"],
            "node": f"{table or 'UITable'}/{row['id']}",
            "field": f"ui_{code.split('-')[0].lower()}",
            "kind": "keyed-row",
            "lang": code.split("-")[0].lower(),
            "strlen": len(text.encode("utf-8", "replace")),
            "translatable": looks_translatable(text),
            "empty": text == "",
            "text": text,
            "slots": slots_doc,
            "parallel": parallel,
            "primaryLang": str(slots[primary].get("code", "")).split("-")[0].lower(),
            "primaryText": primary_text,
        })
    return records


def _encode_field(text):
    raw = str(text).encode("utf-8")
    out = struct.pack("<I", len(raw)) + raw
    out += b"\x00" * ((-len(raw)) % 4)
    return out


def patch_table_values(raw, replacements, lang="en"):
    """Reinjeta {id: traducao} no slot do idioma, mantendo o tamanho do objeto.

    Preenche a string com espacos ate o tamanho original: espaco no fim de um
    rotulo de UI e invisivel e nao muda o tamanho do objeto (writer seguro).
    Retorna (raw_novo, relatorio).
    """
    parsed = locate_tabular_tables(raw)
    if parsed is None:
        return raw, {"ok": False, "reason": "nao-e-tabela", "applied": [], "overflow": [], "missed": sorted(replacements)}
    slots = parsed["slots"]
    selected = slot_for_lang(slots, lang)
    count_off = parsed["offset"]
    head = bytearray(raw[: count_off + 4])
    pos = count_off + 4
    applied, overflow = [], []
    remaining = dict(replacements)
    for _ in range(parsed["count"]):
        start = pos
        ident, pos = read_string(raw, pos, 200)
        block = bytearray(raw[start:pos])  # id cru: prefixo + bytes + padding
        after_id = pos
        pos += 8  # dois inteiros de configuracao da linha
        nvals = _u32(raw, pos)
        block += raw[after_id : pos + 4]
        pos += 4
        for k in range(nvals):
            vstart = pos
            value, pos = read_string(raw, pos, 20000)
            if k == selected and ident in remaining:
                new = str(remaining.pop(ident) or "").strip()
                old_bytes = value.encode("utf-8")
                new_bytes = new.encode("utf-8")
                if len(new_bytes) > len(old_bytes):
                    overflow.append({"id": ident, "precisa": len(new_bytes), "cabe": len(old_bytes)})
                    block += raw[vstart:pos]
                    continue
                padded = new_bytes + b" " * (len(old_bytes) - len(new_bytes))
                block += struct.pack("<I", len(old_bytes)) + padded
                block += b"\x00" * ((-len(padded)) % 4)
                applied.append({"id": ident, "from": value, "to": new})
            else:
                block += raw[vstart:pos]
        block += raw[pos : pos + 24]
        pos += 24
        head += block
    head += raw[pos:]
    missed = sorted(remaining)
    report = {
        "ok": not overflow and not missed,
        "applied": applied,
        "overflow": overflow,
        "missed": missed,
        "size": len(raw),
        "sizeAfter": len(head),
        "unchangedSize": len(head) == len(raw),
    }
    return bytes(head), report
