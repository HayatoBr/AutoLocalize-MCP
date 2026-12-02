#!/usr/bin/env python3
"""Reinjecao Unity nativa: TextAsset (XML) + tabelas MonoBehaviour (UITable).

Regra de ouro (validada no Bloody Spell): o writer do UnityPy corrompe o .assets
quando um objeto muda de tamanho, porque os offsets do arquivo deixam de casar.
Por isso toda escrita aqui preserva o tamanho EXATO do objeto:

- TextAsset: o XML e compactado (sem whitespace entre tags), validado e
  preenchido com espacos ate o tamanho original do m_Script (espaco depois do
  root e XML valido).
- MonoBehaviour tabular: cada traducao substitui o slot do idioma e e preenchida
  com espacos ate o tamanho original da string (espaco no fim de rotulo de UI e
  invisivel). Se nao couber, a linha fica intacta e entra no relatorio.

Uso:
  tools/env/Scripts/python.exe scripts/unity-textasset-patch.py \
      --src <original.assets> --out <patched.assets> \
      --tables-dir projects/<slug>/03_translated/tables \
      --values <values.json> --ui-lang en --report <report.json>

values.json: [{"table": "equipment_en", "id": "10113", "field": "name", "translation": "..."}]
(para tabelas MonoBehaviour: {"table": "UITable", "id": "Adv/close", "translation": "Fechar"})
(lista de opcoes, ex. Modo Foto: kind=photo-option, id="<path_id>:0x<offset>")

Sem UnityPy o modulo continua importavel: `compact_xml` e `patch_textasset_bytes`
sao puros e usados nos testes.
"""

import argparse
import json
import os
import re
import shutil
import struct
import sys
from xml.etree import ElementTree

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)

from monobehaviour_table import locate_tabular_tables, patch_table_values  # noqa: E402
from photo_option_lists import list_records as photo_option_records  # noqa: E402
from photo_option_lists import patch_lists as patch_option_lists  # noqa: E402


def compact_xml(xml_text):
    """XML sem whitespace entre tags; None se o XML estiver quebrado."""
    s = re.sub(r">\s+<", "><", str(xml_text or "").strip())
    s = re.sub(r"\s*/>", "/>", s)
    try:
        ElementTree.fromstring(s)
    except Exception:
        return None
    return s.encode("utf-8")


def textasset_layout(raw):
    """(name, offset_do_campo, tamanho_do_campo) do m_Script do TextAsset."""
    if len(raw) < 12:
        return "", 0, 0
    name_len = struct.unpack_from("<I", raw, 0)[0]
    if name_len > len(raw) - 8:
        return "", 0, 0
    name = bytes(raw[4 : 4 + name_len]).decode("utf-8", "replace")
    sp = 4 + name_len + ((4 - name_len % 4) % 4)
    if sp + 4 > len(raw):
        return name, 0, 0
    (slen,) = struct.unpack_from("<I", raw, sp)
    return name, sp, slen


def patch_textasset_bytes(raw, new_text):
    """Troca o m_Script preservando o tamanho. (bytes_novos, relatorio)."""
    raw = bytes(raw)
    name, sp, slen = textasset_layout(raw)
    payload = new_text.encode("utf-8") if isinstance(new_text, str) else bytes(new_text)
    if sp == 0 or slen == 0:
        return raw, {"ok": False, "reason": "layout-invalido", "table": name}
    if len(payload) > slen:
        return raw, {"ok": False, "reason": "nao-cabe", "table": name, "precisa": len(payload), "cabe": slen}
    field = struct.pack("<I", slen) + payload + b" " * (slen - len(payload))
    field += b"\x00" * ((-len(field)) % 4)
    old_end = sp + 4 + slen
    old_end += ((-(old_end)) % 4)
    # o padding do campo antigo ja esta em old_end; o novo tem o mesmo tamanho
    if old_end > len(raw):
        return raw, {"ok": False, "reason": "layout-invalido", "table": name}
    out = raw[:sp] + field + raw[old_end:]
    if len(out) != len(raw):
        return raw, {"ok": False, "reason": "tamanho-diverge", "table": name, "antes": len(raw), "depois": len(out)}
    return out, {"ok": True, "table": name, "slen": slen, "usado": len(payload)}


def load_values(path):
    if not path:
        return []
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    rows = doc if isinstance(doc, list) else (doc.get("values") or doc.get("translations") or [])
    return [r for r in rows if isinstance(r, dict) and r.get("table") and r.get("translation") is not None]


def group_values(values, ui_lang="en"):
    """Separa TextAsset, tabela tabular (UITable) e lista de opcoes (photo-option)."""
    flat, tabular, options = {}, {}, {}
    for row in values:
        table = str(row["table"])
        field = str(row.get("field") or "")
        ident = str(row.get("id") or "")
        kind = str(row.get("kind") or "")
        if kind == "photo-option":
            options.setdefault(table, {})[ident] = row["translation"]
        elif kind in ("keyed-row", "photo-mode-label") or (not field and ident):
            tabular.setdefault(table, {})[ident] = row["translation"]
        else:
            flat.setdefault(table, {})[(ident, field)] = (row["translation"], field)
    return flat, tabular, options


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--tables-dir", default="")
    ap.add_argument("--values", default="")
    ap.add_argument("--ui-lang", default="en")
    ap.add_argument("--report", default="")
    ap.add_argument("--emit-records", default="", help="JSONL dos registros do pacote final (manifesto)")
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--no-verify", action="store_true")
    a = ap.parse_args()

    try:
        import UnityPy
    except Exception as exc:
        print(f"ERRO: UnityPy indisponivel ({exc})", file=sys.stderr)
        raise SystemExit(2)

    values = load_values(a.values)
    flat, tabular, options = group_values(values, a.ui_lang)
    option_rows = {k: v for t in options.values() for k, v in t.items()}
    options_done = set()
    # Opcoes que mudaram de offset porque a lista foi reescrita em sequencia
    # (reflow): id antigo -> id novo, para a auditoria achar o texto novo.
    option_reloc = {}
    report = {
        "ok": True,
        "src": a.src,
        "out": a.out,
        "dry": a.dry,
        "textAssets": {"patched": [], "missingTable": [], "overflow": [], "empty": []},
        "tables": {"patched": [], "skipped": [], "overflow": [], "missed": []},
        "options": {"patched": [], "overflow": [], "missed": []},
        "injected": [],
        "values": len(values),
    }

    env = UnityPy.load(a.src)
    files = [x for x in env.files.values() if hasattr(x, "objects")]
    if not files:
        print("ERRO: .assets sem SerializedFile", file=sys.stderr)
        raise SystemExit(2)
    sf = files[0]
    tables_dir = a.tables_dir or ""
    for obj in list(sf.objects.values()):
        if obj.type.name == "TextAsset":
            try:
                data = obj.read()
            except Exception:
                report["textAssets"]["empty"].append({"path_id": obj.path_id, "reason": "ilegivel"})
                continue
            name = str(getattr(data, "m_Name", "") or "")
            xml_path = os.path.join(tables_dir, f"{name}.xml") if tables_dir else ""
            if not xml_path or not os.path.exists(xml_path):
                if flat.get(name):
                    report["textAssets"]["missingTable"].append({"table": name, "values": len(flat[name])})
                continue
            try:
                with open(xml_path, encoding="utf-8") as fh:
                    payload = compact_xml(fh.read())
            except Exception as exc:
                report["textAssets"]["empty"].append({"table": name, "reason": f"xml-invalido: {exc}"})
                continue
            if payload is None:
                report["textAssets"]["empty"].append({"table": name, "reason": "xml-invalido"})
                continue
            new_raw, info = patch_textasset_bytes(obj.get_raw_data(), payload)
            if not info.get("ok"):
                report["textAssets"]["overflow"].append(info)
                continue
            obj.set_raw_data(new_raw)
            report["textAssets"]["patched"].append({"table": name, "bytes": info["slen"], "usado": info["usado"]})

    # Tabelas tabulares e listas de opcoes: reusa a mesma leitura da extracao.
    wanted_tables = {k for k in tabular if tabular[k]}
    for obj in list(sf.objects.values()):
        if obj.type.name != "MonoBehaviour":
            continue
        raw = obj.get_raw_data()
        prefix = f"{obj.path_id}:"
        mine = {k[len(prefix):]: v for k, v in option_rows.items() if k.startswith(prefix)}
        if mine:
            new_raw, info = patch_option_lists(raw, mine, path_id=obj.path_id)
            if info["overflow"]:
                report["options"]["overflow"].extend(info["overflow"])
            if info["applied"]:
                obj.set_raw_data(new_raw)
                options_done.update(r["id"] for r in info["applied"])
                for mov in info.get("relocated", []):
                    option_reloc[mov["id"]] = mov.get("newId")
                report["options"]["patched"].append({
                    "path_id": obj.path_id, "applied": len(info["applied"]),
                    "size": len(raw), "unchangedSize": len(new_raw) == len(raw),
                    "relocated": len(info.get("relocated", [])),
                })
        parsed = locate_tabular_tables(raw)
        if parsed is None:
            continue
        try:
            name = str(getattr(obj.read(), "m_Name", "") or "") or "UITable"
        except Exception:
            name = "UITable"
        candidates = [name] + [k for k in wanted_tables if k not in (name,) and k == "UITable"]
        chosen = next((c for c in candidates if c in tabular), None)
        if not chosen:
            continue
        new_raw, info = patch_table_values(raw, tabular[chosen], lang=a.ui_lang)
        if info.get("reason") == "nao-e-tabela":
            report["tables"]["skipped"].append({"table": chosen, "reason": info["reason"]})
            continue
        if info["overflow"]:
            report["tables"]["overflow"].extend([{**o, "table": chosen} for o in info["overflow"]])
        if info["missed"]:
            report["tables"]["missed"].extend([{"table": chosen, "id": i} for i in info["missed"]])
        if info["applied"]:
            obj.set_raw_data(new_raw)
            report["tables"]["patched"].append({"table": chosen, "applied": len(info["applied"]), "size": info["size"], "unchangedSize": info["unchangedSize"]})

    report["options"]["missed"] = [k for k in option_rows if k not in options_done]

    if a.dry:
        report["ok"] = not (report["textAssets"]["overflow"] or report["tables"]["overflow"]
                            or report["options"]["overflow"])
    else:
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        data = sf.save()
        data = data if isinstance(data, (bytes, bytearray)) else bytes(data)
        with open(a.out, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        report["bytes"] = len(data)
        report["ok"] = not (report["textAssets"]["overflow"] or report["tables"]["overflow"]
                            or report["options"]["overflow"])

    if not a.dry and not a.no_verify:
        # Auditoria do artefato: recarrega o .assets patchado e confere o que entrou.
        from textasset_structured import build_records, decode_bytes
        env2 = UnityPy.load(a.out)
        sf2 = next((x for x in env2.files.values() if hasattr(x, "objects")), None)
        found = 0
        for obj in (sf2.objects.values() if sf2 else []):
            if obj.type.name == "TextAsset":
                try:
                    data = obj.read()
                    script = getattr(data, "m_Script", None)
                    if isinstance(script, (bytes, bytearray)):
                        script = decode_bytes(bytes(script))
                    name = str(getattr(data, "m_Name", "") or "")
                except Exception:
                    continue
                if name not in flat:
                    continue
                recs = build_records(str(script or "").rstrip("\x00"), table=name, asset_file=a.out, path_id=obj.path_id)
                texts = {(r.get("id"), r.get("field")): r.get("text") for r in recs}
                for (ident, field), (translation, _f) in flat[name].items():
                    hit = texts.get((ident, field))
                    if hit is not None and str(hit).strip() == str(translation).strip():
                        found += 1
                        report["injected"].append({"table": name, "id": ident, "field": field})
            elif obj.type.name == "MonoBehaviour":
                raw = obj.get_raw_data()
                prefix = f"{obj.path_id}:"
                mine = {k: v for k, v in option_rows.items() if k.startswith(prefix)}
                if mine:
                    got_opt = {r["id"]: r["text"] for r in photo_option_records(raw, "", path_id=obj.path_id)}
                    for ident, translation in mine.items():
                        atual = option_reloc.get(ident, ident)
                        if str(got_opt.get(atual, "")).strip() == str(translation).strip():
                            found += 1
                            report["injected"].append({"table": "photo-option", "id": ident, "field": "option"})
                parsed = locate_tabular_tables(raw)
                if parsed is None:
                    continue
                try:
                    name = str(getattr(obj.read(), "m_Name", "") or "") or "UITable"
                except Exception:
                    name = "UITable"
                chosen = next((c for c in [name, "UITable"] if c in tabular), None)
                if not chosen:
                    continue
                from monobehaviour_table import records_from_table
                recs = records_from_table(chosen, parsed, asset_file=a.out, path_id=obj.path_id, lang=a.ui_lang)
                got = {r["id"]: r["text"] for r in recs}
                for ident, translation in tabular[chosen].items():
                    if str(got.get(ident, "")).strip() == str(translation).strip():
                        found += 1
                        report["injected"].append({"table": chosen, "id": ident, "field": f"ui_{a.ui_lang}"})
        report["verify"] = {"found": found, "expected": len(values), "ok": found >= len(values)}

    # Manifesto: registros que realmente ficaram no binario (nao o que se pediu).
    if a.emit_records and not a.dry:
        from textasset_structured import build_records, decode_bytes
        from monobehaviour_table import records_from_table
        patched_names = {t["table"] for t in report["textAssets"]["patched"]}
        patched_tables = {t["table"] for t in report["tables"]["patched"]}
        env3 = UnityPy.load(a.out)
        sf3 = next((x for x in env3.files.values() if hasattr(x, "objects")), None)
        emitted = 0
        os.makedirs(os.path.dirname(os.path.abspath(a.emit_records)), exist_ok=True)
        with open(a.emit_records, "w", encoding="utf-8") as fh:
            for obj in (sf3.objects.values() if sf3 else []):
                if obj.type.name == "TextAsset":
                    try:
                        data = obj.read()
                        script = getattr(data, "m_Script", None)
                        if isinstance(script, (bytes, bytearray)):
                            script = decode_bytes(bytes(script))
                        name = str(getattr(data, "m_Name", "") or "")
                    except Exception:
                        continue
                    if name not in patched_names:
                        continue
                    for rec in build_records(str(script or "").rstrip("\x00"), table=name, asset_file=a.out, path_id=obj.path_id):
                        fh.write(json.dumps({"table": name, "id": rec["id"], "field": rec["field"], "kind": rec["kind"], "text": rec["text"]}, ensure_ascii=False) + "\n")
                        emitted += 1
                elif obj.type.name == "MonoBehaviour":
                    raw = obj.get_raw_data()
                    if f"{obj.path_id}:" in {k.rsplit(":", 1)[0] + ":" for k in options_done}:
                        for rec in photo_option_records(raw, "PhotoMode", source_file=a.out, path_id=obj.path_id):
                            fh.write(json.dumps({"table": rec["table"], "id": rec["id"], "field": rec["field"],
                                                 "kind": rec["kind"], "text": rec["text"]},
                                                ensure_ascii=False) + "\n")
                            emitted += 1
                    parsed = locate_tabular_tables(raw)
                    if parsed is None:
                        continue
                    try:
                        name = str(getattr(obj.read(), "m_Name", "") or "") or "UITable"
                    except Exception:
                        name = "UITable"
                    if name not in patched_tables and "UITable" not in patched_tables:
                        continue
                    for rec in records_from_table(name, parsed, asset_file=a.out, path_id=obj.path_id, lang=a.ui_lang):
                        fh.write(json.dumps({"table": name, "id": rec["id"], "field": rec["field"], "kind": rec["kind"], "text": rec["text"]}, ensure_ascii=False) + "\n")
                        emitted += 1
        report["emitted"] = emitted
        report["recordsFile"] = a.emit_records

    if a.report:
        os.makedirs(os.path.dirname(os.path.abspath(a.report)), exist_ok=True)
        with open(a.report, "w", encoding="utf-8") as fh:
            json.dump(report, fh, ensure_ascii=False, indent=1)
    summary = {
        "ok": report["ok"],
        "textAssets": len(report["textAssets"]["patched"]),
        "options": sum(o["applied"] for o in report["options"]["patched"]),
        "optionsMissed": len(report["options"]["missed"]),
        "overflow": len(report["textAssets"]["overflow"]) + len(report["tables"]["overflow"]),
        "missingTable": len(report["textAssets"]["missingTable"]),
        "tables": len(report["tables"]["patched"]),
        "injected": len(report["injected"]),
        "verify": report.get("verify"),
        "report": a.report or None,
    }
    print(json.dumps(summary, ensure_ascii=False))
    if not report["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
