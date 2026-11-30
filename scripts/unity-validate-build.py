#!/usr/bin/env python3
"""Auditoria do artefato final (06_build): reextrai o .assets patchado e confere.

Nao basta o log da injecao dizer "ok": este script abre o binario que vai para o
jogo, le as tabelas de novo e responde:

- quantos registros existem por tabela (contra o build_manifest.json);
- se cada registro empacotado realmente tem a traducao (id + campo);
- se sobrou CJK / pontuacao chinesa no texto traduzido;
- se a estrutura se manteve (ids, campos, duplicatas);
- se a fonte do jogo cobre os glifos acentuados do PT-BR (cmap do TTF/OTF ou
  m_FontData do asset Font — leitor proprio, sem fontTools).

Uso:
  tools/env/Scripts/python.exe scripts/unity-validate-build.py \
      --build projects/<slug>/06_build --manifest projects/<slug>/06_build/build_manifest.json \
      --json projects/<slug>/05_review/artifact_audit.json
"""

import argparse
import json
import os
import re
import struct
import sys

try:  # console do Windows não é UTF-8: o JSON sai com acentos
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # noqa: BLE001
    pass

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)

from textasset_structured import build_records, decode_bytes  # noqa: E402
from monobehaviour_table import locate_tabular_tables, records_from_table  # noqa: E402

CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
CN_PUNCT_RE = re.compile(r"[。，、；：“”‘’！？]")
PT_ACCENTS = "áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ"


def iter_assets(root):
    """Assets do pacote — backup e pastas internas (_backup*, _old) ficam de fora."""
    for base, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith("_") and d.lower() not in ("backup", "backups")]
        for name in files:
            if name.endswith(".assets") or name in ("globalgamemanagers", "resources.assets"):
                yield os.path.join(base, name)


# ---------- leitor de cmap TTF/OTF (formatos 4 e 12) ----------

def ttf_codepoints(data):
    """Codepoints presentes no cmap de um TTF/OTF. Conjunto vazio se ilegivel."""
    try:
        if len(data) < 12:
            return set()
        num_tables = struct.unpack_from(">H", data, 4)[0]
        cmap_off = None
        for i in range(num_tables):
            rec = 12 + i * 16
            if rec + 16 > len(data):
                break
            tag = data[rec : rec + 4]
            off = struct.unpack_from(">I", data, rec + 8)[0]
            if tag == b"cmap":
                cmap_off = off
                break
        if cmap_off is None or cmap_off + 4 > len(data):
            return set()
        n_sub = struct.unpack_from(">H", data, cmap_off + 2)[0]
        best = None
        for i in range(n_sub):
            rec = cmap_off + 4 + i * 8
            if rec + 8 > len(data):
                break
            platform, encoding, sub_off = struct.unpack_from(">HHI", data, rec)
            sub = cmap_off + sub_off
            if sub + 2 > len(data):
                continue
            fmt = struct.unpack_from(">H", data, sub)[0]
            if fmt == 12 and (platform, encoding) in ((3, 10), (0, 4), (0, 6)):
                best = (fmt, sub)
                break
            if fmt == 4 and best is None:
                best = (fmt, sub)
        if best is None:
            return set()
        fmt, sub = best
        if fmt == 4:
            seg_x2 = struct.unpack_from(">H", data, sub + 6)[0]
            seg = seg_x2 // 2
            ends = struct.unpack_from(f">{seg}H", data, sub + 14)
            starts = struct.unpack_from(f">{seg}H", data, sub + 16 + seg_x2)
            deltas = struct.unpack_from(f">{seg}h", data, sub + 16 + seg_x2 * 2)
            range_off_pos = sub + 16 + seg_x2 * 3
            points = set()
            for i in range(seg):
                if ends[i] == 0xFFFF:
                    continue
                for code in range(starts[i], min(ends[i], 0xFFFE) + 1):
                    if code < 0x20:
                        continue
                    if deltas[i] != 0:
                        glyph = (code + deltas[i]) & 0xFFFF
                    else:
                        ro = struct.unpack_from(">H", data, range_off_pos + i * 2)[0]
                        if ro == 0:
                            continue
                        addr = range_off_pos + i * 2 + ro + (code - starts[i]) * 2
                        if addr + 2 > len(data):
                            continue
                        glyph = struct.unpack_from(">H", data, addr)[0]
                        if glyph:
                            glyph = (glyph + deltas[i]) & 0xFFFF
                    if glyph:
                        points.add(code)
            return points
        n_groups = struct.unpack_from(">I", data, sub + 12)[0]
        points = set()
        for i in range(min(n_groups, 20000)):
            rec = sub + 16 + i * 12
            if rec + 12 > len(data):
                break
            start, end, glyph = struct.unpack_from(">III", data, rec)
            if glyph == 0:
                continue
            for code in range(start, min(end, 0x10FFFF) + 1):
                points.add(code)
        return points
    except Exception:
        return set()


def font_coverage(fonts, chars=PT_ACCENTS):
    """Melhor fonte cobre quais acentos do PT-BR (cmap TTF ou tabela do Font asset)."""
    best = None
    for entry in fonts or []:
        if isinstance(entry, (tuple, list)):
            name, data, points = entry[0], entry[1], set()
        else:
            name, data, points = entry.get("name"), entry.get("data") or b"", set(entry.get("codepoints") or ())
        if not points and data:
            points = ttf_codepoints(data)
        if not points:
            continue
        present = [c for c in chars if ord(c) in points]
        missing = [c for c in chars if ord(c) not in points]
        cand = {"font": name, "glyphs": len(points), "present": "".join(present), "missing": "".join(missing),
                "coverage": round(len(present) / len(chars), 3)}
        if best is None or len(present) > len(best["present"]):
            best = cand
    if best is None:
        return {"status": "unknown", "detail": "nenhuma tabela de glifos legivel (cmap TTF/OTF ou Font asset)", "chars": chars}
    best["status"] = "ok" if not best["missing"] else "partial"
    return best


# ---------- métricas dos acentuados (célula CJK) ----------
ACCENT_BASE = {}
for _acc, _base in (("á", "a"), ("à", "a"), ("â", "a"), ("ã", "a"), ("é", "e"), ("ê", "e"),
                    ("í", "i"), ("ó", "o"), ("ô", "o"), ("õ", "o"), ("ú", "u"), ("ü", "u"),
                    ("ç", "c"), ("ñ", "n")):
    ACCENT_BASE[_acc] = _base
    ACCENT_BASE[_acc.upper()] = _base.upper()


def accent_metric_drift(rects):
    """Acentos cujo advance/vert.x difere da letra base (célula CJK).

    Mesma regra de ``unity-patch-font.py``: avanço maior e bearing positivo são o
    que abre o espaço em "Ess ê ncia" / "atr ó s".
    """
    idx = {}
    for r in rects or []:
        index = getattr(r, "index", None)
        if isinstance(index, int):
            idx[index] = r
    drift = []
    for acc, base in ACCENT_BASE.items():
        ra, rb = idx.get(ord(acc)), idx.get(ord(base))
        if ra is None or rb is None:
            continue
        try:
            adv_a, adv_b = float(ra.advance), float(rb.advance)
            xa, xb = float(ra.vert.x), float(rb.vert.x)
        except Exception:
            continue
        if abs(adv_a - adv_b) >= 0.5 or abs(xa - xb) >= 0.5:
            drift.append({"char": acc, "advance": adv_a, "baseAdvance": adv_b,
                          "bearingX": xa, "baseBearingX": xb})
    return drift


def collect_font_metrics(env):
    """Font bitmap do .assets com o drift de métrica de cada acentuado."""
    out = []
    objects = [obj for sf in serialized_files(env) for obj in sf.objects.values()]
    for obj in objects:
        if obj.type.name != "Font":
            continue
        try:
            data = obj.read()
        except Exception:
            continue
        rects = list(getattr(data, "m_CharacterRects", None) or [])
        if not rects:
            continue
        drift = accent_metric_drift(rects)
        out.append({"font": str(getattr(data, "m_Name", "") or f"path_id {obj.path_id}"),
                    "glyphs": len(rects), "drift": drift, "driftCount": len(drift)})
    return out


def metric_summary(fonts):
    """Status agregado: ok quando nenhum acentuado tem avanço/bearing de célula CJK."""
    fonts = [f for f in (fonts or []) if f.get("glyphs")]
    total = sum(int(f.get("driftCount") or 0) for f in fonts)
    worst = [f for f in fonts if f.get("driftCount")]
    sample = []
    for f in worst:
        for d in (f.get("drift") or [])[:3]:
            sample.append({"font": f["font"], **d})
        if len(sample) >= 6:
            break
    if not fonts:
        status = "unknown"
    else:
        status = "drift" if total else "ok"
    return {
        "status": status,
        "fonts": len(fonts),
        "drift": total,
        "sample": sample[:6],
        "detail": (f"{total} acentuado(s) com avanço/bearing de célula CJK em {len(worst)} fonte(s)"
                   if total else "todos os acentuados com a métrica da letra base"),
        "suggestedAction": ("rode patch_font (com rebuildAccents) para realinhar os acentuados à letra base"
                            if total else None),
    }


def selftest():
    """Testa a detecção sem precisar de um .assets real (usado por tests/run-all.js)."""
    from types import SimpleNamespace as NS

    def rects(adv, bearing):
        return [NS(index=ord("a"), advance=14.0, vert=NS(x=-1.0)),
                NS(index=ord("e"), advance=14.0, vert=NS(x=-1.0)),
                NS(index=ord("ã"), advance=14.0, vert=NS(x=-1.0)),
                NS(index=ord("á"), advance=float(adv), vert=NS(x=float(bearing)))]

    ruim = metric_summary([{"font": "teste", "glyphs": 4,
                            "drift": accent_metric_drift(rects(26, 6)),
                            "driftCount": len(accent_metric_drift(rects(26, 6)))}])
    bom = metric_summary([{"font": "teste", "glyphs": 4,
                           "drift": accent_metric_drift(rects(14, -1)),
                           "driftCount": len(accent_metric_drift(rects(14, -1)))}])
    detected = sorted({d["char"] for d in ruim["sample"]})
    result = {
        "ok": ruim["status"] == "drift" and "á" in detected and bom["status"] == "ok" and bom["drift"] == 0,
        "driftStatus": ruim["status"],
        "detected": detected,
        "cleanStatus": bom["status"],
        "cleanDrift": bom["drift"],
    }
    # ensure_ascii mantém o teste independente do console (á -> \u00e1)
    print(json.dumps(result))
    return 0 if result["ok"] else 1


def serialized_files(env):
    return [x for x in env.files.values() if hasattr(x, "objects")]


def collect_fonts(env, build_root, extra_dirs=()):
    """Font assets Unity (m_CharacterRects = bitmap) e TTF/OTF soltos no jogo."""
    fonts = []
    objects = [obj for sf in serialized_files(env) for obj in sf.objects.values()]
    for obj in objects:
        if obj.type.name != "Font":
            continue
        try:
            data = obj.read()
            codepoints = set()
            for ci in (getattr(data, "m_CharacterRects", None) or []):
                index = getattr(ci, "index", None)
                if isinstance(index, int) and index > 0:
                    codepoints.add(index)
            raw = getattr(data, "m_FontData", None) or getattr(data, "m_fontData", None)
            if isinstance(raw, list):
                raw = bytes([b & 0xFF for b in raw if isinstance(b, int)])
            if isinstance(raw, str):
                raw = raw.encode("latin-1", "ignore")
            if not isinstance(raw, (bytes, bytearray)) or len(raw) < 100:
                raw = b""
            if codepoints or raw:
                fonts.append({"name": f"asset:{getattr(data, 'm_Name', obj.path_id)}",
                              "data": bytes(raw), "codepoints": codepoints})
        except Exception:
            continue
    for root in [build_root, *extra_dirs]:
        if not root or not os.path.isdir(root):
            continue
        for base, dirs, files in os.walk(root):
            dirs[:] = [d for d in dirs if not d.startswith("_")]
            for name in files:
                if name.lower().endswith((".ttf", ".otf")):
                    path = os.path.join(base, name)
                    try:
                        with open(path, "rb") as fh:
                            fonts.append({"name": path, "data": fh.read(), "codepoints": set()})
                    except Exception:
                        continue
    return fonts


def read_manifest(path):
    if not path or not os.path.exists(path):
        return None
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return None


def manifest_entries(manifest):
    rows = []
    for table, ids in (manifest or {}).get("tables", {}).items():
        for ident, fields in (ids or {}).items():
            for field, meta in (fields or {}).items():
                rows.append({"table": table, "id": str(ident), "field": str(field), **(meta or {})})
    return rows


def main():
    if "--selftest" in sys.argv[1:]:
        raise SystemExit(selftest())
    ap = argparse.ArgumentParser()
    ap.add_argument("--build", required=True)
    ap.add_argument("--manifest", default="")
    ap.add_argument("--json", default="")
    ap.add_argument("--ui-lang", default="en")
    ap.add_argument("--font-dir", action="append", default=[])
    ap.add_argument("--max-cjk-report", type=int, default=50)
    a = ap.parse_args()

    try:
        import UnityPy
    except Exception as exc:
        print(f"ERRO: UnityPy indisponivel ({exc})", file=sys.stderr)
        raise SystemExit(2)

    manifest = read_manifest(a.manifest)
    entries = manifest_entries(manifest)
    expected = {(e["table"], e["id"], e["field"]): e for e in entries}
    assets = sorted(iter_assets(a.build))
    result = {
        "ok": True,
        "build": os.path.abspath(a.build),
        "manifest": a.manifest or None,
        "expectedRecords": len(expected),
        "manifestStrings": int((manifest or {}).get("counts", {}).get("records") or len(expected)),
        "assets": [],
        "checks": {
            "cjk": {"ok": True, "count": 0, "samples": []},
            "structure": {"ok": True, "duplicates": 0, "missing": []},
            "recordCounts": {},
            "accents": {"translated": 0, "withAccents": 0},
        },
        "fontCoverage": {"status": "unknown"},
        "fontMetricDrift": {"status": "unknown"},
    }
    if not assets:
        result["ok"] = False
        result["error"] = "nenhum .assets encontrado no build"
        print(json.dumps(result, ensure_ascii=False))
        raise SystemExit(1)

    seen = set()
    found_text = {}
    all_fonts = []
    all_font_metrics = []
    # Texto extraido por chave (tabela pode repetir id+campo em varios nos).
    texts_by_key = {}
    for path in assets:
        try:
            env = UnityPy.load(path)
        except Exception as exc:
            result["assets"].append({"file": path, "error": str(exc)[:200]})
            result["ok"] = False
            continue
        per_asset = {"file": path, "textAssets": 0, "monobehaviourTables": 0, "records": 0}
        for obj in [o for sf in serialized_files(env) for o in sf.objects.values()]:
            if obj.type.name == "TextAsset":
                try:
                    data = obj.read()
                    script = getattr(data, "m_Script", None)
                    if isinstance(script, (bytes, bytearray)):
                        script = decode_bytes(bytes(script))
                    name = str(getattr(data, "m_Name", "") or "")
                except Exception:
                    continue
                if not name:
                    continue
                recs = build_records(str(script or "").rstrip("\x00"), table=name, asset_file=path, path_id=obj.path_id)
                per_asset["textAssets"] += 1
                per_asset["records"] += len(recs)
                for rec in recs:
                    key = (name, str(rec.get("id") or ""), str(rec.get("field") or ""))
                    found_text[key] = rec.get("text") or ""
                    texts_by_key.setdefault(key, set()).add(str(rec.get("text") or ""))
                    seen.add(key)
            elif obj.type.name == "MonoBehaviour":
                raw = obj.get_raw_data()
                parsed = locate_tabular_tables(raw)
                if parsed is None:
                    continue
                try:
                    name = str(getattr(obj.read(), "m_Name", "") or "") or "UITable"
                except Exception:
                    name = "UITable"
                recs = records_from_table(name, parsed, asset_file=path, path_id=obj.path_id, lang=a.ui_lang)
                per_asset["monobehaviourTables"] += 1
                per_asset["records"] += len(recs)
                for rec in recs:
                    key = (name, rec["id"], rec["field"])
                    found_text[key] = rec.get("text") or ""
                    texts_by_key.setdefault(key, set()).add(str(rec.get("text") or ""))
                    seen.add(key)
        all_fonts.extend(collect_fonts(env, a.build, a.font_dir))
        all_font_metrics.extend(collect_font_metrics(env))
        result["assets"].append(per_asset)

    # 1) contagem por tabela (manifest x extraido)
    by_table = {}
    for table, ident, field in seen:
        by_table[table] = by_table.get(table, 0) + 1
    result["checks"]["recordCounts"] = {
        "byTable": by_table,
        "manifestTables": len((manifest or {}).get("tables", {})),
    }

    # 2) cada registro do manifesto existe no binario? tem a traducao?
    #    (id+campo pode repetir em varios nos: aceita se QUALQUER ocorrencia bate)
    missing, mismatched = [], []
    for key, entry in expected.items():
        if key not in found_text:
            missing.append({"table": key[0], "id": key[1], "field": key[2]})
            continue
        translation = entry.get("translation")
        if translation is not None:
            values = {str(v).strip() for v in texts_by_key.get(key, set())}
            if str(translation).strip() not in values:
                mismatched.append({"table": key[0], "id": key[1], "field": key[2],
                                   "esperado": str(translation)[:80], "encontrado": sorted(values)[:2]})
    result["checks"]["structure"] = {
        "ok": not missing and not mismatched,
        "missing": missing[:50],
        "missingTotal": len(missing),
        "mismatched": mismatched[:20],
        "mismatchedTotal": len(mismatched),
    }

    # 3) CJK residual apenas no texto que deveria estar traduzido
    cjk_samples = []
    translated = with_accents = 0
    cjk_count = 0
    for key in expected:
        texts = texts_by_key.get(key)
        if not texts:
            continue
        translated += 1
        for text in texts:
            if any(ch in PT_ACCENTS for ch in text):
                with_accents += 1
                break
        for text in texts:
            if CJK_RE.search(text) or CN_PUNCT_RE.search(text):
                cjk_count += 1
                if len(cjk_samples) < a.max_cjk_report:
                    cjk_samples.append({"table": key[0], "id": key[1], "field": key[2], "text": text[:120]})
    result["checks"]["cjk"] = {"ok": cjk_count == 0, "count": cjk_count, "samples": cjk_samples}
    result["checks"]["accents"] = {"translated": translated, "withAccents": with_accents}

    # 4) fonte cobre os acentos?
    uniq = {}
    for font in all_fonts:
        uniq[font["name"]] = font
    if uniq:
        result["fontCoverage"] = font_coverage(list(uniq.values()))
    # 5) métrica dos acentuados: célula CJK = avanço/bearing fora da letra base
    #    ("Ess ê ncia"). É aviso, não bloqueio: o texto está certo, o desenho não.
    result["fontMetricDrift"] = metric_summary(all_font_metrics)

    if expected and (missing or mismatched) or cjk_count:
        result["ok"] = False
    result["injectedFound"] = translated

    if a.json:
        os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump(result, fh, ensure_ascii=False, indent=1)
    print(json.dumps({
        "ok": result["ok"],
        "assets": len(result["assets"]),
        "expectedRecords": len(expected),
        "manifestStrings": result["manifestStrings"],
        "injectedFound": translated,
        "cjk": result["checks"]["cjk"]["count"],
        "missing": result["checks"]["structure"]["missingTotal"],
        "mismatched": result["checks"]["structure"]["mismatchedTotal"],
        "fonts": result["fontCoverage"].get("status"),
        "metricDrift": result["fontMetricDrift"].get("drift"),
        "metricDriftStatus": result["fontMetricDrift"].get("status"),
        "json": a.json or None,
    }, ensure_ascii=False))
    if not result["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
