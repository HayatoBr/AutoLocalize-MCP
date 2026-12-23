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
import shutil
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
from photo_option_lists import list_records as photo_option_records  # noqa: E402


def _load_scene_labels():
    """O mesmo extrator de rótulos do build (arquivo tem hífen no nome)."""
    import importlib.util

    path = os.path.join(_HERE, "unity-scene-labels.py")
    spec = importlib.util.spec_from_file_location("unity_scene_labels", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_SCENE_LABELS = None


def scene_labels():
    """Carrega o extrator de rotulos sob demanda (--selftest nao depende dele)."""
    global _SCENE_LABELS
    if _SCENE_LABELS is None:
        _SCENE_LABELS = _load_scene_labels()
    return _SCENE_LABELS

CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
# Pontuação chinesa de fato (as aspas tipográficas “ ” ‘ ’ são PT-BR legítimo).
CN_PUNCT_RE = re.compile(r"[。，、；：！？（）「」『』【】《》\u3040-\u30ff]")
PT_ACCENTS = "áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ"


def iter_assets(root):
    """Assets do pacote — backup e pastas internas (_backup*, _old) ficam de fora."""
    for base, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith("_") and d.lower() not in ("backup", "backups")]
        for name in files:
            if name.endswith(".assets") or name in ("globalgamemanagers", "resources.assets"):
                yield os.path.join(base, name)


def slot_text(path, ident, limit=4096):
    """Texto do slot `u32 + utf-8` no offset do manifesto, lido direto do arquivo.

    É a releitura que importa quando o rótulo já está traduzido: a varredura por
    âncora de UI não vê todo slot da cena, mas o offset continua válido (a injeção
    preserva o tamanho). Devolve None quando o prefixo não é plausível.
    """
    try:
        off = int(str(ident), 16)
    except (TypeError, ValueError):
        return None
    if off < 4:
        return None
    try:
        with open(path, "rb") as fh:
            fh.seek(off - 4)
            raw = fh.read(4)
            if len(raw) < 4:
                return None
            size = struct.unpack("<I", raw)[0]
            if not 1 <= size <= limit:
                return None
            data = fh.read(size)
    except OSError:
        return None
    if len(data) < size:
        return None
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return None
    if not text.strip():
        return None
    if any(ord(ch) < 32 and ch not in "\r\n\t" for ch in text):
        return None
    return text.rstrip(" ")


def slot_by_text(path, text, limit=4096, source=""):
    """Offset do slot que JA contem `text` (u32 + utf-8 + padding), ou None.

    Fallback da auditoria quando o offset do manifesto nao aponta mais para o
    rotulo (id fossil: um build que mudou o layout da cena deixou o `0x...` do
    jsonl velho). Procura o texto da traducao com o mesmo layout de slot que a
    injecao escreve — o registro nao pode entrar em `missing` so porque o id
    envelheceu.
    """
    raw = str(text or "").encode("utf-8")
    src = str(source or "").encode("utf-8")
    if not raw or len(raw) > limit:
        return None
    # Textos curtos ("Sim", "OK", "1") aparecem em qualquer byte do arquivo e
    # geram falso positivo; sem origem conhecida o fallback exige >=4 bytes.
    # Rotulo curto de verdade ("DOF"/"Cor" substituindo "景深"/"色彩") so casa
    # quando o slot tem exatamente o tamanho em bytes da origem do manifesto.
    short = len(raw) < 4
    if short and (not src or len(src) < len(raw) or not any(ch.isalpha() for ch in str(text))):
        return None
    try:
        with open(path, "rb") as fh:
            data = fh.read()
    except OSError:
        return None
    start = 0
    while True:
        i = data.find(raw, start)
        if i < 0:
            return None
        start = i + 1
        if i < 4:
            continue
        size = struct.unpack_from("<I", data, i - 4)[0]
        if not (len(raw) <= size <= limit):
            continue
        if short and size != len(src):
            continue
        if i + size > len(data):
            continue
        if data[i + len(raw):i + size].strip(b" ") != b"":
            continue
        return i


def iter_scenes(root):
    """Arquivos de cena (level*) do pacote: rótulos serializados, fora dos .assets."""
    for base, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith("_") and d.lower() not in ("backup", "backups")]
        for name in files:
            if re.fullmatch(r"level\d+", name):
                yield os.path.join(base, name)


def _has_package_assets(root):
    for base, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith("_") and d.lower() not in ("backup", "backups")]
        for name in files:
            if name.endswith(".assets") or name in ("globalgamemanagers", "resources.assets"):
                return True
    return False


def package_root(build_root):
    """Raiz auditada: a arvore final do pacote, nao as copias intermediarias.

    Em 06_build o build deixa a entrega em `patch/` (e uma copia dos arquivos
    alterados em `offset_patch/files/`), enquanto `font_src/` e `font_out/` sao
    insumos do patch de fonte (fonte pristina / so glifos). Auditar as copias
    intermediarias contaminava o veredito com texto antigo e contava a mesma
    tabela varias vezes. Prefere `patch/`, depois `offset_patch/files/`; sem
    esses (fixtures), usa a propria raiz.
    """
    for rel in ("patch", os.path.join("offset_patch", "files")):
        cand = os.path.join(build_root, rel)
        if os.path.isdir(cand) and _has_package_assets(cand):
            return cand
    return build_root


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
        best_score = -1
        for i in range(n_sub):
            rec = cmap_off + 4 + i * 8
            if rec + 8 > len(data):
                break
            platform, encoding, sub_off = struct.unpack_from(">HHI", data, rec)
            sub = cmap_off + sub_off
            if sub + 2 > len(data):
                continue
            fmt = struct.unpack_from(">H", data, sub)[0]
            if fmt not in (4, 12):
                continue
            score = 0
            if (platform, encoding) in ((3, 10), (0, 4), (0, 6)):
                score = 4
            elif (platform, encoding) in ((0, 3), (3, 1)):
                score = 3
            elif platform == 0:
                score = 2
            else:
                score = 1
            if fmt == 12:
                score += 1
            if score > best_score:
                best = (fmt, sub)
                best_score = score
        if best is None:
            return set()
        fmt, sub = best
        if fmt == 4:
            seg_x2 = struct.unpack_from(">H", data, sub + 6)[0]
            seg = seg_x2 // 2
            if seg <= 0:
                return set()
            ends = struct.unpack_from(f">{seg}H", data, sub + 14)
            starts = struct.unpack_from(f">{seg}H", data, sub + 16 + seg_x2)
            deltas = struct.unpack_from(f">{seg}h", data, sub + 16 + seg_x2 * 2)
            range_off_pos = sub + 16 + seg_x2 * 3
            points = set()
            for i in range(seg):
                if ends[i] == 0xFFFF:
                    continue
                ro = struct.unpack_from(">H", data, range_off_pos + i * 2)[0]
                for code in range(starts[i], min(ends[i], 0xFFFE) + 1):
                    if code < 0x20:
                        continue
                    if ro == 0:
                        # idRangeOffset 0: glyphId = (code + idDelta) & 0xFFFF
                        glyph = (code + deltas[i]) & 0xFFFF
                    else:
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
            if start > end or glyph == 0:
                continue
            # Limita o intervalo (cmap corrompido nao pode varrer 1M de codepoints).
            end = min(end, 0x10FFFF, start + 0x10000)
            for code in range(start, end + 1):
                points.add(code)
        return points
    except Exception:
        return set()


try:  # fontTools: só ele diz se o glifo DESENHA (contorno), não só se está no cmap
    import io as _io

    from fontTools.ttLib import TTFont as _TTFont

    HAS_FONTTOOLS = True
except Exception:  # pragma: no cover
    _io = None
    _TTFont = None
    HAS_FONTTOOLS = False


def ttf_glyph_ink(tt, gname, depth: int = 0) -> int:
    """Pontos de contorno do glifo (compostos resolvidos). 0 = célula vazia."""
    if not gname:
        return 0
    try:
        if "glyf" not in tt or gname not in tt["glyf"]:
            return 0
        glyph = tt["glyf"][gname]
        if glyph.isComposite():
            if depth > 4:
                return 0
            return sum(ttf_glyph_ink(tt, c.glyphName, depth + 1) for c in glyph.components)
        return len(getattr(glyph, "coordinates", []) or [])
    except Exception:
        return 0


def ttf_blank_glyphs(data: bytes, chars: str = PT_ACCENTS) -> list:
    """Letras que estão no cmap com a célula SEM contorno (o glifo não desenha).

    Fonte CJK costuma listar o acentuado no cmap e deixar a célula vazia: o
    cmap diz "existe", o jogo mostra um espaço do tamanho da letra ("Dem nio").
    Sem fontTools, devolve lista vazia (não inventa defeito).
    """
    if not data or not HAS_FONTTOOLS:
        return []
    try:
        tt = _TTFont(_io.BytesIO(data))
        # OTF (CFF/CFF2) nao guarda contorno em `glyf`: nao da para dizer que a
        # celula e vazia por aqui, entao nao marca blankGlyphs.
        if "glyf" not in tt or "CFF " in tt or "CFF2" in tt:
            return []
        cmap = tt.getBestCmap()
        out = []
        for ch in chars:
            gname = cmap.get(ord(ch))
            if not gname or not ch.isalpha():
                continue
            if ttf_glyph_ink(tt, gname) <= 0:
                out.append(ch)
        return out
    except Exception:
        return []


def font_coverage(fonts, chars=PT_ACCENTS):
    """Melhor fonte cobre quais acentos do PT-BR (cmap TTF ou tabela do Font asset)."""
    best = None
    defective = []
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
        blank = ttf_blank_glyphs(data, chars) if data else []
        blank_set = set(blank)
        drawn = len([c for c in present if c not in blank_set])
        cand = {"font": name, "glyphs": len(points), "present": "".join(present), "missing": "".join(missing),
                "coverage": round(len(present) / len(chars), 3),
                "blankGlyphs": "".join(blank), "drawn": drawn}
        if blank:
            defective.append({"font": name, "blankGlyphs": "".join(blank)})
        if best is None or (drawn, len(present)) > (best["drawn"], len(best["present"])):
            best = cand
    if best is None:
        return {"status": "unknown", "detail": "nenhuma tabela de glifos legivel (cmap TTF/OTF ou Font asset)",
                "chars": chars, "defective": defective}
    if not best["present"]:
        best["status"] = "missing"
        best["detail"] = f"nenhuma fonte cobre os acentos PT-BR ({chars})"
    elif not best["missing"] and not best.get("blankGlyphs"):
        best["status"] = "ok"
    elif best["missing"]:
        best["status"] = "partial"
        if best.get("blankGlyphs"):
            best["detail"] = (f"sem glifo: {best['missing']}; glifo sem contorno: "
                              f"{best['blankGlyphs']} em {best['font']}")
    else:
        best["status"] = "partial"
        best["detail"] = ("glifo presente no cmap mas sem contorno (letra sai em branco): "
                          f"{best['blankGlyphs']} em {best['font']}")
    best["defective"] = defective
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
    # Registro ausente em tabela releida = problema; tabela sem leitor = aviso.
    esperado = {("recursos.assets", "0x10", "label", 0): {"injected": True},
                ("sem_leitor", "1", "value", 0): {"injected": True},
                ("tabela", "2", "value", 0): {"injected": True},
                ("prefab.assets", "3", "label", 0): {"injected": False}}
    lido = {("recursos.assets", "0x10", "label", 0): "Padrão",
            ("tabela", "3", "value", 0): "x"}
    faltando, nao_lidas, pendentes = classify_missing(esperado, lido, {"recursos.assets", "tabela"})
    esperado_occ = {("tabela", "5", "content", 0): {"injected": True},
                    ("tabela", "5", "content", 1): {"injected": True}}
    lido_occ = {("tabela", "5", "content", 0): "A", ("tabela", "5", "content", 1): "B"}
    f_occ, u_occ, p_occ = classify_missing(esperado_occ, lido_occ, {"tabela"})
    classif_ok = ([m["id"] for m in faltando] == ["2"]
                  and [u["table"] for u in nao_lidas] == ["sem_leitor"]
                  and [p["table"] for p in pendentes] == ["prefab.assets"]
                  and not f_occ and not u_occ and not p_occ)
    # Leitura direta do slot (u32 + utf-8 no offset do manifesto).
    import tempfile
    fd, slot_path = tempfile.mkstemp(suffix=".bin")
    with os.fdopen(fd, "wb") as fh:
        fh.write(b"\0\0\0\0" + struct.pack("<I", 6) + "Voltar".encode())
    slot_ok = (slot_text(slot_path, "0x8") == "Voltar"
               and slot_text(slot_path, "0x0") is None
               and slot_text(slot_path, "zz") is None)
    # Fallback por texto: o id fossil nao acha o slot, o texto da traducao acha.
    fallback_ok = (slot_by_text(slot_path, "Voltar") == 8
                   and slot_by_text(slot_path, "Nao existe") is None)
    # Texto curto nao pode dar falso positivo no fallback por texto.
    with open(slot_path, "wb") as fh:
        fh.write(b"\0\0\0\0" + struct.pack("<I", 1) + b"1" + b"\0\0\0\0" + struct.pack("<I", 4) + b"Sim ")
    short_ok = slot_by_text(slot_path, "1") is None and slot_by_text(slot_path, "Sim") is None
    # Rotulo curto real: slot com o tamanho em bytes da origem (u32+utf8+padding).
    with open(slot_path, "wb") as fh:
        fh.write(b"\0\0\0\0" + struct.pack("<I", 6) + b"DOF   \0\0")
    short_src_ok = (slot_by_text(slot_path, "DOF", source="景深") == 8
                    and slot_by_text(slot_path, "DOF") is None
                    and slot_by_text(slot_path, "DOF", source="景") is None)
    os.unlink(slot_path)
    # Manifesto: `occurrences` expande para contagem, mas a comparacao e por grupo.
    grupos = manifest_groups({"tables": {"t": {"1": {"content": {"translation": "A", "occurrences": 2, "injected": True}}}}})
    groups_ok = (len(manifest_entries({"tables": {"t": {"1": {"content": {"translation": "A", "occurrences": 2}}}}})) == 2
                 and len(grupos) == 1 and grupos[("t", "1", "content")]["translation"] == "A")
    # Raiz auditada: prefere a arvore final `patch/` as copias intermediarias.
    pdir = tempfile.mkdtemp(prefix="uvb_root_")
    try:
        os.makedirs(os.path.join(pdir, "font_out"))
        os.makedirs(os.path.join(pdir, "patch"))
        for rel in (os.path.join("font_out", "resources.assets"), os.path.join("patch", "resources.assets")):
            with open(os.path.join(pdir, rel), "wb") as fh:
                fh.write(b"x")
        package_ok = package_root(pdir) == os.path.join(pdir, "patch")
    finally:
        shutil.rmtree(pdir, ignore_errors=True)
    # cmap formato 4 com idRangeOffset == 0: glyphId = code + idDelta.
    sub = (struct.pack(">HHHHHHH", 4, 32, 0, 4, 0, 0, 0)
           + struct.pack(">HH", 0x43, 0xFFFF) + struct.pack(">H", 0)
           + struct.pack(">HH", 0x41, 0xFFFF) + struct.pack(">hh", 0, 0)
           + struct.pack(">HH", 0, 0))
    cmap = struct.pack(">HH", 0, 1) + struct.pack(">HHI", 3, 1, 12) + sub
    ttf = (struct.pack(">IHHHH", 0x00010000, 1, 0, 0, 0)
           + b"cmap" + struct.pack(">III", 0, 28, len(cmap)) + cmap)
    fmt4_ok = ttf_codepoints(ttf) == {0x41, 0x42, 0x43}
    result = {
        "ok": (ruim["status"] == "drift" and "á" in detected
               and bom["status"] == "ok" and bom["drift"] == 0 and classif_ok and slot_ok
               and fallback_ok and short_ok and short_src_ok and groups_ok
               and package_ok and fmt4_ok),
        "driftStatus": ruim["status"],
        "detected": detected,
        "cleanStatus": bom["status"],
        "cleanDrift": bom["drift"],
        "missingReal": [m["id"] for m in faltando],
        "unverified": [u["table"] for u in nao_lidas],
        "pending": [p["table"] for p in pendentes],
        "slot": slot_ok,
        "textFallback": fallback_ok,
        "shortText": short_ok,
        "shortSource": short_src_ok,
        "groups": groups_ok,
        "packageRoot": package_ok,
        "cmapFmt4": fmt4_ok,
    }
    # ensure_ascii mantém o teste independente do console (á -> \u00e1)
    print(json.dumps(result))
    return 0 if result["ok"] else 1


def serialized_files(env):
    return [x for x in env.files.values() if hasattr(x, "objects")]


def collect_fonts(env, asset_file=""):
    """Font assets Unity (m_CharacterRects = bitmap) do .assets."""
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
                nm = str(getattr(data, "m_Name", "") or "")
                fonts.append({"name": f"asset:{asset_file}:{obj.path_id}:{nm or obj.path_id}",
                              "file": asset_file, "path_id": obj.path_id,
                              "data": bytes(raw), "codepoints": codepoints})
        except Exception:
            continue
    return fonts


def collect_font_files(build_root, extra_dirs=()):
    """TTF/OTF soltos em build_root/extra_dirs (uma varredura por rodada)."""
    fonts = []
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
                            fonts.append({"name": path, "file": path, "path_id": None,
                                          "data": fh.read(), "codepoints": set()})
                    except Exception:
                        continue
    return fonts


def read_manifest(path):
    """None = nao informado; ilegivel/corrompido levanta OSError/ValueError."""
    if not path or not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    return doc if isinstance(doc, dict) else None


def write_manifest_atomic(path, manifest):
    """Backup `.bak` + escrita atomica (`.tmp` + os.replace)."""
    if os.path.exists(path):
        try:
            shutil.copy2(path, path + ".bak")
        except OSError:
            pass
    tmp = "%s.%d.tmp" % (path, os.getpid())
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(manifest, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, path)
    except Exception:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


def classify_missing(expected, found_text, scanned_tables):
    """Separa o que a auditoria conferiu e não achou do que ela nem lê.

    ``missing`` = superfície relida nesta auditoria (TextAsset, tabela
    MonoBehaviour, rótulos de cena/.assets) e o manifesto diz que ENTREGOU
    (`injected != false`): registro ausente é problema real.
    ``pending`` = extraído mas nunca injetado (`injected: false`, ex.: rótulos
    `UILabel` de prefab no `.assets`, 2.407 no Bloody Spell): dívida declarada
    pelo próprio manifesto, não perda do pacote — vira aviso com contagem.
    ``unverified`` = tabela do manifesto sem leitor implementado: aviso.
    """
    missing, unverified, pending = [], [], []
    for key, entry in expected.items():
        if key in found_text:
            continue
        row = {"table": key[0], "id": key[1], "field": key[2]}
        if len(key) >= 4:
            row["occurrence"] = key[3]
        if (entry or {}).get("injected") is False:
            pending.append(row)
        elif key[0] in scanned_tables:
            missing.append(row)
        else:
            unverified.append(row)
    return missing, unverified, pending


def manifest_entries(manifest):
    """Uma linha por (table,id,field,occurrence); `occurrences` expande as chaves."""
    rows = []
    for table, ids in (manifest or {}).get("tables", {}).items():
        for ident, fields in (ids or {}).items():
            for field, meta in (fields or {}).items():
                meta = meta or {}
                try:
                    n = max(1, int(meta.get("occurrences") or 1))
                except (TypeError, ValueError):
                    n = 1
                for occ in range(n):
                    rows.append({**meta, "table": table, "id": str(ident), "field": str(field),
                                 "occurrence": occ})
    return rows


def manifest_groups(manifest):
    """Uma linha por (table,id,field), sem expandir `occurrences`.

    O manifesto guarda UMA traducao representativa por chave + a contagem de
    ocorrencias (`occurrences`/`distinct`): varios `<content>` do mesmo id tem
    textos diferentes. A comparacao com o binario e por grupo (todas as
    ocorrencias lidas); `manifest_entries` expande para contagem e relatorio.
    """
    rows = {}
    for table, ids in (manifest or {}).get("tables", {}).items():
        for ident, fields in (ids or {}).items():
            for field, meta in (fields or {}).items():
                meta = meta or {}
                rows[(table, str(ident), str(field))] = {
                    **meta, "table": table, "id": str(ident), "field": str(field)}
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
    ap.add_argument("--sync-manifest", action="store_true",
                    help="sincroniza entradas do manifesto (injected) a partir do binario; somente leitura por padrao")
    ap.add_argument("--resync-manifest", action="store_true",
                    help="ressincronizacao explicita: permite atualizar `translation` do manifesto")
    a = ap.parse_args()
    if a.resync_manifest:
        a.sync_manifest = True

    try:
        import UnityPy
    except Exception as exc:
        print(f"ERRO: UnityPy indisponivel ({exc})", file=sys.stderr)
        raise SystemExit(2)

    manifest = None
    if a.manifest:
        if not os.path.exists(a.manifest):
            print(f"ERRO: manifesto nao encontrado: {a.manifest}", file=sys.stderr)
            raise SystemExit(2)
        try:
            manifest = read_manifest(a.manifest)
        except (OSError, ValueError) as exc:
            print(f"ERRO: manifesto ilegivel/corrompido ({a.manifest}): {exc}", file=sys.stderr)
            raise SystemExit(2)
        if not isinstance(manifest, dict) or not manifest:
            print(f"ERRO: manifesto vazio ou invalido: {a.manifest}", file=sys.stderr)
            raise SystemExit(2)
    entries = manifest_entries(manifest)
    expected = {(e["table"], e["id"], e["field"], int(e.get("occurrence") or 0)): e for e in entries}
    groups = manifest_groups(manifest)
    # path_id dos objetos cujo manifesto guarda lista de opcoes (Modo Foto): so
    # esses MonoBehaviour precisam ser varridos com find_lists.
    option_paths = {k[1].split(":", 1)[0] for k in expected
                    if k[0] == "PhotoMode" and ":" in k[1]}
    scan_root = package_root(a.build)
    assets = sorted(iter_assets(scan_root))
    scene_paths = sorted(iter_scenes(scan_root))
    all_paths = assets + scene_paths
    name_counts = {}
    for p in all_paths:
        b = os.path.basename(p)
        name_counts[b] = name_counts.get(b, 0) + 1

    def rel_key(p):
        return os.path.relpath(p, a.build).replace(os.sep, "/")

    manifest_tables = set((manifest or {}).get("tables", {}) or {})

    def table_name_for(p):
        b = os.path.basename(p)
        if rel_key(p) in manifest_tables:
            return rel_key(p)
        if b in manifest_tables:
            return b
        return rel_key(p) if name_counts.get(b, 0) > 1 else b

    result = {
        "ok": True,
        "build": os.path.abspath(a.build),
        "scanRoot": scan_root,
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
    if a.manifest and not expected:
        result["ok"] = False
        result["error"] = "manifesto sem registros (expected vazio)"
        if a.json:
            os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
            with open(a.json, "w", encoding="utf-8") as fh:
                json.dump(result, fh, ensure_ascii=False, indent=1)
        print(json.dumps(result, ensure_ascii=False))
        raise SystemExit(1)
    if not assets:
        result["ok"] = False
        result["error"] = "nenhum .assets encontrado no build"
        print(json.dumps(result, ensure_ascii=False))
        raise SystemExit(1)

    seen = set()
    found_text = {}
    all_fonts = []
    all_font_metrics = []
    # Texto extraido por chave (tabela pode repetir id+campo em varios nos):
    # cada ocorrencia tem a propria chave (table, id, field, occurrence).
    texts_by_key = {}
    occ_seen = {}

    def add_found(table, ident, field, text, occurrence=None):
        table = str(table or "")
        ident = str(ident if ident is not None else "")
        field = str(field or "")
        triple = (table, ident, field)
        if occurrence is None:
            occ = occ_seen.get(triple, 0)
            occ_seen[triple] = occ + 1
        else:
            occ = int(occurrence)
            occ_seen[triple] = max(occ_seen.get(triple, 0), occ + 1)
        key = (table, ident, field, occ)
        found_text[key] = text or ""
        texts_by_key.setdefault(key, set()).add(str(text or ""))
        seen.add(key)
        return key

    for path in assets:
        try:
            env = UnityPy.load(path)
        except Exception as exc:
            result["assets"].append({"file": path, "error": str(exc)[:200]})
            result["ok"] = False
            continue
        per_asset = {"file": path, "textAssets": 0, "monobehaviourTables": 0, "records": 0}
        occ_seen.clear()  # cada arquivo numera as proprias ocorrencias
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
                    add_found(name, rec.get("id"), rec.get("field"), rec.get("text"))
            elif obj.type.name == "MonoBehaviour":
                raw = obj.get_raw_data()
                if str(obj.path_id) in option_paths:
                    # Listas de opcoes no mesmo layout dos rotulos (u32+utf8), mas
                    # dentro do MonoBehaviour. Sem esta leitura a auditoria nunca
                    # conferia os `photo-option` e o manifesto os reportava como
                    # nao injetados (179 no Bloody Spell) mesmo ja estando em PT.
                    for rec in photo_option_records(raw, "PhotoMode", path, path_id=obj.path_id):
                        add_found("PhotoMode", rec["id"], rec["field"], rec.get("text"))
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
                    add_found(name, rec["id"], rec["field"], rec.get("text"))
        # Rotulos de UILabel fora de cena: o manifesto guarda
        # `table=<arquivo>.assets`, id=0x<offset>, field=label (o mesmo extrator de
        # cena rodou sobre o .assets). Sem esta releitura eles entravam em
        # `missing` e um pacote saudavel voltava ok=false (2.407 no Bloody Spell).
        try:
            with open(path, "rb") as fh:
                blob = fh.read()
            labels = scene_labels().find_labels(blob)
        except Exception:
            labels = []
        asset_table = table_name_for(path)
        label_recs = scene_labels().label_records(labels, asset_table, path)
        per_asset["labels"] = len(label_recs)
        per_asset["records"] += len(label_recs)
        for rec in label_recs:
            add_found(asset_table, rec["id"], rec["field"], rec.get("text"))
        all_fonts.extend(collect_fonts(env, path))
        all_font_metrics.extend(collect_font_metrics(env))
        result["assets"].append(per_asset)

    # 0b) rótulos de cena (level*): o manifesto guarda esses registros e antes eles
    #     nem eram relidos — entravam em `missing` e derrubavam o veredito.
    for path in scene_paths:
        try:
            with open(path, "rb") as fh:
                blob = fh.read()
        except Exception:
            continue
        table = table_name_for(path)
        occ_seen.clear()
        recs = scene_labels().label_records(scene_labels().find_labels(blob), table, path)
        recs += scene_labels().tip_records(scene_labels().find_tips(blob), table, path)
        result["assets"].append({"file": path, "scene": True, "records": len(recs)})
        for rec in recs:
            add_found(table, rec["id"], rec["field"], rec.get("text"))
    # Fontes TTF/OTF soltas: uma varredura so, fora do loop dos .assets.
    all_fonts.extend(collect_font_files(scan_root, a.font_dir))

    # 1) contagem por tabela (manifest x extraido)
    by_table = {}
    for table, ident, field, _occ in seen:
        by_table[table] = by_table.get(table, 0) + 1
    result["checks"]["recordCounts"] = {
        "byTable": by_table,
        "manifestTables": len((manifest or {}).get("tables", {})),
    }

    # 2) cada registro do manifesto existe no binario? tem a traducao?
    #    (id+campo pode repetir em varios nos: aceita se QUALQUER ocorrencia bate)
    # Relê o slot no offset do manifesto para as cenas: a varredura por âncora não
    # devolve todo rótulo, mas o offset é estável (injeção preserva o tamanho).
    # `.assets` e `level*` por nome de tabela: o id do manifesto vale para os dois
    # (rótulos de prefab no resources.assets, rótulos de cena).
    file_paths = {}
    for p in all_paths:
        file_paths[rel_key(p)] = p
        file_paths[os.path.basename(p)] = p
    found_groups = {}
    for key, text in found_text.items():
        found_groups.setdefault(key[:3], set()).add(str(text or ""))
    for triple, entry in groups.items():
        if triple in found_groups:
            continue
        path = file_paths.get(triple[0])
        if not path:
            continue
        text = slot_text(path, triple[1])
        if text is None:
            # id fossil: o slot e achado pelo texto da traducao, nao pelo offset.
            alvo = entry.get("translation")
            off = slot_by_text(path, alvo, source=(entry.get("source") or "")) if alvo else None
            text = slot_text(path, "0x%08x" % off) if off is not None else None
        if text is None:
            continue
        key = (triple[0], triple[1], triple[2], 0)
        found_text[key] = text
        texts_by_key.setdefault(key, set()).add(text)
        seen.add(key)
        found_groups.setdefault(triple, set()).add(str(text))

    scanned_tables = {k[0] for k in found_groups}
    missing, unverified, pending = classify_missing(groups, found_groups, scanned_tables)
    mismatched, synced = [], []
    for triple, entry in groups.items():
        if triple not in found_groups:
            continue
        translation = entry.get("translation")
        if translation is None:
            continue
        values = {str(v).strip() for v in found_groups.get(triple, set())}
        if str(translation).strip() in values:
            continue
        # O binario e a verdade: se ele tem uma traducao (sem CJK) e o manifesto
        # tem outra, o manifesto ficou velho entre builds — sincroniza e avisa em
        # vez de reprovar o pacote. Texto vazio / CJK no binario continua erro.
        valido = [v for v in sorted(values) if v and not CJK_RE.search(v) and not CN_PUNCT_RE.search(v)]
        # Qualquer texto sem CJK pode ser o idioma original (nao traduzido): o
        # manifesto so muda com ressincronizacao explicita; senao continua mismatch.
        if a.resync_manifest and valido and manifest is not None:
            bucket = ((manifest.get("tables") or {}).get(triple[0]) or {}).get(triple[1])
            if isinstance(bucket, dict) and isinstance(bucket.get(triple[2]), dict):
                bucket[triple[2]]["translation"] = valido[0]
                bucket[triple[2]]["synced"] = True
                synced.append({"table": triple[0], "id": triple[1], "field": triple[2],
                               "de": str(translation)[:60], "para": valido[0][:60]})
                continue
        mismatched.append({"table": triple[0], "id": triple[1], "field": triple[2],
                           "esperado": str(translation)[:80], "encontrado": sorted(values)[:2]})
    # Binario lido e texto confere = o registro FOI entregue, mesmo que o manifesto
    # tenha ficado com `injected: false` (extraido nunca injetado). Sem isso um
    # pacote saudavel tinha pendencia eterna: 179 opcoes do Modo Foto, cujo PT e
    # identico a origem e por isso nunca teve o que reescrever.
    injected_synced = []
    if a.sync_manifest and manifest is not None:
        for triple, entry in groups.items():
            if triple not in found_groups or (entry or {}).get("injected") is not False:
                continue
            translation = str((entry or {}).get("translation") or "").strip()
            if not translation or CJK_RE.search(translation) or CN_PUNCT_RE.search(translation):
                continue
            values = {str(v).strip() for v in found_groups.get(triple, set())}
            if translation not in values:
                continue
            bucket = ((manifest.get("tables") or {}).get(triple[0]) or {}).get(triple[1])
            if isinstance(bucket, dict) and isinstance(bucket.get(triple[2]), dict):
                bucket[triple[2]]["injected"] = True
                bucket[triple[2]]["injectedBy"] = "audit"
                injected_synced.append({"table": triple[0], "id": triple[1], "field": triple[2]})
    if (synced or injected_synced) and a.manifest:
        try:
            write_manifest_atomic(a.manifest, manifest)
        except Exception as exc:  # noqa: BLE001
            result["manifestWriteError"] = str(exc)[:200]
    result["checks"]["structure"] = {
        "ok": not missing and not mismatched,
        "missing": missing[:50],
        "missingTotal": len(missing),
        "mismatched": mismatched[:20],
        "mismatchedTotal": len(mismatched),
        "unverified": unverified[:20],
        "unverifiedTotal": len(unverified),
        "unverifiedTables": sorted({u["table"] for u in unverified}),
        "pendingNotInjected": pending[:20],
        "pendingNotInjectedTotal": len(pending),
        "pendingTables": sorted({p["table"] for p in pending}),
        "syncedManifest": synced[:20],
        "syncedManifestTotal": len(synced),
        "syncedInjected": injected_synced[:20],
        "syncedInjectedTotal": len(injected_synced),
        "scannedTables": len(scanned_tables),
    }

    # 3) CJK residual apenas no texto que deveria estar traduzido
    def coluna_referencia(table, field, entry=None):
        """Registro explicitamente de referência (não superfície PT-BR) ou
        coluna conhecida de referência (`ui_en`, `source_en`, `en`). Sufixo
        `_en` NÃO basta: `loadParallelTableRecords` grava o PT em `Dialog_en`."""
        entry = entry or {}
        if entry.get("reference") is True or entry.get("translate") is False:
            return True
        fl = str(field or "").strip().lower()
        return fl in ("ui_en", "source_en", "en")

    cjk_samples = []
    translated = with_accents = 0
    cjk_count = 0
    cjk_ignored = 0
    if not expected and not a.manifest:
        # Sem manifesto: ainda varre os textos extraidos (cobertura parcial).
        result["checks"]["coverage"] = {
            "partial": True, "scannedKeys": len(texts_by_key),
            "reason": "sem manifesto: varredura CJK parcial dos textos extraidos",
        }
    cjk_keys = list(expected) if expected else sorted(texts_by_key.keys())
    for key in cjk_keys:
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
                if coluna_referencia(key[0], key[2], expected.get(key)):
                    cjk_ignored += 1
                    continue
                cjk_count += 1
                if len(cjk_samples) < a.max_cjk_report:
                    cjk_samples.append({"table": key[0], "id": key[1], "field": key[2], "text": text[:120]})
    result["checks"]["cjk"] = {"ok": cjk_count == 0, "count": cjk_count,
                             "ignoredReference": cjk_ignored, "samples": cjk_samples}
    result["checks"]["accents"] = {"translated": translated, "withAccents": with_accents}

    # 4) fonte cobre os acentos?
    uniq = {}
    for font in all_fonts:
        # Nomes iguais em arquivos/path_ids diferentes nao podem se colapsar.
        uniq[(font.get("file"), font.get("path_id"), font.get("name"))] = font
    if uniq:
        result["fontCoverage"] = font_coverage(list(uniq.values()))
    # 5) métrica dos acentuados: célula CJK = avanço/bearing fora da letra base
    #    ("Ess ê ncia"). É aviso, não bloqueio: o texto está certo, o desenho não.
    result["fontMetricDrift"] = metric_summary(all_font_metrics)

    if expected and (missing or mismatched) or cjk_count:
        result["ok"] = False
    if result.get("fontCoverage", {}).get("status") in ("partial", "missing"):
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
        "unverified": result["checks"]["structure"]["unverifiedTotal"],
        "pendingNotInjected": result["checks"]["structure"]["pendingNotInjectedTotal"],
        "syncedManifest": result["checks"]["structure"]["syncedManifestTotal"],
        "syncedInjected": result["checks"]["structure"]["syncedInjectedTotal"],
        "fonts": result["fontCoverage"].get("status"),
        "metricDrift": result["fontMetricDrift"].get("drift"),
        "metricDriftStatus": result["fontMetricDrift"].get("status"),
        "json": a.json or None,
    }, ensure_ascii=False))
    if not result["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
