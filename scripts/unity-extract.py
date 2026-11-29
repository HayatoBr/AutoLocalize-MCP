#!/usr/bin/env python3
"""Extrai strings localizaveis de arquivos .assets Unity.

TextAsset (XML/CSV/JSON) e lido de forma ESTRUTURADA: um registro por campo,
com table, id, node e field — sem varrer o blob inteiro e sem perder o vinculo
entre texto e registro. MonoBehaviour com tabela chave->idioma (UITable) tambem
sai estruturado (table, id, field=ui_<lang>, slots por idioma). Outros tipos
seguem o raw sweep por objeto.

Uso: tools/env/Scripts/python.exe scripts/unity-extract.py <arquivo.assets> <saida.jsonl> [--ui-lang en]
Saida JSONL por linha: {file, path_id, type, data_off, strlen, lang, text}
TextAsset: {file, path_id, type, table, format, id, node, field, kind,
            lang, strlen, translatable, empty, text}
MonoBehaviour tabular: idem + {slots, parallel, primaryText} (format=monobehaviour-table)
Funciona mesmo com typetree stripped (ex: Gedonia / Unity 2019.4).

Cobertura total (licoes do Gedonia):
- Mantem single-words de UI ("Options", "Quit") salvo se identificador tecnico.
- Segunda passada UTF-16LE (strings .NET/managed).
- lang: en/ru/zh/ja/es (o passo de traducao filtra por lang — classificar
  errado = texto perdido).
"""
import json
import os
import re
import struct
import sys

import UnityPy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from textasset_structured import build_records, decode_bytes  # noqa: E402
from monobehaviour_table import locate_tabular_tables, records_from_table  # noqa: E402
from photo_option_lists import list_records as photo_option_records  # noqa: E402
# Filtros compartilhados (mesmo criterio em unity-extract-all/unity-scene-labels).
from unity_text_filters import (  # noqa: E402,F401  (reexportados para quem importa este script)
    EXT_RE, TECHNICAL_RE, is_technical, keep, lang_of, looks_like_text,
)

# Idioma exibido no jogo (slot cuja traducao interessa); os demais viram pivo.
UI_LANG = "en"

def monobehaviour_records(obj, assets_path, ui_lang=None):
    """MonoBehaviour tabular (UITable) -> registros por id/campo. None = nao e tabela."""
    try:
        raw = obj.get_raw_data()
    except Exception:
        return None
    parsed = locate_tabular_tables(raw)
    if parsed is None:
        # Nao e tabela chave->idioma: pode ser lista de opcoes (Modo Foto:
        # poses/dancas/musicas), que tambem sai estruturada por offset.
        try:
            list_name = str(getattr(obj.read(), "m_Name", "") or "") or "PhotoMode"
        except Exception:
            list_name = "PhotoMode"
        return photo_option_records(
            raw, list_name, source_file=assets_path, path_id=obj.path_id
        ) or None
    try:
        name = str(getattr(obj.read(), "m_Name", "") or "") or "UITable"
    except Exception:
        name = "UITable"
    return records_from_table(
        name, parsed, asset_file=assets_path, path_id=obj.path_id, lang=ui_lang or UI_LANG
    )


def structured_records(obj, assets_path, ui_lang=None):
    """TextAsset/MonoBehaviour-tabular -> registros por campo. None = cai no sweep."""
    if obj.type.name == "MonoBehaviour":
        return monobehaviour_records(obj, assets_path, ui_lang)
    if obj.type.name != "TextAsset":
        return None
    try:
        data = obj.read()
        script = getattr(data, "m_Script", None)
        if isinstance(script, (bytes, bytearray)):
            script = decode_bytes(bytes(script))
        if script is None:
            return None
        name = str(getattr(data, "m_Name", "") or os.path.splitext(os.path.basename(assets_path))[0])
        return build_records(
            str(script).rstrip("\x00"),
            table=name,
            asset_file=assets_path,
            path_id=obj.path_id,
        )
    except Exception:
        return None


def sweep_utf8(raw: bytes):
    """Gera (pos, text) das strings length-prefixed UTF-8 (u32 LE + pad 4)."""
    pos, L = 0, len(raw)
    while pos + 4 <= L:
        (ln,) = struct.unpack_from("<I", raw, pos)
        if 4 <= ln <= 2000 and pos + 4 + ln <= L:
            s = raw[pos + 4 : pos + 4 + ln]
            nxt = pos + 4 + ln
            nxt += (4 - nxt % 4) % 4
            if looks_like_text(s):
                yield pos + 4, s.decode("utf-8")
            pos = nxt if nxt > pos else pos + 1
        else:
            pos += 1


def sweep_utf16le(raw: bytes):
    """Gera (pos, text) de runs UTF-16LE legiveis (>=4 chars, sem nul duplo)."""
    # run de pares [char-ascii][0x00]; exige letra a cada ~par e fim alinhado
    for m in re.finditer(rb"(?:[\x20-\x7e\xc0-\xff]\x00){4,200}", bytes(raw)):
        chunk = m.group(0)
        if len(chunk) < 8 or len(chunk) % 2:
            continue
        try:
            t = chunk.decode("utf-16-le")
        except UnicodeDecodeError:
            continue
        if not t.strip():
            continue
        if sum(1 for c in t if c.isalpha()) < 3:
            continue
        yield m.start(), t.strip()


def serialized_file(env):
    """SerializedFile do env (bundles trazem mais de um arquivo, nem todos com objects)."""
    return next((x for x in env.files.values() if hasattr(x, "objects")), None)


def extract(assets_path: str, out_path: str, ui_lang: str = None) -> dict:
    env = UnityPy.load(assets_path)
    sf = serialized_file(env)
    if sf is None:
        raise ValueError(f"sem SerializedFile em {assets_path}")
    n_obj = 0
    n_str = 0
    seen_texts = set()
    with open(out_path, "w", encoding="utf-8") as f:
        for obj in sf.objects.values():
            n_obj += 1
            if obj.type.name in ("TextAsset", "MonoBehaviour"):
                recs = structured_records(obj, assets_path, ui_lang)
                if recs is not None:
                    for rec in recs:
                        f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                        n_str += 1
                    continue
            try:
                raw = obj.get_raw_data()
            except Exception:
                continue
            for pos, t in sweep_utf8(raw):
                if keep(t) and t not in seen_texts:
                    seen_texts.add(t)
                    f.write(json.dumps({
                        "file": assets_path,
                        "path_id": obj.path_id,
                        "type": obj.type.name,
                        "data_off": pos,
                        "strlen": len(t.encode("utf-8")),
                        "lang": lang_of(t),
                        "text": t,
                    }, ensure_ascii=False) + "\n")
                    n_str += 1
            for pos, t in sweep_utf16le(raw):
                if keep(t) and t not in seen_texts:
                    seen_texts.add(t)
                    f.write(json.dumps({
                        "file": assets_path,
                        "path_id": obj.path_id,
                        "type": obj.type.name,
                        "data_off": pos,
                        "strlen": len(t),
                        "encoding": "utf-16le",
                        "lang": lang_of(t),
                        "text": t,
                    }, ensure_ascii=False) + "\n")
                    n_str += 1
    return {"objects": n_obj, "strings": n_str, "unique": len(seen_texts)}


if __name__ == "__main__":
    args = sys.argv[1:]
    slug = ""
    if "--project-slug" in args:
        i = args.index("--project-slug")
        slug = args[i + 1] if i + 1 < len(args) else ""
        del args[i:i + 2]
    if "--ui-lang" in args:
        i = args.index("--ui-lang")
        UI_LANG = args[i + 1] if i + 1 < len(args) else "en"
        del args[i:i + 2]
    if not args:
        print("Uso: unity-extract.py <arquivo.assets> [saida.jsonl] [--project-slug S]", file=sys.stderr)
        sys.exit(1)
    src = args[0]
    dst = args[1] if len(args) > 1 else ""
    if not dst:
        if not slug:
            print("informe a saida .jsonl ou --project-slug", file=sys.stderr)
            sys.exit(1)
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import project_paths as pp  # noqa: E402
        dst = os.path.join(pp.project_paths(slug)["extracted"], os.path.splitext(os.path.basename(src))[0] + ".jsonl")
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    stats = extract(src, dst, UI_LANG)
    print(f"OK objects={stats['objects']} strings={stats['strings']}")
