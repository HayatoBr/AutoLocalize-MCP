#!/usr/bin/env python3
"""Descoberta de superficies de texto: TextAsset (XML/CSV/JSON) + tabelas MonoBehaviour.

Enumera, nos assets do jogo, cada tabela que contem texto e classifica:

  kind        textasset | monobehaviour-table
  format      xml | json | csv | text | monobehaviour-table | raw
  lang        idioma do conteudo (en/zh/ja/es/ru...) ou detectado pelo sufixo
  base        nome sem sufixo de idioma (equipment_en -> equipment)
  role        pivot (idioma ativo do jogo) | primary (origem) | solo
  path_id     id do objeto dentro do .assets
  bytes       tamanho do texto/tabela
  records     linhas/registros extraidos (opcional: --no-records)

O mapa gerado (`textSurfaces`) e o que permite parear `equipment` (zh) com
`equipment_en` (pivo) e decidir onde a UI vive (tabela textual x textura).

Uso:
  tools/env/Scripts/python.exe scripts/unity-locate-surfaces.py <gameDir> \
      --json projects/<slug>/01_extracted/text_surfaces.json --ui-lang en
  ... --only resources.assets --no-records
  ... --include-levels            (varre level* tambem; padrao: so dados globais)
"""

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timezone

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)

from textasset_structured import build_records, decode_bytes, detect_lang, sanitize_text, sniff_format  # noqa: E402
from monobehaviour_table import records_from_table, locate_tabular_tables, slot_for_lang  # noqa: E402

try:
    import UnityPy
except Exception as exc:  # pragma: no cover - depende do venv do projeto
    print(f"ERRO: UnityPy indisponivel ({exc})", file=sys.stderr)
    raise SystemExit(2)

LANG_SUFFIX_RE = re.compile(r"_(en|ja|zh|cn|kr|ko|ru|es|pt|fr|de|it|tr|pl)$", re.I)
LANG_ALIASES = {"cn": "zh", "kr": "ko", "ko": "ko", "jp": "ja"}
DATA_FILE_RE = re.compile(r"(\.(assets|resource|bundle)$)|(^|/)(globalgamemanagers|resources\.assets)$", re.I)
LEVEL_RE = re.compile(r"(^|/)level\d+$", re.I)
MAX_SAMPLE = 220


def now_iso():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def norm_lang(code):
    code = str(code or "").strip().lower()
    if not code:
        return ""
    code = code.split("-")[0].split("_")[0]
    return LANG_ALIASES.get(code, code)


def split_name(name):
    """equipment_en -> ('equipment', 'en'); Dialog -> ('Dialog', '')."""
    m = LANG_SUFFIX_RE.search(name or "")
    if not m:
        return name or "", ""
    return name[: -len(m.group(0))], norm_lang(m.group(1))


def discover_files(game_dir, only, include_levels):
    if only:
        out = []
        for item in only:
            p = item if os.path.isabs(item) else os.path.join(game_dir, item)
            if os.path.isfile(p):
                out.append(p)
            else:
                out.extend(
                    os.path.join(root, f)
                    for root, _dirs, files in os.walk(game_dir)
                    for f in files
                    if os.path.basename(f) == os.path.basename(item)
                )
        return sorted(set(out))
    out = []
    for root, _dirs, files in os.walk(game_dir):
        for f in files:
            p = os.path.join(root, f)
            if LEVEL_RE.search(p.replace("\\", "/")) and not include_levels:
                continue
            if DATA_FILE_RE.search(p.replace("\\", "/")):
                out.append(p)
    out = sorted(set(out))
    # Jogos Unity costumam trazer builds auxiliares (GameServer_Data, ZoneServer_Data...).
    # Fica com a pasta *_Data do jogo (a maior), senao a varredura pega lixo de servidor.
    groups = {}
    for p in out:
        rel = os.path.relpath(p, game_dir)
        top = rel.split(os.sep)[0]
        groups.setdefault(top, []).append(p)
    data_groups = {k: v for k, v in groups.items() if k.lower().endswith("_data")}
    if len(data_groups) > 1:
        def weight(item):
            return sum(os.path.getsize(x) for x in item[1] if os.path.exists(x))
        best = max(data_groups.items(), key=weight)[0]
        out = [p for p in out if os.path.relpath(p, game_dir).split(os.sep)[0] in (best, *[k for k in groups if not k.lower().endswith("_data")])]
    return sorted(out)


def textasset_surface(obj, data, text, assets_file, want_records):
    name = str(getattr(data, "m_Name", "") or "")
    if not name:
        return None, None
    body = sanitize_text(str(text or "")).rstrip("\x00")
    base, suffix_lang = split_name(name)
    lang = suffix_lang or detect_lang(body[:4000])
    surface = {
        "kind": "textasset",
        "table": name,
        "base": base,
        "path_id": obj.path_id,
        "file": assets_file,
        "format": sniff_format(body),
        "lang": lang,
        "role": "pivot" if suffix_lang else "primary",
        "suffixLang": suffix_lang,
        "bytes": len(body.encode("utf-8", "replace")),
        "chars": len(body),
        "sample": body.strip()[:MAX_SAMPLE],
    }
    records = None
    if want_records:
        records = build_records(body, table=name, asset_file=assets_file, path_id=obj.path_id, include_empty=False)
        surface["records"] = len(records)
        surface["translatable"] = sum(1 for r in records if r.get("translatable"))
        surface["fields"] = sorted({r.get("field") for r in records if r.get("field")})[:40]
    return surface, records


def monobehaviour_name(obj):
    try:
        return str(getattr(obj.read(), "m_Name", "") or "") or "UITable"
    except Exception:
        return "UITable"


def monobehaviour_surface(obj, raw, assets_file, ui_lang, want_records):
    parsed = locate_tabular_tables(raw)
    if parsed is None:
        return None, None
    name = monobehaviour_name(obj)
    selected = slot_for_lang(parsed["slots"], ui_lang)
    surface = {
        "kind": "monobehaviour-table",
        "table": name,
        "base": name,
        "path_id": obj.path_id,
        "file": assets_file,
        "format": "monobehaviour-table",
        "lang": str(parsed["slots"][selected].get("code", "")).split("-")[0].lower(),
        "role": "pivot",
        "bytes": len(raw),
        "chars": len(raw),
        "rows": parsed["count"],
        "slots": parsed["slots"],
        "activeSlot": selected,
        "sample": (parsed["rows"][0]["values"][selected] if parsed["rows"] else "")[:MAX_SAMPLE],
    }
    records = None
    if want_records:
        records = records_from_table(name, parsed, asset_file=assets_file, path_id=obj.path_id, lang=ui_lang)
        surface["records"] = len(records)
        surface["translatable"] = sum(1 for r in records if r.get("translatable"))
        surface["fields"] = sorted({r.get("field") for r in records if r.get("field")})
    return surface, records


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("game_dir")
    ap.add_argument("--json", default="")
    ap.add_argument("--only", action="append", default=[], help="arquivo .assets especifico (nome ou caminho)")
    ap.add_argument("--include-levels", action="store_true")
    ap.add_argument("--ui-lang", default="en", help="idioma ativo do jogo (slot exibido)")
    ap.add_argument("--no-records", action="store_true", help="nao conta registros (rapido)")
    ap.add_argument("--max-assets", type=int, default=0)
    a = ap.parse_args()

    game_dir = os.path.abspath(a.game_dir)
    if not os.path.isdir(game_dir):
        print(f"ERRO: pasta do jogo nao encontrada: {game_dir}", file=sys.stderr)
        raise SystemExit(2)
    files = discover_files(game_dir, a.only, a.include_levels)
    if a.max_assets:
        files = files[: a.max_assets]
    want_records = not a.no_records
    t0 = time.time()

    surfaces, tables, records_out = [], {}, []
    per_file = []
    errors = []
    for assets_file in files:
        try:
            env = UnityPy.load(assets_file)
            sf = next((x for x in env.files.values() if hasattr(x, "objects")), None)
            if sf is None:
                raise ValueError("sem SerializedFile")
        except Exception as exc:
            errors.append({"file": assets_file, "error": str(exc)[:200]})
            continue
        file_surfaces = 0
        for obj in sf.objects.values():
            try:
                if obj.type.name == "TextAsset":
                    data = obj.read()
                    script = getattr(data, "m_Script", None)
                    if isinstance(script, (bytes, bytearray)):
                        script = decode_bytes(bytes(script))
                    if script is None:
                        continue
                    surface, recs = textasset_surface(obj, data, script, assets_file, want_records)
                elif obj.type.name == "MonoBehaviour":
                    surface, recs = monobehaviour_surface(obj, obj.get_raw_data(), assets_file, a.ui_lang, want_records)
                else:
                    continue
            except Exception as exc:
                errors.append({"file": assets_file, "path_id": obj.path_id, "error": str(exc)[:200]})
                continue
            if not surface:
                continue
            file_surfaces += 1
            surfaces.append(surface)
            if recs:
                records_out.extend(recs)
            group = tables.setdefault(surface["base"], {"base": surface["base"], "surfaces": []})
            group["surfaces"].append({
                "table": surface["table"], "kind": surface["kind"], "format": surface["format"],
                "lang": surface["lang"], "role": surface["role"], "path_id": surface["path_id"],
                "records": surface.get("records"),
            })
        per_file.append({
            "file": assets_file,
            "relative": os.path.relpath(assets_file, game_dir).replace("\\", "/"),
            "bytes": os.path.getsize(assets_file) if os.path.exists(assets_file) else 0,
            "surfaces": file_surfaces,
        })

    for base, group in tables.items():
        group["pivot"] = next((s for s in group["surfaces"] if s["role"] == "pivot" and s["lang"] == norm_lang(a.ui_lang)), None)
        if group["pivot"] is None:
            group["pivot"] = next((s for s in group["surfaces"] if s["role"] == "pivot"), None)
        group["primary"] = next((s for s in group["surfaces"] if s is not group["pivot"]), None)
        group["parallel"] = bool(group["primary"] and group["pivot"] and group["primary"]["lang"] != group["pivot"]["lang"])

    mono = [s for s in surfaces if s["kind"] == "monobehaviour-table"]
    textassets = [s for s in surfaces if s["kind"] == "textasset"]
    ui_records = sum(s.get("records") or 0 for s in mono)
    payload = {
        "ok": True,
        "generatedAt": now_iso(),
        "gameDir": game_dir,
        "activeLang": norm_lang(a.ui_lang),
        "scannedFiles": len(files),
        "seconds": round(time.time() - t0, 1),
        "counts": {
            "surfaces": len(surfaces),
            "textAssets": len(textassets),
            "monobehaviourTables": len(mono),
            "records": sum(s.get("records") or 0 for s in surfaces),
            "uiRecords": ui_records,
            "parallelGroups": sum(1 for g in tables.values() if g["parallel"]),
        },
        "ui": {
            "textual": bool(mono) or any("keys" in (s.get("fields") or []) for s in textassets),
            "tables": len(mono),
            "records": ui_records,
            "slots": mono[0]["slots"] if mono else [],
            "pathIds": [s["path_id"] for s in mono],
        },
        "tables": sorted(tables.values(), key=lambda g: g["base"].lower()),
        "surfaces": surfaces,
        "files": per_file,
        "errors": errors[:20],
    }
    if a.json:
        os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=1)
        payload["json"] = a.json
    if want_records:
        out_records = (a.json + ".records.jsonl") if a.json else ""
        if out_records:
            with open(out_records, "w", encoding="utf-8") as fh:
                for rec in records_out:
                    fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            payload["recordsFile"] = out_records
    print(json.dumps({k: payload[k] for k in ("ok", "scannedFiles", "counts", "ui", "seconds", "json", "recordsFile") if k in payload}, ensure_ascii=False))


if __name__ == "__main__":
    main()
