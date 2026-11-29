#!/usr/bin/env python3
"""Leitura estruturada de TextAsset (XML/CSV/JSON) preservando campo e id.

O sweep de strings responde "que textos existem no binario"; esta leitura
responde "em que tabela, registro e campo cada texto vive". E o que permite
traduzir por campo (nome x descricao x detalhe) e reinjetar sem ambiguidade.

Contrato de cada registro JSONL:
  file, path_id, type=TextAsset, table, format,
  id, node, field, kind, lang, strlen, translatable, text

- table: m_Name do TextAsset (ex.: "equipment_en")
- id: atributo de identidade mais proximo (id/key) ou None
- node: caminho estrutural estavel (ex.: equipment/weapon[10113]/skill[3])
- field: nome do atributo (kind="attr"), tag do no (kind="text"),
         coluna do CSV (kind="cell") ou chave do JSON (kind="value")
- translatable: heuristica para o passo de traducao (numeros/ids ficam fora)

Nao depende de UnityPy: recebe o texto ja decodificado.
"""
import codecs
import csv
import io
import json
import re
import xml.etree.ElementTree as ET

ID_ATTRS = ("id", "key")
MAX_TEXTASSET_CHARS = 8 * 1024 * 1024


def sanitize_text(value) -> str:
    """Remove surrogates (UnityPy decodifica com surrogateescape) para JSON/UTF-8."""
    s = str(value if value is not None else "")
    if any(0xD800 <= ord(ch) <= 0xDFFF for ch in s):
        s = s.encode("utf-8", "replace").decode("utf-8", "replace")
    return s


def decode_bytes(data: bytes) -> str:
    """Decodifica UTF-8/UTF-16 com BOM, com fallback latin-1 (nunca perde byte)."""
    if not data:
        return ""
    if data.startswith(codecs.BOM_UTF8):
        return data[len(codecs.BOM_UTF8):].decode("utf-8", "replace")
    if data.startswith(codecs.BOM_UTF16_LE) or data.startswith(codecs.BOM_UTF16_BE):
        return data.decode("utf-16", "replace")
    if len(data) >= 4 and data[1:2] == b"\x00" and data[3:4] == b"\x00":
        return data.decode("utf-16-le", "replace")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        return data.decode("latin-1")


def sniff_format(text: str) -> str:
    """Detecta xml/json/csv/text sem confiar na extensao do asset."""
    s = (text or "").lstrip("\ufeff \t\r\n")
    if not s:
        return "text"
    if s.startswith("<"):
        return "xml"
    if s[:1] in "{[":
        try:
            json.loads(s)
            return "json"
        except ValueError:
            pass
    lines = [l for l in s.splitlines() if l.strip()][:5]
    if len(lines) >= 2:
        for delim in ("\t", ",", ";"):
            counts = [l.count(delim) for l in lines]
            if counts[0] >= 1 and len(set(counts)) == 1:
                return "csv"
    return "text"


def detect_lang(text: str) -> str:
    if re.search(r"[\u0400-\u04FF]", text):
        return "ru"
    if re.search(r"[\u3040-\u30FF]", text):
        return "ja"
    if re.search(r"[\u4E00-\u9FFF]", text):
        return "zh"
    if re.search(r"[¡¿ñÑ]", text):
        return "es"
    return "en"


def looks_translatable(text: str) -> bool:
    """Texto que vale mandar ao tradutor (exclui numeros, ids, booleanos)."""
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


def is_probably_binary(text: str) -> bool:
    """TextAsset binario (ex.: dados de fonte) nao e tabela traduzivel."""
    sample = (text or "")[:4000]
    if not sample:
        return False

    def printable(ch):
        if ch in "\n\r\t":
            return True
        code = ord(ch)
        if 0xD800 <= code <= 0xDFFF:
            return False
        return code >= 32

    return sum(1 for ch in sample if printable(ch)) / len(sample) < 0.85


def _record(ctx, ident, node, field, kind, text):
    text = sanitize_text(text).strip()
    return {
        "file": ctx["asset_file"],
        "path_id": ctx["path_id"],
        "type": "TextAsset",
        "table": ctx["table"],
        "format": ctx["format"],
        "id": str(ident) if ident not in (None, "") else "",
        "node": node,
        "field": field,
        "kind": kind,
        "lang": detect_lang(text),
        "strlen": len(text.encode("utf-8", "replace")),
        "translatable": looks_translatable(text),
        "empty": text == "",
        "text": text,
    }


def _xml_records(text, ctx, include_empty=True):
    root = ET.fromstring(text)
    recs = []
    root_name = root.tag

    def walk(elem, path, ident):
        local = elem.attrib.get("id") or elem.attrib.get("key") or ident
        for attr, value in elem.attrib.items():
            if attr.lower() in ID_ATTRS:
                continue
            clean = (value or "").strip()
            if clean or include_empty:
                recs.append(_record(ctx, local, path, attr, "attr", clean))
        own_text = (elem.text or "").strip()
        if own_text:
            recs.append(_record(ctx, local, path, elem.tag, "text", own_text))
        counts = {}
        total = {}
        for child in elem:
            total[child.tag] = total.get(child.tag, 0) + 1
        for child in elem:
            counts[child.tag] = counts.get(child.tag, 0) + 1
            cid = child.attrib.get("id") or child.attrib.get("key")
            if cid:
                part = f"{child.tag}[{cid}]"
            elif total[child.tag] > 1:
                part = f"{child.tag}[{counts[child.tag]}]"
            else:
                part = child.tag
            walk(child, f"{path}/{part}", local)

    walk(root, root_name, None)
    return recs


def _scalar_text(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        return repr(value)
    return str(value)


def _json_records(text, ctx):
    data = json.loads(text)
    recs = []

    def walk(value, node, field, ident):
        if isinstance(value, dict):
            local = value.get("id", value.get("key", ident))
            for key, child in value.items():
                if str(key).lower() in ID_ATTRS:
                    continue
                walk(child, f"{node}.{key}" if node else str(key), str(key), local)
        elif isinstance(value, list):
            for i, child in enumerate(value):
                walk(child, f"{node}[{i}]", field, ident)
        else:
            plain = _scalar_text(value).strip()
            if plain:
                recs.append(_record(ctx, ident, node, field or "value", "value", plain))

    walk(data, "", "value", None)
    return recs


def _csv_rows(text):
    lines = [l for l in text.splitlines() if l.strip()]
    if not lines:
        return None, []
    delim = "\t"
    if "," in lines[0] and lines[0].count(",") >= lines[0].count("\t"):
        delim = ","
    elif ";" in lines[0] and lines[0].count(";") > lines[0].count("\t"):
        delim = ";"
    return delim, list(csv.reader(io.StringIO(text), delimiter=delim))


def _csv_records(text, ctx):
    delim, rows = _csv_rows(text)
    rows = [r for r in rows if any(c.strip() for c in r)]
    if not rows:
        return []
    width = max(len(r) for r in rows)
    first = [c.strip() for c in rows[0]]
    header_like = (
        len(rows) > 1
        and len(first) == width
        and len(set(first)) == len(first)
        and all(re.fullmatch(r"[A-Za-z_][\w .-]*", c or "") for c in first)
    )
    header = first if header_like else [f"col{i + 1}" for i in range(width)]
    body = rows[1:] if header_like else rows
    id_idx = next((i for i, h in enumerate(header) if h.lower() in ID_ATTRS), None)
    recs = []
    for row_no, row in enumerate(body, 1):
        ident = row[id_idx].strip() if id_idx is not None and id_idx < len(row) else ""
        node = f"row[{ident or row_no}]"
        for col, cell in enumerate(row):
            if col == id_idx:
                continue
            clean = (cell or "").strip()
            if clean:
                recs.append(_record(ctx, ident, node, header[col] if col < len(header) else f"col{col + 1}", "cell", clean))
    return recs


def build_records(text, *, table="", asset_file="", path_id=None, include_empty=True):
    """Le um TextAsset e devolve registros por campo. Texto puro vira 1 registro."""
    if text is None:
        return []
    text = sanitize_text(text)
    fmt = sniff_format(text)
    ctx = {"asset_file": asset_file, "path_id": path_id, "table": table or "", "format": fmt}
    if fmt == "xml":
        return _xml_records(text, ctx, include_empty=include_empty)
    if fmt == "json":
        return _json_records(text, ctx)
    if fmt == "csv":
        return _csv_records(text, ctx)
    clean = text[:MAX_TEXTASSET_CHARS].strip("\x00").strip()
    if not clean or is_probably_binary(clean):
        return []
    return [_record(ctx, None, table or "text", "text", "text", clean)]
