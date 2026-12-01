#!/usr/bin/env python3
"""unity-patch-font.py — inspeciona e injeta glifos PT-BR nas fontes Unity.

Formatos suportados:

  * ``ttf-embedded``  Font com ``m_FontData`` (TTF/OTF embutido). Usa a tabela
    ``cmap`` para achar o que falta e, com ``fontTools``, mescla os glifos do
    doador; sem ``fontTools`` (ou se a mesclagem falhar) substitui o
    ``m_FontData`` pelo doador, preservando ``m_Name`` e as métricas do objeto.
    **Métrica dos acentos**: fonte CJK guarda ``á``/``í`` como glifo de largura
    total (1 em contra ~0,5 em da letra base) — desenho centrado na célula, vão
    dos dois lados ("atr á s"). Com ``--rebuild-accents`` o ``hmtx`` volta ao
    avanço/bearing da letra base e o contorno anda o mesmo delta.
  * ``bitmap-font``   Font legado (``m_FontData`` vazio, ``m_CharacterRects`` +
    ``Texture2D``). Desenha os glifos no atlas com Pillow e adiciona entradas
    ``index/uv/vert/advance``; expande a altura do atlas para a próxima potência
    de 2 quando não há faixa livre e reescala os UVs existentes. **Métrica dos
    acentos**: todo acentuado já presente tem ``advance``/``vert.x`` alinhados
    aos da letra base (fonte asiática costuma guardar célula CJK, o que abre
    buracos no texto) e os glifos novos nascem com a métrica da letra base, não
    com a do doador. O mesmo vale para TTF (``hmtx``) e TMP (``m_Metrics``).
  * ``tmp-font``      ``MonoBehaviour`` ``TMP_FontAsset`` + atlas ``Texture2D``.
    Atualiza ``m_GlyphTable``/``m_CharacterTable`` e o atlas (experimental:
    SDF multi-channel customizado pode exigir ajuste manual). Só roda com
    ``--include-tmp``.

Segurança: **nunca** grava dentro de ``gameDir``. A saída espelha a estrutura do
jogo dentro de ``--out-dir`` (normalmente ``projects/<slug>/06_build``), com
backup do arquivo anterior e cópia do ``.resS`` correspondente.

Uso:
  python scripts/unity-patch-font.py --game-dir "<jogo>" --project-slug bloodyspell --apply
  python scripts/unity-patch-font.py --assets a.assets --out-dir temp/out --dry-run
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import io
import json
import os
import shutil
import sys
from datetime import datetime, timezone

try:
    from PIL import Image, ImageDraw, ImageFont
except Exception as exc:  # pragma: no cover - dependência do tools/env
    Image = None
    _PIL_ERROR = str(exc)

try:
    import UnityPy
except Exception:  # pragma: no cover - funções puras rodam sem UnityPy
    UnityPy = None

try:  # fontTools é opcional: sem ele, o caso TTF só substitui fontes pequenas
    from fontTools.ttLib import TTFont
    HAS_FONTTOOLS = True
except Exception:  # pragma: no cover
    HAS_FONTTOOLS = False

PT_BR_CHARS = "áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇºª«»—–…"
ACCENT_CHECK = "áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ"

# Acento -> letra base. Fontes asiáticas costumam guardar o acentuado com a
# métrica da célula CJK (avanço ~2x o da letra base e bearing deslocado), o que
# abre buracos no texto ("Cen ? rio"). Todo glifo acentuado nasce e permanece com
# a métrica da letra base; o bitmap original não é tocado.
ACCENT_BASE: dict = {}
for _acc, _base in zip("áàâãä", "aaaaa"):
    ACCENT_BASE[_acc] = _base
for _acc, _base in zip("éèêë", "eeee"):
    ACCENT_BASE[_acc] = _base
for _acc, _base in zip("íìîï", "iiii"):
    ACCENT_BASE[_acc] = _base
for _acc, _base in zip("óòôõö", "ooooo"):
    ACCENT_BASE[_acc] = _base
for _acc, _base in zip("úùûü", "uuuu"):
    ACCENT_BASE[_acc] = _base
ACCENT_BASE["ç"] = "c"
ACCENT_BASE["ñ"] = "n"
for _acc in list(ACCENT_BASE):
    if _acc.islower():
        ACCENT_BASE[_acc.upper()] = ACCENT_BASE[_acc].upper()


def base_letter(ch: str) -> str:
    """Letra base de um acentuado ('ã' -> 'a'); '' quando não é acentuado."""
    return ACCENT_BASE.get(ch, "")
DONOR_FALLBACKS = [
    "C:/Windows/Fonts/arial.ttf",
    "C:/Windows/Fonts/segoeui.ttf",
    "C:/Windows/Fonts/calibri.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/System/Library/Fonts/Supplemental/Arial.ttf",
]


# ---------------------------------------------------------------------------
# Charset
# ---------------------------------------------------------------------------

def charset_from_translations(directory: str) -> set:
    """Caracteres não-ASCII realmente usados nos JSONL traduzidos."""
    found = set()
    if not directory or not os.path.isdir(directory):
        return found
    for name in sorted(os.listdir(directory)):
        if not name.endswith(".jsonl"):
            continue
        try:
            with open(os.path.join(directory, name), "r", encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        rec = json.loads(line)
                    except Exception:
                        continue
                    for ch in str(rec.get("translation") or rec.get("text") or ""):
                        if ord(ch) > 127:
                            found.add(ch)
        except OSError:
            continue
    return found


def build_charset(extra: str = "", translated_dir: str = "") -> list:
    chars = set(PT_BR_CHARS)
    if extra:
        chars |= set(extra)
    chars |= charset_from_translations(translated_dir)
    chars = {c for c in chars if c and c.isprintable()}
    return sorted(chars)


def next_pow2(value: int) -> int:
    n = 1
    while n < value:
        n <<= 1
    return n


# ---------------------------------------------------------------------------
# TTF (cmap) — mesmo leitor de unity-validate-build.py
# ---------------------------------------------------------------------------

def ttf_codepoints(data: bytes) -> set:
    """Codepoints de um TTF/OTF (cmap formatos 4 e 12)."""
    if not data or len(data) < 12:
        return set()
    try:
        num_tables = int.from_bytes(data[4:6], "big")
        cmap_off = None
        for i in range(num_tables):
            rec = 12 + i * 16
            if rec + 16 > len(data):
                break
            if data[rec:rec + 4] == b"cmap":
                cmap_off = int.from_bytes(data[rec + 8:rec + 12], "big")
                break
        if cmap_off is None:
            return set()
        n_sub = int.from_bytes(data[cmap_off + 2:cmap_off + 4], "big")
        best = None
        for i in range(n_sub):
            rec = cmap_off + 4 + i * 8
            platform = int.from_bytes(data[rec:rec + 2], "big")
            encoding = int.from_bytes(data[rec + 2:rec + 4], "big")
            offset = int.from_bytes(data[rec + 4:rec + 8], "big")
            fmt = int.from_bytes(data[cmap_off + offset:cmap_off + offset + 2], "big")
            if fmt == 12 and (platform, encoding) in ((3, 10), (0, 4), (0, 6)):
                best = cmap_off + offset
                break
            if fmt == 4 and best is None and platform in (0, 3):
                best = cmap_off + offset
        if best is None:
            return set()
        fmt = int.from_bytes(data[best:best + 2], "big")
        points = set()
        if fmt == 4:
            seg_x2 = int.from_bytes(data[best + 6:best + 8], "big")
            seg = seg_x2 // 2
            ends = best + 14
            starts = ends + seg_x2 + 2
            for i in range(seg):
                end = int.from_bytes(data[ends + i * 2:ends + i * 2 + 2], "big")
                start = int.from_bytes(data[starts + i * 2:starts + i * 2 + 2], "big")
                if start > end or end == 0xFFFF:
                    continue
                points.update(range(start, end + 1))
        elif fmt == 12:
            groups = int.from_bytes(data[best + 12:best + 16], "big")
            for i in range(min(groups, 20000)):
                rec = best + 16 + i * 12
                start = int.from_bytes(data[rec:rec + 4], "big")
                end = int.from_bytes(data[rec + 4:rec + 8], "big")
                if end < start or end - start > 65535:
                    continue
                points.update(range(start, end + 1))
        return points
    except Exception:
        return set()


def ttf_glyph_ink(tt, gname: str, depth: int = 0) -> int:
    """Pontos de contorno de um glifo, resolvendo compostos. 0 = célula vazia.

    É o teste que separa "a letra existe" de "a letra tem desenho": fonte CJK
    costuma listar o acentuado no ``cmap`` com a célula em branco, e copiar isso
    deixa a palavra com um buraco ("Dem nio", "Irm o").
    """
    if not gname:
        return 0
    try:
        if "glyf" not in tt or gname not in tt["glyf"]:
            return 0
        glyph = tt["glyf"][gname]
        if glyph.isComposite():
            if depth > 4:
                return 0
            total = 0
            for component in glyph.components:
                total += ttf_glyph_ink(tt, component.glyphName, depth + 1)
            return total
        return len(getattr(glyph, "coordinates", []) or [])
    except Exception:
        return 0


def ttf_char_has_ink(data: bytes, ch: str) -> bool:
    """A fonte desenha essa letra? Sem fontTools, acredita no cmap."""
    if not HAS_FONTTOOLS or not data:
        return True
    try:
        tt = TTFont(io.BytesIO(data))
        return ttf_glyph_ink(tt, tt.getBestCmap().get(ord(ch))) > 0
    except Exception:
        return True


def _load_donors(donors) -> list:
    """Normaliza doadores: bytes, caminho ou lista de ``(nome, bytes)``."""
    if not HAS_FONTTOOLS or not donors:
        return []
    items = donors if isinstance(donors, (list, tuple)) else [donors]
    out = []
    for item in items:
        label, raw = "", b""
        if isinstance(item, (tuple, list)) and len(item) == 2:
            label, raw = str(item[0] or ""), item[1]
        elif isinstance(item, (bytes, bytearray)):
            raw = bytes(item)
        elif isinstance(item, str) and os.path.exists(item):
            with open(item, "rb") as fh:
                raw = fh.read()
            label = os.path.basename(item)
        if not raw:
            continue
        try:
            TTFont(io.BytesIO(raw)).getBestCmap()
        except Exception:
            continue
        out.append((label or f"doador{len(out) + 1}", raw))
    return out


def merge_glyphs_into_ttf(original: bytes, donors, codes: list):
    """Copia contornos + métricas + cmap dos doadores para a fonte original.

    O ``Merger`` do fontTools recusa fontes com tabelas/UPEM diferentes (caso
    típico de TTF CJK subsetado). Aqui os glifos são copiados um a um — inclusive
    componentes compostos — preservando ordem, ``hmtx`` e o cmap existente.

    ``donors`` aceita bytes, caminho ou lista de ``(nome, bytes)``; para cada
    letra vale o **primeiro doador com contorno de verdade**. Glifo que existe na
    fonte de destino mas está vazio (patch antigo malfeito) é reescrito, senão o
    defeito nunca se conserta.

    Devolve ``{"data", "added", "empty", "sources"}`` ou ``None`` quando não é
    seguro mesclar (CFF, erro de compilação, nenhum doador útil).
    """
    donor_list = _load_donors(donors)
    if not HAS_FONTTOOLS or not original or not donor_list or not codes:
        return None
    try:
        from fontTools.ttLib.scaleUpem import scale_upem

        base = TTFont(io.BytesIO(original))
        if "glyf" not in base:
            return None
        upem = base["head"].unitsPerEm
        loaded = []
        for label, raw in donor_list:
            try:
                dmeta = TTFont(io.BytesIO(raw))
            except Exception:
                continue
            if "glyf" not in dmeta:
                continue
            if dmeta["head"].unitsPerEm != upem:
                scale_upem(dmeta, upem)
            loaded.append((label, dmeta))
        if not loaded:
            return None
        bmap = base.getBestCmap()
        order = list(base.getGlyphOrder())
        glyphs = base["glyf"].glyphs
        metrics = base["hmtx"].metrics
        added, empty, sources = 0, [], {}

        def copy_glyph(dmeta, src_name: str, new_name: str, depth: int = 0) -> None:
            nonlocal added
            if depth > 4:
                return
            glyph = copy.deepcopy(dmeta["glyf"][src_name])
            if glyph.isComposite():
                for component in glyph.components:
                    child = f"{new_name}_{component.glyphName}"
                    copy_glyph(dmeta, component.glyphName, child, depth + 1)
                    component.glyphName = child
            if new_name not in glyphs:
                order.append(new_name)
            glyphs[new_name] = glyph
            metrics[new_name] = dmeta["hmtx"].metrics.get(src_name, (0, 0))
            added += 1

        for code in codes:
            ch = chr(code)
            old_name = bmap.get(code)
            if old_name and ttf_glyph_ink(base, old_name) > 0:
                continue  # já desenha: não mexe
            picked = None
            for label, dmeta in loaded:
                src_name = dmeta.getBestCmap().get(code)
                if src_name and ttf_glyph_ink(dmeta, src_name) > 0:
                    picked = (label, dmeta, src_name)
                    break
            if not picked:
                empty.append(ch)
                continue
            label, dmeta, src_name = picked
            target = old_name if old_name and old_name in glyphs else f"uni{code:04X}"
            copy_glyph(dmeta, src_name, target)
            sources[ch] = label
            # acentuado herda o avanço da letra base (o doador pode trazer um
            # avanço próprio, que desalinha o acento em relação à palavra)
            letter = base_letter(ch)
            base_name = bmap.get(ord(letter)) if letter else None
            if base_name and target in metrics and base_name in metrics:
                metrics[target] = (metrics[base_name][0], metrics[target][1])
            for table in base["cmap"].tables:
                if table.isUnicode():
                    table.cmap[code] = target
        if not added:
            return {"data": None, "added": 0, "empty": empty, "sources": sources} if empty else None
        base.setGlyphOrder(order)
        base["maxp"].numGlyphs = len(order)
        try:
            base["post"].formatType = 3.0
        except Exception:
            pass
        buf = io.BytesIO()
        base.save(buf)
        data = buf.getvalue()
        before = ttf_codepoints(original)
        after = ttf_codepoints(data)
        if not before.issubset(after):
            return None
        if not {int(c) for c in codes}.issubset(after):
            return None
        return {"data": data, "added": added, "empty": empty, "sources": sources}
    except Exception:
        return None


def patch_ttf_bytes(original: bytes, missing: list, donors):
    """Mescla os glifos dos doadores no TTF embutido.

    Retorna ``(bytes, strategy, stillMissing, emptyGlyphs, sources)``. Nunca troca
    uma fonte grande/CJK inteira pelo doador (isso apagaria o idioma original): a
    substituição só acontece em fontes pequenas cujo conjunto de codepoints já
    está contido no doador.
    """
    donor_list = _load_donors(donors)
    if not donor_list:
        return original, "none", list(missing), [], {}
    have = ttf_codepoints(original)
    donor_points = set()
    for _label, raw in donor_list:
        donor_points |= ttf_codepoints(raw)
    still = [c for c in missing if ord(c) not in donor_points and ord(c) not in have]
    codes = [ord(c) for c in missing]
    merged = merge_glyphs_into_ttf(original, donor_list, codes)
    if merged and merged.get("data"):
        return (merged["data"], "merge-glyphs", still, list(merged.get("empty") or []),
                merged.get("sources") or {})
    if merged is not None and merged.get("empty"):
        # nenhuma letra ganhou contorno: não vale trocar a fonte pelo doador
        return original, "merge-empty", list(missing), list(merged.get("empty") or []), {}
    if len(have) <= 512 and have.issubset(donor_points):
        return donor_list[0][1], "replace-with-donor", still, [], {}
    return original, "merge-failed", list(missing), [], {}


# ---------------------------------------------------------------------------
# Glifos (Pillow)
# ---------------------------------------------------------------------------

def pick_donor(path: str = "") -> str:
    if path and os.path.exists(path):
        return path
    for candidate in DONOR_FALLBACKS:
        if os.path.exists(candidate):
            return candidate
    return ""


def fit_font(donor_path: str, ascent: float):
    size = max(8, int(round(ascent)) + 1)
    font = ImageFont.truetype(donor_path, size)
    for _ in range(3):
        asc = font.getmetrics()[0]
        if asc == int(round(ascent)):
            break
        size = max(6, size + (int(round(ascent)) - asc))
        font = ImageFont.truetype(donor_path, size)
    return font


def render_glyph(ch: str, font) -> dict:
    ascent = font.getmetrics()[0]
    x0, y0, x1, y1 = font.getbbox(ch)
    w = max(1, x1 - x0)
    h = max(1, y1 - y0)
    glyph = Image.new("L", (w, h), 0)
    ImageDraw.Draw(glyph).text((-x0, -y0), ch, fill=255, font=font)
    return {
        "char": ch, "image": glyph,
        "bearing_x": float(x0), "top": float(ascent - y0),
        "width": float(w), "height": float(h),
        "advance": float(round(font.getlength(ch), 2)),
    }


# ---------------------------------------------------------------------------
# Atlas: faixa livre, empacotamento e expansão
# ---------------------------------------------------------------------------

INK_THRESHOLD = 8


def _alpha_bytes(img) -> bytes:
    return img.convert("RGBA").getchannel("A").tobytes()


def find_free_band(alpha_bytes: bytes, W: int, H: int, need_h: int, need_w: int, margin: int = 2):
    """Primeira faixa de linhas livres com largura suficiente (top-down)."""
    row_ink = [max(alpha_bytes[y * W:(y + 1) * W]) > INK_THRESHOLD for y in range(H)]
    y = 0
    while y < H:
        if row_ink[y]:
            y += 1
            continue
        start = y
        while y < H and not row_ink[y]:
            y += 1
        band_h = y - start
        if band_h < need_h + margin * 2:
            continue
        top = start + margin
        rows = range(top, min(top + need_h, H))
        run = 0
        for x in range(W):
            ink = False
            for yy in rows:
                if alpha_bytes[yy * W + x] > INK_THRESHOLD:
                    ink = True
                    break
            run = 0 if ink else run + 1
            if run >= need_w + margin * 2:
                return (x - run + 1 + margin, top)
    return None


def layout_rows(glyphs: list, usable_w: int, margin: int) -> list:
    """Distribui os glifos em linhas que caibam na largura do atlas.

    Sem isso, atlas estreito (ex.: 256 px) recebia todos os glifos numa linha só
    e o placement passava da largura — uv.x > 1, célula inexistente e o acento
    aparecia vazio no jogo.
    """
    rows, cur, cur_w, cur_h = [], [], 0, 0
    for g in glyphs:
        w = int(g["width"]) + margin
        h = int(g["height"])
        if cur and cur_w + w > usable_w:
            rows.append((cur, cur_h))
            cur, cur_w, cur_h = [], 0, 0
        cur.append(g)
        cur_w += w
        cur_h = max(cur_h, h)
    if cur:
        rows.append((cur, cur_h))
    return rows


def pack_glyphs(img, glyphs: list, margin: int = 2, max_side: int = 8192,
                allow_resize: bool = False) -> dict:
    """Desenha os glifos numa faixa livre; **sem folga, recusa** em vez de crescer.

    Crescer o atlas por conta própria foi o que quebrou o jogo na 0.27.x: o
    ``resources.assets`` do build terminou com o atlas de ``font_small``
    2048x4096 e a imagem original **duplicada** nas duas metades, então todo
    texto que usa essas fontes bitmap saiu invisível (Modo Foto em branco).
    Por isso o padrão é não crescer: quem chama recebe ``noRoom`` com os
    caracteres que não couberam e decide (relatando) o que fazer. Com
    ``allow_resize`` o atlas cresce e o chamador **confere com tinta** se as UVs
    antigas continuam em cima do desenho antes de aceitar o resultado.
    """
    if not glyphs:
        return {"image": img, "placements": [], "resized": False, "scale": 1.0, "noRoom": []}
    W, H = img.size
    max_side = max(max_side, W + 2 * margin)
    need_w = max(1, W - 2 * margin)
    rows = layout_rows(glyphs, need_w, margin)
    need_h = sum(h for _, h in rows) + margin * (len(rows) + 1)
    alpha = _alpha_bytes(img)
    spot = find_free_band(alpha, W, H, need_h, need_w, margin)
    old_h = H
    resized = False
    if spot is None:
        if not allow_resize:
            return {"image": img, "placements": [], "resized": False, "scale": 1.0,
                    "noRoom": [g["char"] for g in glyphs]}
        new_h = min(max_side, next_pow2(H + need_h + margin * 4))
        if new_h <= H:
            raise ValueError(f"atlas {W}x{H} sem espaço e no limite de {max_side}px")
        bigger = Image.new(img.mode, (W, new_h), (0, 0, 0, 0) if img.mode == "RGBA" else 0)
        bigger.paste(img, (0, 0))
        img = bigger
        H = new_h
        resized = True
        spot = (margin, old_h + margin)
    x = margin
    y = spot[1]
    placements = []
    for row, _row_h in rows:
        row_x = x
        row_bottom = 0
        for g in row:
            w, h = int(g["width"]), int(g["height"])
            layer = Image.new("RGBA", (w, h), (255, 255, 255, 0))
            layer.putalpha(g["image"])
            img.paste(layer, (row_x, y), layer)
            placements.append({**{k: v for k, v in g.items() if k != "image"}, "x": row_x, "y": y, "w": w, "h": h})
            row_x += w + margin
            row_bottom = max(row_bottom, h)
        y += row_bottom + margin
    return {"image": img, "placements": placements, "resized": resized, "scale": old_h / H}


# ---------------------------------------------------------------------------
# Fontes
# ---------------------------------------------------------------------------

def font_line_metrics(rects) -> dict:
    usable = [r for r in rects if abs(float(r.vert.height)) > 2]
    if not usable:
        return {"ascent": 14.0, "descent": 4.0, "line": 18.0}
    ascent = max(float(r.vert.y) for r in usable)
    bottom = min(float(r.vert.y + r.vert.height) for r in usable)
    return {"ascent": ascent, "descent": abs(bottom), "line": ascent + abs(bottom)}


def accent_metric_drift(rects) -> list:
    """Acentos cujo advance/vert.x difere da letra base (só diagnóstico)."""
    idx = {int(r.index): r for r in rects}
    drift = []
    for acc, base in ACCENT_BASE.items():
        r = idx.get(ord(acc))
        b = idx.get(ord(base))
        if r is None or b is None:
            continue
        old_adv, old_x = float(r.advance), float(r.vert.x)
        new_adv, new_x = float(b.advance), float(b.vert.x)
        if abs(old_adv - new_adv) < 0.5 and abs(old_x - new_x) < 0.5:
            continue
        drift.append({"char": acc, "advance": new_adv, "bearingX": new_x,
                      "oldAdvance": old_adv, "oldBearingX": old_x})
    return drift


def _open_embedded_ttf(data: bytes):
    """TTFont tolerante: fonte chinesa antiga costuma vir com vmtx/vhea truncado.

    Essas duas tabelas não são usadas por renderização horizontal; sem removê-las
    do leitor o ``fontTools`` explode ao montar o glyph set.
    """
    tt = TTFont(io.BytesIO(data), lazy=True)
    tables = getattr(getattr(tt, "reader", None), "tables", None)
    if isinstance(tables, dict):
        for tag in ("vmtx", "vhea"):
            tables.pop(tag, None)
    return tt


def ttf_accent_drift(data: bytes) -> list:
    """Acentos do TTF com avanço/bearing de célula CJK em vez do da letra base."""
    if not data or not HAS_FONTTOOLS:
        return []
    try:
        tt = _open_embedded_ttf(bytes(data))
        cmap = tt.getBestCmap()
        hmtx = tt["hmtx"]
    except Exception:
        return []
    drift = []
    for acc, base in ACCENT_BASE.items():
        ga, gb = cmap.get(ord(acc)), cmap.get(ord(base))
        if not ga or not gb:
            continue
        try:
            aw, alsb = hmtx[ga]
            bw, blsb = hmtx[gb]
        except Exception:
            continue
        # Só o avanço denuncia a célula CJK: fonte chinesa guarda o acentuado em
        # 1 em (≈2x o da letra base). Acento de fonte latina fica perto do avanço
        # da base (Arial: í 569 x i 455, 1,25x) — bearing próprio é desenho, não
        # defeito, e não pode ser reescrito.
        if aw < bw * 1.5:
            continue
        drift.append({"char": acc, "advance": bw, "bearingX": blsb,
                      "oldAdvance": aw, "oldBearingX": alsb})
    return drift


def normalize_ttf_metrics(data: bytes) -> tuple:
    """Alinha avanço/bearing dos acentuados ao da letra base dentro do TTF.

    Fonte CJK desenha ``á`` numa célula de 1 em enquanto ``a`` avança ~0,5 em: o
    glifo fica centrado e o texto abre vão de um lado e do outro ("atr á s",
    "fam í lia"). Aqui só a métrica muda: o contorno do acentuado anda o delta do
    bearing e o ``hmtx`` volta a apontar para o avanço da letra base. Devolve
    ``(bytes, corrigidos)`` e preserva a fonte quando não há o que corrigir.
    """
    if not data or not HAS_FONTTOOLS:
        return data, []
    drift = ttf_accent_drift(data)
    if not drift:
        return data, []
    try:
        tt = _open_embedded_ttf(bytes(data))
        cmap = tt.getBestCmap()
        hmtx = tt["hmtx"]
        glyf = tt["glyf"]
    except Exception:
        return data, []
    fixed = []
    for item in drift:
        acc = item["char"]
        try:
            ga = cmap[ord(acc)]
            gb = cmap[ord(ACCENT_BASE[acc])]
            _, alsb = hmtx[ga]
            bw, blsb = hmtx[gb]
            glyph = glyf[ga]
            delta = blsb - alsb
            if glyph.isComposite():
                for comp in glyph.components:
                    comp.x = int(round(comp.x + delta))
            elif glyph.numberOfContours > 0:
                glyph.coordinates.translate((delta, 0))
            glyph.recalcBounds(glyf)
            hmtx[ga] = (bw, blsb)
        except Exception:
            continue
        fixed.append(item)
    if not fixed:
        return data, []
    try:
        buf = io.BytesIO()
        tt.save(buf)
        new = buf.getvalue()
    except Exception:
        return data, []
    if not ttf_codepoints(bytes(data)).issubset(ttf_codepoints(new)):
        return data, []
    return new, fixed


def normalize_bitmap_metrics(rects) -> list:
    """Alinha advance/vert.x dos acentuados aos da letra base (bitmap intacto).

    Roda sempre antes de injetar: o build seguinte não desfaz o alinhamento já
    aplicado no jogo, e o resultado é idempotente (0 ajustes quando já correto).
    """
    drift = accent_metric_drift(rects)
    if not drift:
        return []
    idx = {int(r.index): r for r in rects}
    for item in drift:
        base = idx[ord(ACCENT_BASE[item["char"]])]
        idx[ord(item["char"])].advance = base.advance
        idx[ord(item["char"])].vert.x = base.vert.x
    return drift


def inline_texture(tex) -> bool:
    """Embuti o atlas no .assets em vez de deixar no .resS.

    O .resS do jogo tem 3,8 GB e não viaja no pacote: glifo escrito nele some
    quando o build apaga a cópia (era a causa de "Dem nio" e do acento vazio).
    Com m_StreamData zerado, o Unity lê os pixels do próprio .assets, que já
    viaja inteiro como `replace_file`.
    """
    sd = getattr(tex, "m_StreamData", None)
    if sd is None:
        return False
    path = getattr(sd, "path", "") or ""
    if not path and not getattr(sd, "size", 0):
        return False
    try:
        sd.path = ""
        sd.offset = 0
        sd.size = 0
    except Exception:
        return False
    return True


def cell_has_ink(img, rect) -> bool:
    """Diz se a célula do atlas apontada pelo CharacterInfo tem pixels.

    Fonte asiática registra o acentuado com uma célula vazia (ou CJK larga): o
    registro existe, o glifo não. Sem esta checagem o injetor considerava o
    caractere "presente" e o jogo mostrava buraco ("Dem nio") ou letra fora do
    estilo ("Essê ncia").
    """
    W, H = img.size
    u = rect.uv
    x0 = int(round(u.x * W))
    y0 = int(round((1 - max(u.y, u.y + u.height)) * H))
    w = int(round(abs(u.width) * W))
    h = int(round(abs(u.height) * H))
    if w <= 0 or h <= 0 or x0 < 0 or y0 < 0 or x0 + w > W or y0 + h > H:
        return False
    cell = img.crop((x0, y0, x0 + w, y0 + h))
    alpha = cell.split()[3] if cell.mode == "RGBA" else cell.convert("L")
    return alpha.point(lambda a: 255 if a > INK_THRESHOLD else 0).getbbox() is not None


def cell_has_ink_uv(img, ux: float, uy: float, uw: float, uh: float) -> bool:
    """Igual a ``cell_has_ink``, mas com UVs explícitas (testa um mapeamento)."""
    W, H = img.size
    x0 = int(round(ux * W))
    y0 = int(round((1 - max(uy, uy + uh)) * H))
    w = int(round(abs(uw) * W))
    h = int(round(abs(uh) * H))
    if w <= 0 or h <= 0 or x0 < 0 or y0 < 0 or x0 + w > W or y0 + h > H:
        return False
    cell = img.crop((x0, y0, x0 + w, y0 + h))
    alpha = cell.split()[3] if cell.mode == "RGBA" else cell.convert("L")
    return alpha.point(lambda a: 255 if a > INK_THRESHOLD else 0).getbbox() is not None


def choose_uv_map(img, uvs: list, sx: float, sy: float, dv: float) -> dict:
    """Escolhe como remapear as UVs antigas depois de crescer o atlas.

    Há duas convenções possíveis para onde a imagem antiga parou no atlas novo:
    colada no topo (só escala ``sy``) ou na base (escala + deslocamento ``dv``).
    Em vez de adivinhar, testa as duas nos glifos já existentes e fica com a que
    deixa tinta na célula — é a checagem de "não dobrar sem reposicionar o
    conteúdo". ``uvs`` é ``[(ux, uy, uw, uh)]``; devolve o mapa escolhido.
    """
    best = None
    for mode, shift in (("scale", 0.0), ("shift", dv)):
        score = sum(
            1 for (ux, uy, uw, uh) in uvs
            if cell_has_ink_uv(img, ux * sx, uy * sy + shift, uw * sx, uh * sy)
        )
        cand = {"mode": mode, "verified": score, "checked": len(uvs), "shift": shift}
        if best is None or score > best["verified"]:
            best = cand
    assert best is not None
    best["ok"] = bool(uvs) and best["verified"] >= max(1, int(len(uvs) * 0.8))
    return best


def patch_bitmap_font(font, tex, chars: list, donor_path: str = "", apply: bool = True,
                      margin: int = 2, max_side: int = 8192, rebuild: bool = False,
                      allow_resize: bool = False) -> dict:
    """Injeta glifos no atlas de um Font legado (m_CharacterRects + Texture2D).

    Antes de injetar, alinha advance/vert.x de todo acentuado já presente ao da
    letra base (o build não regride o ajuste) e os glifos novos nascem com essa
    mesma métrica em vez da métrica do doador.

    Três casos contam como "precisa injetar": (1) sem CharacterInfo; (2) com
    CharacterInfo mas célula vazia no atlas; (3) `rebuild` — acentuado existente
    que veio da célula CJK (traço/afastamento diferente) e deve ser redesenhado
    com a métrica da letra base.
    """
    rects = list(getattr(font, "m_CharacterRects", None) or [])
    present = {int(r.index) for r in rects}
    by_index = {int(r.index): r for r in rects}
    try:
        atlas = tex.image if tex is not None else None
    except Exception:
        atlas = None
    missing = [c for c in chars if ord(c) not in present]
    blank = [c for c in chars if ord(c) in present and atlas is not None
             and not cell_has_ink(atlas, by_index[ord(c)])]
    rebuilt = [c for c in chars if rebuild and ord(c) in present and c in ACCENT_BASE]
    todo: list = []
    for c in missing + blank + rebuilt:
        if c not in todo:
            todo.append(c)
    # O diagnóstico de métrica olha o estado ANTERIOR à injeção: um acentuado que
    # vai ser redesenhado ainda aparece no relatório (era "á" com avanço CJK).
    drift_all = accent_metric_drift(rects)
    drop: set = set()
    if todo:
        drop = {ord(c) for c in todo if ord(c) in present}
        rects = [r for r in rects if int(r.index) not in drop]
    result = {"type": "bitmap-font", "glyphs": len(rects), "present": len(present),
              "missing": missing, "blank": blank, "rebuilt": rebuilt,
              "injected": 0, "fixedMetrics": 0, "metricDrift": [],
              "stillMissing": [c for c in chars if ord(c) not in present], "resized": False,
              "atlas": None, "strategy": "atlas-glyphs"}
    result["metricDrift"] = [d["char"] for d in drift_all]
    if apply and drift_all:
        result["fixedMetrics"] = len(normalize_bitmap_metrics(rects))
    # Idempotência: nada faltando, nenhuma célula vazia e nada para redesenhar =
    # o build não pode reinjetar. Sem escrever, uma segunda passada sobre o mesmo
    # .assets devolve bytes idênticos.
    result["idempotent"] = not todo
    result["noRoom"] = []
    if not todo or not apply:
        return result
    if tex is None:
        result["error"] = "font sem Texture2D vinculada"
        return result
    if Image is None:  # pragma: no cover
        result["error"] = f"Pillow indisponível: {_PIL_ERROR}"
        return result
    donor = pick_donor(donor_path)
    if not donor:
        result["error"] = "nenhuma fonte doadora encontrada (passe --donor-font)"
        return result
    metrics = font_line_metrics(rects)
    font_pil = fit_font(donor, metrics["ascent"])
    glyphs = [render_glyph(c, font_pil) for c in todo]
    img = tex.image
    if img is None:  # pragma: no cover
        result["error"] = "não foi possível ler o atlas"
        return result
    if img.mode != "RGBA":
        img = img.convert("RGBA")
    old_w, old_h = img.size
    packed = pack_glyphs(img, glyphs, margin=margin, max_side=max_side,
                         allow_resize=allow_resize)
    new_img = packed["image"]
    W, H = new_img.size
    resized = packed["resized"]
    if not packed["placements"]:
        # Sem folga no atlas: nada é desenhado e o arquivo não é regravado. Dobrar
        # o atlas sem reposicionar o conteúdo deixa todo texto invisível.
        result.update({
            "injected": 0, "resized": False, "noRoom": packed.get("noRoom") or [],
            "stillMissing": [c for c in chars if ord(c) not in present],
            "atlas": {"width": W, "height": H, "oldWidth": old_w, "oldHeight": old_h},
            "note": "atlas sem folga: glifo recusado em vez de dobrar o atlas",
        })
        return result
    uv_map = None
    if resized:
        sx, sy = old_w / W, old_h / H
        dv = (H - old_h) / H
        passo = max(1, len(rects) // 60)
        amostra = [(r.uv.x, r.uv.y, r.uv.width, r.uv.height) for r in rects[::passo]][:60]
        uv_map = choose_uv_map(new_img, amostra, sx, sy, dv)
        if not uv_map["ok"]:
            result.update({
                "injected": 0, "resized": False, "uvMap": uv_map,
                "noRoom": [g["char"] for g in glyphs],
                "stillMissing": [c for c in chars if ord(c) not in present],
                "note": "atlas cresceu e os glifos antigos saíram do lugar: descartado",
            })
            return result
        result["uvMap"] = uv_map
        for r in rects:
            r.uv.x *= sx
            r.uv.width *= sx
            r.uv.y = r.uv.y * sy + uv_map["shift"]
            r.uv.height *= sy
    template = rects[0] if rects else None
    base_idx = {int(r.index): r for r in rects}
    added = []
    for p in packed["placements"]:
        entry = copy.deepcopy(template)
        entry.index = ord(p["char"])
        entry.uv.x = p["x"] / W
        # Unity guarda uv.y como a borda de BAIXO do glifo com altura negativa:
        # o topo em coordenadas de imagem é `p.y`, então V = (H - p.y)/H. Com
        # `H - (p.y + h)` o glifo ficava espelhado e a célula saía vazia no jogo
        # (era o `ô` sumido em "Dem nio" e o acento fora de estilo).
        entry.uv.y = (H - p["y"]) / H
        entry.uv.width = p["w"] / W
        entry.uv.height = -p["h"] / H
        base = base_idx.get(ord(base_letter(p["char"]))) if base_letter(p["char"]) else None
        # acentuado nasce com o bearing/avanço da letra base, nunca com o do doador
        entry.vert.x = base.vert.x if base is not None else p["bearing_x"]
        entry.vert.y = p["top"]
        entry.vert.width = p["w"]
        entry.vert.height = -p["h"]
        entry.advance = base.advance if base is not None else p["advance"]
        entry.flipped = False
        rects.append(entry)
        present.add(entry.index)
        added.append({"index": entry.index, "char": p["char"],
                      "pixels": [p["x"], p["y"], p["w"], p["h"]],
                      "advance": float(entry.advance), "bearingX": float(entry.vert.x),
                      "uv": [round(entry.uv.x, 6), round(entry.uv.y, 6)]})
    rects.sort(key=lambda r: int(r.index))
    font.m_CharacterRects = rects
    tex.image = new_img
    inline_texture(tex)
    if hasattr(tex, "m_Width"):
        tex.m_Width = W
    if hasattr(tex, "m_Height"):
        tex.m_Height = H
    result.update({
        "injected": len(added), "stillMissing": [c for c in chars if ord(c) not in present],
        "resized": resized, "added": added[:60], "metricDrift": [],
        "atlas": {"width": W, "height": H, "oldWidth": old_w, "oldHeight": old_h},
    })
    return result


def patch_ttf_font(font, chars: list, donor_path: str = "", apply: bool = True,
                   rebuild: bool = False, extra_donors=None) -> dict:
    original = bytes(getattr(font, "m_FontData", []) or b"")
    # Antes de injetar o que falta: acento com célula CJK abre vão na palavra.
    # Só com --rebuild-accents (project.json: fontRebuildAccents).
    drift = ttf_accent_drift(original) if rebuild else []
    fixed: list = []
    data_base = original
    if apply and drift:
        normalizado, fixed = normalize_ttf_metrics(original)
        if fixed:
            data_base = normalizado
            setattr(font, "m_FontData", list(data_base))
    present = ttf_codepoints(data_base)
    # Letra no cmap com célula vazia também conta como faltando (fonte CJK lista o
    # acentuado sem contorno): sem isto, um patch antigo vazio nunca é refeito.
    missing = [c for c in chars
               if ord(c) not in present or (c.isalpha() and not ttf_char_has_ink(data_base, c))]
    result = {"type": "ttf-embedded", "glyphs": len(present), "present": len(present),
              "missing": missing, "injected": 0, "stillMissing": missing,
              "idempotent": not missing, "emptyGlyphs": [],
              "strategy": "fonttools-merge" if HAS_FONTTOOLS else "donor-replace",
              "metricDrift": [d["char"] for d in drift], "fixedMetrics": len(fixed)}
    if fixed:
        result["strategy"] = "metrics-normalized"
        result["bytes"] = len(data_base)
    if not missing or not apply:
        return result
    donors = []
    main_donor = pick_donor(donor_path)
    if main_donor:
        donors.append(main_donor)
    for item in (extra_donors or []):
        donors.append(item)
    if not donors:
        result["error"] = "nenhuma fonte doadora encontrada (passe --donor-font)"
        return result
    data, strategy, still, empty, sources = patch_ttf_bytes(data_base, missing, donors)
    result["strategy"] = strategy
    if empty:
        result["emptyGlyphs"] = list(empty)
    if sources:
        result["glyphSources"] = sources
    if data == data_base:
        result["error"] = ("não foi possível mesclar os glifos do doador sem perder os glifos "
                           "originais (fonte grande/CJK?); a fonte foi preservada")
        result["stillMissing"] = still or list(missing)
        return result
    # O glifo mesclado herda a métrica do DOADOR: doador CJK devolve o acentuado
    # com avanço de célula (1 em) e o vão volta na palavra. Normaliza de novo,
    # agora sobre o resultado do merge.
    merged_norm, merged_fixed = normalize_ttf_metrics(bytes(data))
    if merged_fixed:
        data = merged_norm
        result["fixedMetrics"] = int(result.get("fixedMetrics") or 0) + len(merged_fixed)
        result["metricDriftMerged"] = [d["char"] for d in merged_fixed]
    setattr(font, "m_FontData", list(data))
    after = ttf_codepoints(bytes(data))
    blank = [c for c in missing if c.isalpha() and ord(c) in after
             and not ttf_char_has_ink(bytes(data), c)]
    result.update({
        "injected": len([c for c in missing if ord(c) in after and c not in blank]),
        "stillMissing": [c for c in chars
                         if ord(c) not in after or (c.isalpha() and c in blank)],
        "emptyGlyphs": blank,
        "strategy": strategy, "bytes": len(data), "donor": os.path.basename(main_donor or ""),
    })
    return result


def tmp_codepoints(mb) -> set:
    points = set()
    for entry in getattr(mb, "m_CharacterTable", None) or []:
        try:
            points.add(int(entry.m_Unicode))
        except Exception:
            continue
    return points


def patch_tmp_font(mb, tex, chars: list, donor_path: str = "", apply: bool = True,
                   margin: int = 2, max_side: int = 8192) -> dict:
    """Injeta glifos num TMP_FontAsset estático (experimental)."""
    present = tmp_codepoints(mb)
    missing = [c for c in chars if ord(c) not in present]
    face = getattr(mb, "m_FaceInfo", None)
    result = {"type": "tmp-font", "glyphs": len(present), "present": len(present),
              "missing": missing, "injected": 0, "stillMissing": missing, "strategy": "tmp-atlas"}
    if not missing or not apply:
        return result
    if tex is None:
        result["error"] = "TMP_FontAsset sem atlas em m_AtlasTextures"
        return result
    donor = pick_donor(donor_path)
    if not donor:
        result["error"] = "nenhuma fonte doadora encontrada (passe --donor-font)"
        return result
    glyphs_table = getattr(mb, "m_GlyphTable", None)
    char_table = getattr(mb, "m_CharacterTable", None)
    if not glyphs_table or not char_table:
        result["error"] = "m_GlyphTable/m_CharacterTable ausentes"
        return result
    ascent = float(getattr(face, "m_AscentLine", 0) or 0) or float(getattr(face, "m_PointSize", 16) or 16)
    font_pil = fit_font(donor, ascent)
    glyphs = [render_glyph(c, font_pil) for c in missing]
    img = tex.image
    if img.mode != "RGBA":
        img = img.convert("RGBA")
    old_w, old_h = img.size
    packed = pack_glyphs(img, glyphs, margin=margin, max_side=max_side)
    new_img = packed["image"]
    W, H = new_img.size
    resized = packed["resized"]
    if resized:
        sx, sy = old_w / W, old_h / H
        for g in glyphs_table:
            try:
                r = g.m_GlyphRect
                r.x = int(r.x * sx)
                r.y = int(r.y * sy)
                r.width = max(1, int(r.width * sx))
                r.height = max(1, int(r.height * sy))
            except Exception:
                continue
    next_index = 1 + max([int(g.m_Index) for g in glyphs_table] + [0])
    g_template = glyphs_table[0] if glyphs_table else None
    c_template = char_table[0] if char_table else None
    # mapa unicode -> glifo, para o acentuado herdar a métrica da letra base
    glyph_by_index = {}
    for g in glyphs_table:
        try:
            glyph_by_index[int(g.m_Index)] = g
        except Exception:
            continue
    base_glyph = {}
    for c in char_table:
        try:
            ch = chr(int(c.m_Unicode))
            g = glyph_by_index.get(int(c.m_GlyphIndex))
        except Exception:
            continue
        if g is not None:
            base_glyph[ch] = g
    added = 0
    for p in packed["placements"]:
        if g_template is None or c_template is None:
            break
        g = copy.deepcopy(g_template)
        g.m_Index = next_index
        g.m_GlyphRect.x = p["x"]
        g.m_GlyphRect.y = H - (p["y"] + p["h"])
        g.m_GlyphRect.width = p["w"]
        g.m_GlyphRect.height = p["h"]
        base = base_glyph.get(base_letter(p["char"])) if base_letter(p["char"]) else None
        try:
            g.m_Metrics.m_Width = p["width"]
            g.m_Metrics.m_Height = p["height"]
            g.m_Metrics.m_HorizontalAdvance = (base.m_Metrics.m_HorizontalAdvance
                                               if base is not None else p["advance"])
            g.m_Metrics.m_HorizontalBearingX = (base.m_Metrics.m_HorizontalBearingX
                                                if base is not None else p["bearing_x"])
            g.m_Metrics.m_HorizontalBearingY = p["top"]
        except Exception:
            pass
        try:
            g.m_Scale = 0
        except Exception:
            pass
        glyphs_table.append(g)
        c = copy.deepcopy(c_template)
        c.m_Unicode = ord(p["char"])
        c.m_GlyphIndex = next_index
        char_table.append(c)
        next_index += 1
        added += 1
        present.add(ord(p["char"]))
    tex.image = new_img
    inline_texture(tex)
    if hasattr(tex, "m_Width"):
        tex.m_Width = W
    if hasattr(tex, "m_Height"):
        tex.m_Height = H
    if face is not None and resized:
        try:
            face.m_AtlasWidth = W
            face.m_AtlasHeight = H
        except Exception:
            pass
    try:
        used = getattr(mb, "m_UsedGlyphRects", None)
        if used:
            for p in packed["placements"]:
                entry = copy.deepcopy(used[0])
                entry.m_X = p["x"]
                entry.m_Y = H - (p["y"] + p["h"])
                entry.m_Width = p["w"]
                entry.m_Height = p["h"]
                used.append(entry)
    except Exception:
        pass
    result.update({"injected": added, "stillMissing": [c for c in chars if ord(c) not in present],
                   "resized": resized, "atlas": {"width": W, "height": H, "oldWidth": old_w, "oldHeight": old_h}})
    return result


# ---------------------------------------------------------------------------
# Descoberta / I/O
# ---------------------------------------------------------------------------

def project_dir_root() -> str:
    return os.environ.get("AUTOLOCALIZE_PROJECTS") or os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "projects")


def find_assets(game_dir: str, project_slug: str, explicit: list, limit: int = 0) -> list:
    if explicit:
        return [os.path.abspath(p) for p in explicit if os.path.exists(p)]
    candidates = []
    if project_slug:
        meta_path = os.path.join(project_dir_root(), project_slug, "project.json")
        try:
            with open(meta_path, "r", encoding="utf-8") as fh:
                meta = json.load(fh)
            for f in (meta.get("textSurfaces") or {}).get("files") or []:
                rel = f.get("relative")
                if rel:
                    p = os.path.join(game_dir, rel)
                    if os.path.exists(p) and p.endswith(".assets"):
                        candidates.append(p)
            # fontExtraAssets: fonte fora do resources.assets (menus, carregamento)
            # também precisa entrar aqui — sem isso `patch_font` sozinho nunca
            # corrigia sharedassets*, só o build de offsets.
            for rel in meta.get("fontExtraAssets") or []:
                p = rel if os.path.isabs(rel) else os.path.join(game_dir, rel)
                if os.path.exists(p) and p.endswith(".assets"):
                    candidates.append(p)
        except Exception:
            pass
    if not candidates and game_dir and os.path.isdir(game_dir):
        for base, _dirs, files in os.walk(game_dir):
            for name in files:
                if name.endswith(".assets"):
                    candidates.append(os.path.join(base, name))
    seen, out = set(), []
    for p in candidates:
        if p not in seen:
            seen.add(p)
            out.append(p)
    return out[:limit] if limit else out


def load_assets(path: str):
    res = path + ".resS"
    return UnityPy.load(path, res) if os.path.exists(res) else UnityPy.load(path)


def save_assets(sf, out_path: str) -> dict:
    data = sf.save()
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    backup = ""
    if os.path.exists(out_path):
        backup = out_path + ".bak"
        shutil.copy2(out_path, backup)
    with open(out_path, "wb") as fh:
        fh.write(data)
    return {"path": out_path, "bytes": len(data), "md5": hashlib.md5(data).hexdigest(), "backup": backup}


def copy_companions(assets_path: str, out_assets: str) -> list:
    copied = []
    for suffix in (".resS", ".resource"):
        src = assets_path + suffix
        if not os.path.exists(src):
            continue
        dst = out_assets + suffix
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.abspath(src) == os.path.abspath(dst):
            # mesma pasta (--assets/--out-dir iguais): nada a copiar
            copied.append(dst)
            continue
        if os.path.exists(dst):
            shutil.copy2(dst, dst + ".bak")
        shutil.copy2(src, dst)
        copied.append(dst)
    return copied


def reset_fonts_from_pristine(sf, pristine_path: str) -> dict:
    """Devolve Font e atlas de fonte ao estado pristino, sem tocar no resto.

    O ``build_offset_patch`` roda ``patch_font`` no mesmo ``06_build/patch`` a
    cada build. Rodar sobre o arquivo já patchado era o defeito: os mesmos 26
    glifos eram reinjetados, o atlas crescia/duplicava a cada rodada (a imagem
    original apareceu duas vezes num atlas 2048x4096) e todo texto daquelas
    fontes bitmap sumia. Aqui só os objetos ``Font`` e os ``Texture2D`` de atlas
    voltam ao pristino — a tabela de UI e os rótulos já traduzidos do arquivo
    continuam intactos, então o patch de texto não se perde.
    """
    p_files = None
    try:
        p_env = UnityPy.load(pristine_path)
        p_files = [f for f in p_env.files.values() if hasattr(f, "objects")]
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "reason": f"pristino ilegivel: {exc}"}
    if not p_files:
        return {"ok": False, "reason": "pristino sem SerializedFile"}
    p_sf = p_files[0]
    atlas_ids = set()
    for obj in p_sf.objects.values():
        if obj.type.name != "Font":
            continue
        try:
            pdf = obj.read()
        except Exception:
            continue
        pid = int(getattr(getattr(pdf, "m_Texture", None), "m_PathID", 0) or 0)
        if pid:
            atlas_ids.add(pid)
    expected = {}
    for pid in atlas_ids:
        po = p_sf.objects.get(pid)
        if po is None:
            continue
        try:
            pt = po.read()
            expected[pid] = (int(getattr(pt, "m_Width", 0)), int(getattr(pt, "m_Height", 0)))
        except Exception:
            continue
    restored, failed = [], []
    for obj in list(sf.objects.values()):
        alvo = obj.type.name == "Font" or (obj.type.name == "Texture2D" and obj.path_id in atlas_ids)
        if not alvo:
            continue
        origem = p_sf.objects.get(obj.path_id)
        if origem is None or origem.type.name != obj.type.name:
            continue
        try:
            obj.set_raw_data(origem.get_raw_data())
            # `set_raw_data` só alimenta a escrita: o typetree continua lendo do
            # reader do arquivo (`reset()` faz seek no buffer original). Sem
            # reposicionar o reader, a leitura devolve o objeto ANTIGO e o atlas
            # duplicado volta — foi o que aconteceu no primeiro reset.
            try:
                from UnityPy.streams import EndianBinaryReader

                obj.reader = EndianBinaryReader(obj.data, 0)
                obj.byte_start = 0
                obj.byte_size = len(obj.data)
            except Exception:  # pragma: no cover
                pass
            if obj.type.name == "Texture2D":
                # Materializa o atlas pristino inline: os pixels moraram no
                # .resS do jogo, e a checagem de célula vazia precisa vê-los.
                # Se o stream não estiver disponível, segue streamed (o injetor
                # lê o .resS do próprio alvo).
                try:
                    tex = obj.read()
                    img = tex.image
                    if img is not None:
                        tex.image = img
                        inline_texture(tex)
                        tex.save()
                except Exception:  # pragma: no cover
                    pass
            restored.append(obj.path_id)
        except Exception as exc:  # noqa: BLE001
            failed.append({"pathId": obj.path_id, "erro": str(exc)})
    # Prova de que o reset pegou: reler o alvo tem de mostrar as dimensões do
    # pristino. Se não mostrar, o injetor está vendo o atlas antigo e dobraria de
    # novo — melhor o build reclamar alto do que entregar texto invisível.
    divergentes = []
    for pid, dims in expected.items():
        try:
            atual = sf.objects[pid].read()
            if (int(atual.m_Width), int(atual.m_Height)) != dims:
                divergentes.append({"pathId": pid, "esperado": dims,
                                    "lido": (int(atual.m_Width), int(atual.m_Height))})
        except Exception:
            continue
    return {"ok": bool(restored) and not divergentes, "restored": len(restored),
            "atlasIds": len(atlas_ids), "verified": len(expected) - len(divergentes),
            "divergentes": divergentes[:5], "failed": failed[:5],
            "reason": "reset nao refletiu na leitura do alvo" if divergentes else ""}


def process_assets(path: str, charset: list, args) -> dict:
    """Abre o .assets, injeta o que falta e devolve o ambiente já modificado (sem gravar)."""
    env = load_assets(path)
    files = [f for f in env.files.values() if hasattr(f, "objects")]
    if not files:
        return {"env": None, "sf": None, "fonts": [], "warnings": ["sem SerializedFile"],
                "changed": False, "reset": None}
    sf = files[0]
    fonts, warnings = [], []
    changed = False
    # Fonte sempre a partir do pristino: nunca empilhar patch sobre patch.
    reset = None
    reset_from = getattr(args, "reset_from", "") or ""
    if reset_from and os.path.exists(reset_from):
        reset = reset_fonts_from_pristine(sf, reset_from)
        if reset.get("ok"):
            # O typetree lê do buffer do arquivo: só um ambiente novo enxerga os
            # bytes recém-copiados (sem isso o injetor continua vendo o atlas
            # antigo e dobra de novo). Grava o reset e recarrega do disco.
            try:
                data = sf.save()
                with open(path, "wb") as fh:
                    fh.write(data)
                env = load_assets(path)
                files = [f for f in env.files.values() if hasattr(f, "objects")]
                sf = files[0]
            except Exception as exc:  # noqa: BLE001
                warnings.append(f"reset gravado mas nao recarregado: {exc}")
            changed = True
        else:
            warnings.append(f"reset de fontes falhou: {reset.get('reason') or reset.get('failed')}")
    # Doador de reserva: as outras fontes do próprio arquivo. A fonte CJK do jogo
    # costuma listar ô/ã/â/ç/õ no cmap com célula vazia (doador inútil, foi o que
    # deixou "Dem nio"/"Irm o"); o ARIAL do mesmo .assets tem contorno de verdade
    # e entra como segundo doador.
    other_fonts = []
    for other in list(sf.objects.values()):
        if other.type.name != "Font":
            continue
        try:
            other_data = other.read()
        except Exception:
            continue
        other_raw = bytes(getattr(other_data, "m_FontData", []) or b"")
        if len(other_raw) > 100:
            other_fonts.append((str(getattr(other_data, "m_Name", "")) or f"font{other.path_id}",
                                other_raw))
    for obj in list(sf.objects.values()):
        if obj.type.name != "Font":
            continue
        try:
            data = obj.read()
        except Exception as exc:
            warnings.append(f"Font {obj.path_id}: {exc}")
            continue
        name = str(getattr(data, "m_Name", ""))
        if args.font_names and not any(f.lower() in name.lower() for f in args.font_names):
            continue
        fd = bytes(getattr(data, "m_FontData", []) or b"")
        tex = None
        try:
            pp = getattr(getattr(data, "m_Texture", None), "m_PathID", 0)
            tex = sf.objects[pp].read() if pp else None
        except Exception as exc:
            warnings.append(f"atlas {name}: {exc}")
        try:
            if len(fd) > 100:
                info = patch_ttf_font(data, charset, args.donor, apply=args.apply,
                                      rebuild=args.rebuild_accents,
                                      extra_donors=other_fonts)
            else:
                info = patch_bitmap_font(data, tex, charset, args.donor, apply=args.apply,
                                         margin=args.margin, max_side=args.max_side,
                                         rebuild=args.rebuild_accents,
                                         allow_resize=bool(getattr(args, "allow_resize", False)))
        except Exception as exc:
            info = {"type": "bitmap-font" if len(fd) <= 100 else "ttf-embedded",
                    "name": name, "pathId": obj.path_id, "error": str(exc),
                    "missing": [], "injected": 0, "stillMissing": [], "present": 0, "glyphs": 0}
        info.update({"pathId": obj.path_id, "name": name})
        if info.get("injected") or info.get("fixedMetrics"):
            try:
                data.save()
                if tex is not None:
                    tex.save()
                changed = True
            except Exception as exc:
                warnings.append(f"save {name}: {exc}")
                info["error"] = f"falha ao salvar: {exc}"
        fonts.append(info)
    if args.include_tmp:
        mb_objs = [o for o in list(sf.objects.values()) if o.type.name == "MonoBehaviour"]
        for obj in mb_objs[: args.tmp_limit]:
            try:
                data = obj.read()
            except Exception:
                continue
            if not hasattr(data, "m_CharacterTable") or not hasattr(data, "m_GlyphTable"):
                continue
            name = str(getattr(data, "m_Name", f"tmp-{obj.path_id}"))
            if args.font_names and not any(f.lower() in name.lower() for f in args.font_names):
                continue
            tex = None
            try:
                atlases = getattr(data, "m_AtlasTextures", None) or []
                if atlases:
                    tex = sf.objects[atlases[0].m_PathID].read()
            except Exception:
                tex = None
            try:
                info = patch_tmp_font(data, tex, charset, args.donor, apply=args.apply,
                                      margin=args.margin, max_side=args.max_side)
            except Exception as exc:
                info = {"type": "tmp-font", "error": str(exc), "missing": [], "injected": 0,
                        "stillMissing": [], "present": 0, "glyphs": 0}
            info.update({"pathId": obj.path_id, "name": name})
            if info.get("injected"):
                try:
                    data.save()
                    if tex is not None:
                        tex.save()
                    changed = True
                except Exception as exc:
                    warnings.append(f"save tmp {name}: {exc}")
            fonts.append(info)
    return {"env": env, "sf": sf, "fonts": fonts, "warnings": warnings, "changed": changed,
            "reset": reset}


# ---------------------------------------------------------------------------
# Varredura (diagnóstico de leitura): todas as fontes de todos os .assets
# ---------------------------------------------------------------------------

def _ratio(old: float, new: float) -> float:
    return round(old / new, 3) if new else 0.0


def scan_font(data, tex, chars: list) -> dict:
    """Diagnóstico de uma Font, sem tocar em nada.

    Responde o que o build precisa saber: tipo (bitmap/TTF), cobertura dos
    acentos PT-BR, célula vazia no atlas e acento cujo avanço é >= 1,5x o da
    letra base (métrica de célula CJK — abre vão na palavra: "Ess ê ncia").
    """
    fd = bytes(getattr(data, "m_FontData", []) or b"")
    name = str(getattr(data, "m_Name", ""))
    if len(fd) > 100:
        cps = ttf_codepoints(fd)
        drift = ttf_accent_drift(fd)
        ratios = [_ratio(d["oldAdvance"], d["advance"]) for d in drift]
        return {"type": "ttf-embedded", "name": name, "fontBytes": len(fd),
                "present": len(cps),
                "missing": [c for c in chars if ord(c) not in cps],
                "blank": [], "metricDrift": [d["char"] for d in drift],
                "drift": drift, "maxRatio": max(ratios) if ratios else 0.0}
    rects = list(getattr(data, "m_CharacterRects", None) or [])
    present = {int(r.index) for r in rects}
    by_index = {int(r.index): r for r in rects}
    try:
        atlas = tex.image if tex is not None else None
    except Exception:
        atlas = None
    drift = accent_metric_drift(rects)
    ratios = [_ratio(d["oldAdvance"], d["advance"]) for d in drift]
    blank = [c for c in chars if ord(c) in present and atlas is not None
             and not cell_has_ink(atlas, by_index[ord(c)])]
    return {"type": "bitmap-font", "name": name, "fontBytes": len(fd),
            "present": len(present), "glyphs": len(rects),
            "missing": [c for c in chars if ord(c) not in present],
            "blank": blank, "metricDrift": [d["char"] for d in drift],
            "drift": drift, "maxRatio": max(ratios) if ratios else 0.0,
            "atlas": list(atlas.size) if atlas is not None else None,
            "fontSize": float(getattr(data, "m_FontSize", 0) or 0)}


def scan_assets(path: str, chars: list, include_tmp: bool = False) -> dict:
    info = {"file": path, "fonts": [], "warnings": []}
    try:
        env = load_assets(path)
    except Exception as exc:
        info["warnings"].append(str(exc))
        return info
    files = [f for f in env.files.values() if hasattr(f, "objects")]
    if not files:
        info["warnings"].append("sem SerializedFile")
        return info
    sf = files[0]
    for obj in list(sf.objects.values()):
        if obj.type.name != "Font":
            continue
        try:
            data = obj.read()
        except Exception as exc:
            info["warnings"].append(f"Font {obj.path_id}: {exc}")
            continue
        tex = None
        try:
            pp = getattr(getattr(data, "m_Texture", None), "m_PathID", 0)
            if pp:
                tex = sf.objects[pp].read()
        except Exception as exc:
            info["warnings"].append(f"atlas {getattr(data, 'm_Name', '')}: {exc}")
        entry = scan_font(data, tex, chars)
        entry["pathId"] = obj.path_id
        info["fonts"].append(entry)
    if include_tmp:
        for obj in list(sf.objects.values()):
            if obj.type.name != "MonoBehaviour":
                continue
            try:
                data = obj.read()
            except Exception:
                continue
            if not hasattr(data, "m_CharacterTable") or not hasattr(data, "m_GlyphTable"):
                continue
            cps = tmp_codepoints(data)
            info["fonts"].append({
                "type": "tmp-font", "pathId": obj.path_id,
                "name": str(getattr(data, "m_Name", f"tmp-{obj.path_id}")),
                "present": len(cps),
                "missing": [c for c in chars if ord(c) not in cps],
                "blank": [], "metricDrift": [], "drift": [], "maxRatio": 0.0})
    return info


def scan_report(game_dir: str, assets: list, charset: list, include_tmp: bool = False) -> dict:
    """Varre cada .assets e resume o que precisa de patch de fonte."""
    chars = sorted(set(PT_BR_CHARS[:41]) | set(charset))
    report = {"ok": True, "scan": True, "gameDir": game_dir,
              "charset": "".join(chars), "assets": [], "flagged": []}
    for path in assets:
        entry = scan_assets(path, chars, include_tmp=include_tmp)
        rel = os.path.relpath(path, game_dir) if game_dir else os.path.basename(path)
        entry["file"] = rel
        report["assets"].append(entry)
        for f in entry["fonts"]:
            if f.get("missing") or f.get("blank") or f.get("maxRatio", 0) >= 1.5:
                report["flagged"].append({
                    "file": rel, "name": f["name"], "type": f["type"],
                    "pathId": f.get("pathId"),
                    "missing": "".join(f.get("missing") or []),
                    "blank": "".join(f.get("blank") or []),
                    "metricDrift": "".join(f.get("metricDrift") or []),
                    "maxRatio": f.get("maxRatio", 0)})
    return report


def selftest() -> int:
    """Atlas sintético: recusa sem folga e remapeamento de UV verificado com tinta.

    Cobre o modo de falha que a 0.27.x introduziu calado: atlas dobrado com a
    imagem original fora do lugar e todo texto daquelas fontes invisível no
    jogo. Aqui a convenção "imagem colada no topo" tem de ser reconhecida como
    ``shift`` e a "colada na base" como ``scale``; sem tinta em nenhuma das
    duas, o mapa é recusado.
    """
    if Image is None:  # pragma: no cover
        print(json.dumps({"ok": False, "error": "Pillow indisponível"}))
        return 2
    atlas = Image.new("RGBA", (64, 64), (255, 255, 255, 0))
    bloco = Image.new("RGBA", (12, 12), (255, 255, 255, 255))
    atlas.paste(bloco, (8, 8), bloco)
    uv = (8 / 64, 1 - 8 / 64, 12 / 64, -12 / 64)

    cheio = Image.new("RGBA", (8, 8), (255, 255, 255, 255))
    glifo = {"char": "á", "image": Image.new("L", (6, 6), 255), "width": 6, "height": 6,
             "top": 6, "bearing_x": 0.0, "advance": 8.0}
    pacote = pack_glyphs(cheio, [glifo], margin=1, allow_resize=False)
    assert pacote["noRoom"] == ["á"], pacote
    assert pacote["placements"] == [] and pacote["image"] is cheio, pacote

    topo = Image.new("RGBA", (64, 128), (255, 255, 255, 0))
    topo.paste(atlas, (0, 0))
    m_topo = choose_uv_map(topo, [uv], 1.0, 0.5, 0.5)
    assert m_topo["ok"] and m_topo["mode"] == "shift", m_topo

    base = Image.new("RGBA", (64, 128), (255, 255, 255, 0))
    base.paste(atlas, (0, 64))
    m_base = choose_uv_map(base, [uv], 1.0, 0.5, 0.5)
    assert m_base["ok"] and m_base["mode"] == "scale", m_base

    vazio = Image.new("RGBA", (64, 128), (255, 255, 255, 0))
    m_vazio = choose_uv_map(vazio, [uv], 1.0, 0.5, 0.5)
    assert not m_vazio["ok"], m_vazio

    print(json.dumps({"ok": True, "noRoom": pacote["noRoom"],
                      "topo": m_topo["mode"], "base": m_base["mode"]}))
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Injeta glifos PT-BR em fontes Unity (Font bitmap/TTF e TMP).")
    parser.add_argument("--game-dir", default="")
    parser.add_argument("--out-dir", default="")
    parser.add_argument("--project-slug", default="")
    parser.add_argument("--assets", action="append", default=[])
    parser.add_argument("--donor-font", default="")
    parser.add_argument("--charset", default="")
    parser.add_argument("--font-names", nargs="*", default=[])
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--include-tmp", action="store_true")
    parser.add_argument("--tmp-limit", type=int, default=2000)
    parser.add_argument("--margin", type=int, default=2)
    parser.add_argument("--max-side", type=int, default=8192)
    parser.add_argument("--rebuild-accents", action="store_true",
                        help="redesenha os acentuados bitmap que vieram da célula CJK "
                             "(traço/afastamento diferente) e, no TTF, devolve o hmtx dos "
                             "acentuados ao avanço/bearing da letra base")
    parser.add_argument("--scan", action="store_true",
                        help="varre todas as fontes (.assets) e reporta acento com "
                             "avanço >= 1,5x a base, célula vazia e glifo ausente; não grava")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--json", default="")
    parser.add_argument("--reset-from", default="",
                        help="restaura Font e atlas de fonte a partir deste .assets pristino "
                             "antes de injetar (o build nunca deve patchear por cima do atlas já patchado)")
    parser.add_argument("--allow-resize", action="store_true",
                        help="permite crescer o atlas quando não há folga (padrão: recusa e reporta noRoom)")
    parser.add_argument("--selftest", action="store_true",
                        help="testa pack_glyphs/choose_uv_map com atlas sintético e sai")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args(argv)

    if args.selftest:
        return selftest()

    if UnityPy is None:
        print(json.dumps({"ok": False, "error": "UnityPy indisponível no ambiente"}))
        return 2

    translated_dir = ""
    game_dir = args.game_dir
    if args.project_slug:
        root = os.path.join(project_dir_root(), args.project_slug)
        translated_dir = os.path.join(root, "03_translated")
        if not game_dir:
            try:
                with open(os.path.join(root, "project.json"), "r", encoding="utf-8") as fh:
                    game_dir = json.load(fh).get("gameDir") or ""
            except Exception:
                game_dir = ""
        if not args.out_dir:
            args.out_dir = os.path.join(root, "06_build")
    charset = build_charset(args.charset, translated_dir)
    apply = bool(args.apply) and not args.dry_run
    args.apply = apply
    args.donor = pick_donor(args.donor_font)

    if args.scan:
        targets = find_assets(game_dir, args.project_slug, args.assets, args.limit)
        if game_dir and os.path.isdir(game_dir):
            # varredura completa: resources.assets, sharedassets* e level*
            for p in find_assets(game_dir, "", [], 0):
                if p not in targets:
                    targets.append(p)
        report = scan_report(game_dir, targets, charset, include_tmp=args.include_tmp)
        if args.json:
            target = os.path.abspath(args.json)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "w", encoding="utf-8") as fh:
                json.dump(report, fh, indent=1, ensure_ascii=False)
        if not args.quiet:
            print(json.dumps({
                "ok": report["ok"], "scan": True,
                "assets": len(report["assets"]),
                "fonts": sum(len(a["fonts"]) for a in report["assets"]),
                "flagged": report["flagged"][:40],
                "warnings": [w for a in report["assets"] for w in a["warnings"]][:5],
            }, ensure_ascii=False))
        return 0

    assets = find_assets(game_dir, args.project_slug, args.assets, args.limit)
    result = {
        "ok": True, "tool": "patch_font",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "gameDir": game_dir, "project": args.project_slug or None,
        "donor": args.donor, "fontTools": HAS_FONTTOOLS,
        "charset": "".join(charset), "charsetCount": len(charset),
        "apply": apply, "dryRun": not apply,
        "assets": [], "files": [], "injected": 0, "fixedMetrics": 0,
        "stillMissing": [], "warnings": [],
        "idempotent": 0, "noRoom": [], "resetFrom": args.reset_from or None, "reset": [],
    }
    if not assets:
        result["ok"] = False
        result["warnings"].append("nenhum .assets encontrado (use --assets ou --game-dir)")
    for path in assets:
        try:
            info = process_assets(path, charset, args)
        except Exception as exc:
            result["warnings"].append(f"{os.path.basename(path)}: {exc}")
            continue
        fonts = info.get("fonts", [])
        result["warnings"].extend(info.get("warnings", []))
        if info.get("reset"):
            result["reset"].append({"file": path,
                                    **{k: v for k, v in info["reset"].items() if k != "failed"}})
        result["idempotent"] += sum(1 for f in fonts if f.get("idempotent"))
        for f in fonts:
            for ch in f.get("noRoom") or []:
                if ch not in result["noRoom"]:
                    result["noRoom"].append(ch)
        if not fonts and not args.assets:
            continue
        result["injected"] += sum(int(f.get("injected") or 0) for f in fonts)
        result["fixedMetrics"] += sum(int(f.get("fixedMetrics") or 0) for f in fonts)
        for f in fonts:
            for ch in f.get("stillMissing") or []:
                if ch not in result["stillMissing"]:
                    result["stillMissing"].append(ch)
        result["assets"].append({"file": path, "fonts": fonts, "warnings": info.get("warnings", [])})
        if apply and info.get("changed") and info.get("sf") is not None:
            rel = (os.path.relpath(path, game_dir)
                   if game_dir and os.path.abspath(path).startswith(os.path.abspath(game_dir))
                   else os.path.basename(path))
            if not args.out_dir:
                result["warnings"].append(f"{os.path.basename(path)}: --out-dir ausente, patch descartado")
                continue
            out_path = os.path.join(args.out_dir, rel)
            saved = save_assets(info["sf"], out_path)
            saved["companions"] = copy_companions(path, out_path)
            saved["source"] = path
            result["files"].append(saved)

    if not result["assets"] and result["ok"]:
        result["ok"] = False
        result["warnings"].append("nenhuma fonte encontrada nos assets")
    if result["noRoom"]:
        result["warnings"].append(
            "atlas sem folga, glifo recusado (nada foi dobrado): " + "".join(result["noRoom"]))
    if apply and not result["files"]:
        result["warnings"].append("nada foi gravado (nenhuma fonte precisava de glifos ou faltou atlas)")
    if args.json:
        target = os.path.abspath(args.json)
        os.makedirs(os.path.dirname(target), exist_ok=True)
        with open(target, "w", encoding="utf-8") as fh:
            json.dump(result, fh, indent=1, ensure_ascii=False)
    if not args.quiet:
        print(json.dumps({
            "ok": result["ok"], "apply": apply,
            "fonts": sum(len(a["fonts"]) for a in result["assets"]),
            "injected": result["injected"],
            "fixedMetrics": result["fixedMetrics"],
            "idempotent": result["idempotent"],
            "noRoom": "".join(result["noRoom"]),
            "reset": sum(int(r.get("restored") or 0) for r in result["reset"]),
            "stillMissing": "".join(result["stillMissing"]),
            "files": [f["path"] for f in result["files"]],
            "warnings": result["warnings"][:5],
        }, ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
