#!/usr/bin/env python3
"""Pipeline de vídeo: tira a legenda queimada e queima a nova em PT-BR.

Motor padrão: `band` (tarja opaca #0A0A0C com texto PT-BR, Pillow + ffmpeg, sem
GPU). `lama` e `propainter` seguem como inpainting por IA legado (exigem CUDA).

Cinco etapas:

1. `Extraindo frames`      — ffmpeg/RAD converte (.bik) e separa frames PNG + áudio.
2. `OCR Temporal`          — PaddleOCR só na faixa inferior, agrupado em falas.
3. `Traduzindo falas`      — pipeline híbrido do projeto (2 fases) + Ollama descarregado.
4. `Aplicando tarja`       — band: retângulo opaco sobre a legenda original + texto
                             PT-BR (lama/propainter: inpainting por segmento na GPU).
5. `Renderizando legenda`  — band: ffmpeg libx264 + remux; legado: .ass queimado.

Uso:
    python scripts/video/video_pipeline.py --video <arquivo> --slug <projeto> [--dry-run]
    python scripts/video/video_pipeline.py --self-test
"""
import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

VIDEO_EXTS = {".mp4", ".webm", ".mkv", ".bik", ".avi", ".mov",
              ".unt", ".asf", ".wmv"}
# `.unt` do jogo e `.asf`/`.wmv` são o mesmo contêiner ASF: guarda WMV3/WMA, não
# aceita libx264. Nessas extensões a saída PT-BR sai em `.mp4`.
ASF_EXTS = {".unt", ".asf", ".wmv"}
# Extensões cujo contêiner não aceita o codec de saída (`.bik` idem).
SAIDA_MP4 = ASF_EXTS | {".bik"}
STEPS = [
    "Extraindo frames",
    "OCR Temporal",
    "Traduzindo falas",
    "Inpainting ProPainter (GPU)",
    "Renderizando legenda & Remux",
]
# `band` = tarja opaca (padrão, sem GPU); `lama` e `propainter` = inpainting por IA legado.
INPAINT_ENGINES = ("band", "lama", "propainter")
DEFAULT_INPAINT_ENGINE = "band"
BAND_FILL = (10, 10, 12)       # #0A0A0C opaco
BAND_RADIUS = 12               # px de canto arredondado a 1080p
BAND_BORDER_ALPHA = 0.10       # filete branco a 10% de opacidade
BAND_FONT_RATIO = 46 / 1080.0  # Segoe UI 46 px a 1080p, proporcional à altura
BAND_PAD = 6                   # fallback: só quando não dá para medir o run real
BAND_RUN_SCORE = 0.5           # correlação mínima do template de glifos do run real
BAND_RUN_SEARCH = 24           # frames de busca além do bloco do OCR/.ass
BAND_DETECT_CACHE_VERSION = "det1"
BAND_DETECT_CACHE_NAME = "band_detect_cache.json"
OCR_CACHE_VERSION = "ocr1"
OCR_CACHE_NAME = "ocr_detect_cache.json"


def steps_for(engine):
    """Rótulos do HUD para o motor escolhido (só o passo 4 muda)."""
    passos = list(STEPS)
    if str(engine) == "band":
        passos[3] = "Aplicando tarja opaca (band)"
    return passos


def needs_cuda(engine):
    """A trava de CUDA (`cuda_info`) só vale para os motores de IA legados."""
    return str(engine or "").lower() in ("lama", "propainter")


# --------------------------------------------------------------------------- #
# Utilidades puras (testadas offline, sem GPU e sem rede)
# --------------------------------------------------------------------------- #
def norm_text(texto):
    """Normaliza para comparação de OCR: sem espaço, minúsculo, sem pontuação solta."""
    t = str(texto or "").strip().lower()
    t = re.sub(r"\s+", "", t)
    t = re.sub(r"[,.!?;:'\"“”‘’…。，！？、：]", "", t)
    return t


def similaridade(a, b):
    """Razão de similaridade (SequenceMatcher) entre dois textos de OCR."""
    from difflib import SequenceMatcher
    a, b = norm_text(a), norm_text(b)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    return SequenceMatcher(None, a, b).ratio()


def uniao_bbox(caixas):
    xs1 = [c[0] for c in caixas]
    ys1 = [c[1] for c in caixas]
    xs2 = [c[2] for c in caixas]
    ys2 = [c[3] for c in caixas]
    return [min(xs1), min(ys1), max(xs2), max(ys2)]


def merge_frame_detections(deteccoes, gap=1.2, centro=0.6):
    """Junta as linhas da mesma legenda dentro do frame.

    Legenda de duas linhas vira DUAS detecções no mesmo frame; sem juntar, cada
    linha virava uma fala de 1 frame e a legenda piscava. Duas detecções são a
    mesma fala quando a distância vertical entre elas cabe em `gap` alturas de
    linha e os centros horizontais ficam perto (legenda é centralizada).
    """
    por_frame = {}
    for det in deteccoes:
        por_frame.setdefault(int(det.get("frame") or 0), []).append(det)
    saida = []
    for frame in sorted(por_frame):
        atual = None
        for det in sorted(por_frame[frame], key=lambda d: (d["bbox"] or [0, 0, 0, 0])[1]):
            x1, y1, x2, y2 = [float(v) for v in (det.get("bbox") or [0, 0, 0, 0])][:4]
            texto = str(det.get("text") or "").strip()
            if not texto:
                continue
            altura = max(1.0, y2 - y1)
            if atual is not None:
                gx = (atual["bbox"][0] + atual["bbox"][2]) / 2.0
                cx = (x1 + x2) / 2.0
                largura = max(atual["bbox"][2] - atual["bbox"][0], x2 - x1)
                distancia = y1 - atual["bbox"][3]
                if -0.5 * altura <= distancia <= gap * altura and abs(gx - cx) <= largura * centro:
                    atual["text"] = (atual["text"] + " " + texto).strip()
                    atual["bbox"] = [min(atual["bbox"][0], x1), atual["bbox"][1],
                                     max(atual["bbox"][2], x2), max(atual["bbox"][3], y2)]
                    atual["conf"] = min(atual["conf"], float(det.get("conf") or 1.0))
                    continue
            atual = {"frame": frame, "text": texto, "conf": float(det.get("conf") or 1.0),
                     "bbox": [x1, y1, x2, y2]}
            saida.append(atual)
    return saida


def group_detections(deteccoes, similarity=0.85, max_gap=4):
    """Agrupa detecções de OCR consecutivas em blocos de fala.

    `deteccoes` = [{"frame": int, "text": str, "bbox": [x1,y1,x2,y2]}]. Duas
    detecções entram no mesmo bloco quando o texto é igual (ou parecido acima de
    `similarity`) e o frame não pula mais que `max_gap`. Texto diferente no frame
    seguinte fecha o bloco anterior — duas falas na mesma cena não se misturam.
    """
    blocos = []
    atual = None
    for det in sorted(deteccoes, key=lambda d: int(d.get("frame") or 0)):
        frame = int(det.get("frame") or 0)
        texto = str(det.get("text") or "").strip()
        if not texto:
            continue
        caixa = [float(v) for v in (det.get("bbox") or [0, 0, 0, 0])][:4]
        if atual and frame - atual["end_frame"] <= max_gap and \
                similaridade(atual["text"], texto) >= similarity:
            atual["end_frame"] = frame
            atual["boxes"].append(caixa)
            atual["bbox"] = uniao_bbox(atual["boxes"])
            if len(texto) > len(atual["text"]):
                atual["text"] = texto  # fica com a leitura mais completa
            atual["frames"] += 1
            continue
        if atual:
            blocos.append(atual)
        atual = {"start_frame": frame, "end_frame": frame, "text": texto,
                 "bbox": caixa[:], "boxes": [caixa], "frames": 1}
    if atual:
        blocos.append(atual)
    for b in blocos:
        b.pop("boxes", None)
        b["bbox"] = [round(v, 1) for v in b["bbox"]]
    return blocos


def merge_split_blocks(blocos, gap=8):
    """Junta o MESMO texto partido em dois blocos por uma pausa curta de OCR.

    No vídeo real o OCR perdeu a legenda por 3–8 frames no meio da fala
    ("When Xuan-Yuan Sword became one again," saiu duas vezes, 0,3 s de pisca).
    Blocos vizinhos com texto idêntico e pausa até `gap` frames viram um só.
    Texto diferente nunca se junta.
    """
    saida = []
    for b in blocos:
        if saida and norm_text(saida[-1]["text"]) == norm_text(b["text"]) and \
                int(b["start_frame"]) - int(saida[-1]["end_frame"]) <= gap:
            anterior = saida[-1]
            anterior["end_frame"] = max(int(anterior["end_frame"]), int(b["end_frame"]))
            anterior["frames"] = int(anterior.get("frames") or 0) + int(b.get("frames") or 0)
            anterior["bbox"] = [min(anterior["bbox"][0], b["bbox"][0]),
                                min(anterior["bbox"][1], b["bbox"][1]),
                                max(anterior["bbox"][2], b["bbox"][2]),
                                max(anterior["bbox"][3], b["bbox"][3])]
            continue
        saida.append(b)
    return saida


ASS_ACCENTS = "áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ"


def _ass_time(segundos):
    segundos = max(0.0, float(segundos))
    h = int(segundos // 3600)
    m = int((segundos % 3600) // 60)
    s = segundos % 60
    return f"{h:d}:{m:02d}:{s:05.2f}"


def ass_escape(texto):
    """Texto seguro para o `.ass`: sem chave de override e com quebra `\\N`."""
    t = str(texto or "").replace("\\", "/").replace("{", "(").replace("}", ")")
    t = re.sub(r"\r\n?", "\n", t).strip()
    return t.replace("\n", "\\N")


def wrap_text(texto, max_chars):
    """Quebra em linhas inteiras (nunca corta palavra no meio)."""
    palavras = str(texto).split()
    if not palavras:
        return ""
    max_chars = max(8, int(max_chars))
    linhas, atual = [], ""
    for p in palavras:
        if not atual:
            atual = p
        elif len(atual) + 1 + len(p) <= max_chars:
            atual += " " + p
        else:
            linhas.append(atual)
            atual = p
    if atual:
        linhas.append(atual)
    return "\n".join(linhas)


def build_ass(cues, width, height, font_size=None, margin_v=None, font="Arial"):
    """Gera o `.ass` PT-BR centralizado no rodapé, com contorno e sombra.

    `cues` = [{"start": s, "end": s, "text": "..."}]. Tamanho da fonte e margem
    saem da altura do vídeo (720p → 34 px); a quebra de linha respeita ~85% da
    largura. Acentos PT-BR só aparecem se a fonte escolhida os tiver — o padrão
    (`Arial`) cobre todos os de `ASS_ACCENTS`.
    """
    width = int(width or 1280)
    height = int(height or 720)
    font_size = int(font_size or max(18, round(height * 0.047)))
    margin_v = int(margin_v if margin_v is not None else round(height * 0.06))
    max_chars = max(18, int(width / max(1.0, font_size * 0.62)))
    cabecalho = [
        "[Script Info]",
        "; AutoLocalize-MCP — legenda PT-BR gerada pelo translate_video",
        "ScriptType: v4.00+",
        f"PlayResX: {width}",
        f"PlayResY: {height}",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: LegendaPT,{font},{font_size},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,"
        f"-1,0,0,0,100,100,0,0,1,{max(2, round(font_size * 0.09))},"
        f"{max(1, round(font_size * 0.05))},2,{round(width * 0.05)},{round(width * 0.05)},"
        f"{margin_v},1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    eventos = []
    for cue in cues or []:
        inicio = float(cue.get("start") or 0)
        fim = float(cue.get("end") or 0)
        if fim <= inicio:
            fim = inicio + 0.6
        texto = ass_escape(wrap_text(cue.get("text"), max_chars))
        if not texto:
            continue
        eventos.append(
            f"Dialogue: 0,{_ass_time(inicio)},{_ass_time(fim)},LegendaPT,,0,0,0,,{texto}")
    return "\n".join(cabecalho + eventos) + "\n"


def looks_like_cjk(texto):
    return bool(re.search(r"[\u3400-\u9fff\uff00-\uffef]", str(texto or "")))


# --------------------------------------------------------------------------- #
# Tarja opaca (`band`): texto higienizado, geometria e composição sem GPU
# --------------------------------------------------------------------------- #
_BAND_FONT_CACHE = {}


def band_clean_text(texto):
    """Higieniza o texto para a fonte da tarja.

    Remove/mapeia o que a Segoe UI não desenha ou que o `.ass`/OCR deixa passar:
    `\\N` e quebras viram espaço, `～` vira `~`, o traço de caixa `─` vira `-`,
    controles e largura zero saem fora; chaves viram parênteses.
    """
    t = str(texto or "")
    t = t.replace("\\N", " ").replace("\\n", " ")
    t = re.sub(r"[\r\n\t]+", " ", t)
    t = re.sub(r"[\u200b-\u200f\u202a-\u202e\ufeff\u00ad]", "", t)
    t = re.sub(r"[\x00-\x1f\x7f]", "", t)
    t = t.replace("\uff5e", "~").replace("\u301c", "~").replace("\u223c", "~")
    t = re.sub(r"[\u2500-\u257f]", "-", t)
    t = t.replace("{", "(").replace("}", ")")
    t = re.sub(r"\s+", " ", t).strip()
    return t


def _band_font_path():
    """Caminho da fonte legível da tarja (Segoe UI; cai para Arial/DejaVu)."""
    candidatos = [os.environ.get("AUTOLOCALIZE_BAND_FONT"),
                  r"C:\Windows\Fonts\segoeui.ttf",
                  r"C:\Windows\Fonts\seguisb.ttf",
                  r"C:\Windows\Fonts\arial.ttf",
                  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
                  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"]
    for cand in candidatos:
        if cand and os.path.exists(cand):
            return cand
    return None


def band_font(size):
    """Fonte TrueType no tamanho pedido (cache por tamanho)."""
    from PIL import ImageFont
    chave = int(size)
    if chave in _BAND_FONT_CACHE:
        return _BAND_FONT_CACHE[chave]
    caminho = _band_font_path()
    fonte = None
    if caminho:
        try:
            fonte = ImageFont.truetype(caminho, chave)
        except Exception:  # noqa: BLE001
            fonte = None
    if fonte is None:
        try:
            fonte = ImageFont.load_default(size=chave)
        except Exception:  # noqa: BLE001
            fonte = ImageFont.load_default()
    _BAND_FONT_CACHE[chave] = fonte
    return fonte


def _band_text_width(font, texto, fs):
    """Largura do texto em px (Pillow; fallback por densidade de caracteres)."""
    if not texto:
        return 0.0
    try:
        return float(font.getlength(texto))
    except Exception:  # noqa: BLE001
        try:
            return float(font.getsize(texto)[0])
        except Exception:  # noqa: BLE001
            return float(len(texto) * 0.56 * max(1, int(fs)))


def _band_wrap(texto, font, fs, max_width):
    """Quebra gulosa por palavra para caber em `max_width` px."""
    palavras = str(texto).split()
    if not palavras:
        return []
    linhas, atual = [], ""
    for p in palavras:
        teste = p if not atual else atual + " " + p
        if not atual or _band_text_width(font, teste, fs) <= max_width:
            atual = teste
        else:
            linhas.append(atual)
            atual = p
    if atual:
        linhas.append(atual)
    return linhas


def band_layout(texto, bbox, width, height, font_size=None):
    """Geometria da tarja para uma fala (pura, testável offline).

    Cobre a bbox do texto original com folga (`pad_x`/`pad_y`) e também o texto
    PT-BR medido na fonte; fica centralizada na bbox e nunca passa de 94% da
    largura nem de 34% da altura (não vira faixa gigante) nem sai do frame.
    """
    width = int(width or 1920)
    height = int(height or 1080)
    limpo = band_clean_text(texto)
    fs = int(font_size or max(14, round(height * BAND_FONT_RATIO)))
    font = band_font(fs)
    radius = max(6, round(BAND_RADIUS * height / 1080.0))
    border = max(1, round(2 * height / 1080.0))
    pad_x = max(6, round(fs * 0.55))
    pad_y = max(5, round(fs * 0.30))
    gap = max(2, round(fs * 0.18))
    max_text_w = max(fs * 4.0, round(width * 0.86) - 2 * pad_x)
    linhas = _band_wrap(limpo, font, fs, max_text_w) if limpo else []
    text_w = max([_band_text_width(font, l, fs) for l in linhas] or [0.0])
    line_h = round(fs * 1.12)
    text_h = (len(linhas) * line_h + max(0, len(linhas) - 1) * gap) if linhas else 0
    if bbox and len(bbox) >= 4:
        bx1, by1, bx2, by2 = [float(v) for v in bbox[:4]]
        bw = min(max(0.0, bx2 - bx1), width * 0.94)
        bh = min(max(0.0, by2 - by1), height * 0.34)
        cx = (bx1 + bx2) / 2.0
        cy = (by1 + by2) / 2.0
    else:
        cx = width / 2.0
        cy = height * 0.905
        bw = bh = 0.0
    largura = int(math.ceil(max(text_w, bw) + 2 * pad_x))
    altura = int(math.ceil(max(text_h, bh) + 2 * pad_y))
    largura = max(fs * 2, min(largura, round(width * 0.94)))
    altura = max(round(fs * 1.6), min(altura, round(height * 0.34)))
    x = int(round(cx - largura / 2.0))
    y = int(round(cy - altura / 2.0))
    x = max(0, min(x, width - largura))
    y = max(0, min(y, height - altura))
    return {"x": x, "y": y, "w": largura, "h": altura, "radius": radius, "border": border,
            "font_size": fs, "lines": linhas, "text": "\n".join(linhas),
            "pad_x": pad_x, "pad_y": pad_y, "line_gap": gap}


def validate_band_coverage(cues):
    """Regra fundamental da tarja: nenhum pixel da legenda original fica fora.

    Confere cada cue com `source_bbox` contra o retângulo da tarja; se a bbox
    original escapar (mesmo por 1 px), o pipeline aborta antes de renderizar em
    vez de entregar vídeo com resquício da legenda antiga.
    """
    for c in cues or []:
        bbox = c.get("source_bbox")
        b = c.get("band") or {}
        if not bbox or len(bbox) < 4 or not b:
            continue
        x1, y1, x2, y2 = [float(v) for v in bbox[:4]]
        if (x1 < b["x"] or y1 < b["y"] or x2 > b["x"] + b["w"]
                or y2 > b["y"] + b["h"]):
            raise RuntimeError(
                "regra fundamental da tarja violada: a bbox original "
                f"[{x1:.0f},{y1:.0f},{x2:.0f},{y2:.0f}] não fica dentro da tarja "
                f"[{b['x']},{b['y']},{b['w']},{b['h']}] no cue "
                f"{c.get('start_frame')}-{c.get('end_frame')} — ajuste a tarja "
                "para cobrir a legenda original inteira.")
    return True


def band_cues(blocos, total_frames, fps, width, height, font_size=None, pad=0):
    """Converte as falas em cues da tarja nos frames reais do run original.

    Cada bloco já traz `start_frame`/`end_frame` do run real do texto original
    (OCR ou `detect_source_run`); `pad` é só o fallback quando o run não pôde
    ser medido. A tarja é dimensionada pela bbox original + texto PT-BR, não
    cobre frames vazios (o vão entre falas fica sem tarja) e cues que se
tocam são ajustados para não sobrepor.
    """
    fps = max(float(fps or 0), 1e-6)
    total = int(total_frames or 0)
    cues = []
    for b in sorted(blocos or [], key=lambda x: (int(x["start_frame"]), int(x["end_frame"]))):
        s_bloco = max(0, int(b["start_frame"]))
        e_bloco = min(total - 1, int(b["end_frame"]))
        if total <= 0 or e_bloco < 0 or s_bloco >= total:
            continue
        s = max(0, s_bloco - int(pad))
        e = min(total - 1, e_bloco + int(pad))
        if e < s:
            continue
        texto = b.get("translation") or b.get("text") or ""
        if not band_clean_text(texto):
            continue
        bbox = b.get("bbox")
        cues.append({"start_frame": s, "end_frame": e, "start": s / fps, "end": (e + 1) / fps,
                     "block_start": s_bloco, "block_end": e_bloco,
                     "text": texto,
                     "source_bbox": [round(float(v), 1) for v in bbox[:4]] if bbox else None,
                     "band": band_layout(texto, bbox, width, height, font_size)})
    for i, atual in enumerate(cues):
        if i + 1 >= len(cues):
            continue
        prox = cues[i + 1]
        if prox["start_frame"] <= atual["end_frame"]:
            # A tarja seguinte só entra quando a fala dela começa de fato
            # (fim do bloco anterior + 1): em falas coladas, o fade antecipado
            # colocava a tarja nova (mais estreita) sobre o texto antigo ainda
            # visível. A ponta do fade anterior fica com a tarja anterior.
            inicio = max(prox["start_frame"], atual["block_end"] + 1)
            atual["end_frame"] = min(atual["end_frame"], inicio - 1)
            atual["end"] = (atual["end_frame"] + 1) / fps
            prox["start_frame"] = max(prox["start_frame"], atual["end_frame"] + 1)
            prox["start"] = prox["start_frame"] / fps
    return cues


def render_band_frames(frames_dir, nomes, cues, out_dir, progress=None):
    """Desenha a tarja opaca (Pillow) nos frames de cada cue e copia o resto.

    Visual: retângulo opaco #0A0A0C, canto arredondado, filete branco a 10% e
    texto PT-BR branco centralizado. Sem GPU, sem rede: roda em CPU.
    """
    from PIL import Image, ImageDraw
    os.makedirs(out_dir, exist_ok=True)
    if not nomes:
        return 0
    with Image.open(os.path.join(frames_dir, nomes[0])) as img:
        largura, altura = img.size
    # Overlays são iguais dentro de um cue: desenha uma vez por cue.
    por_frame = {}
    for c in cues or []:
        b = c["band"]
        corpo = Image.new("RGBA", (largura, altura), (0, 0, 0, 0))
        caixa = (b["x"], b["y"], b["x"] + b["w"] - 1, b["y"] + b["h"] - 1)
        ImageDraw.Draw(corpo).rounded_rectangle(caixa, radius=b["radius"],
                                                fill=tuple(BAND_FILL) + (255,))
        if b["text"]:
            ImageDraw.Draw(corpo).multiline_text(
                (b["x"] + b["w"] / 2.0, b["y"] + b["h"] / 2.0), b["text"],
                font=band_font(b["font_size"]), fill=(255, 255, 255, 255),
                anchor="mm", align="center", spacing=b.get("line_gap", 4))
        borda = Image.new("RGBA", (largura, altura), (0, 0, 0, 0))
        ImageDraw.Draw(borda).rounded_rectangle(
            caixa, radius=b["radius"], outline=(255, 255, 255, int(round(BAND_BORDER_ALPHA * 255))),
            width=b["border"])
        overlay = Image.alpha_composite(corpo, borda)
        for f in range(int(c["start_frame"]), int(c["end_frame"]) + 1):
            if 0 <= f < len(nomes):
                por_frame[f] = overlay
    aplicados = 0
    for i, nome in enumerate(nomes):
        origem = os.path.join(frames_dir, nome)
        destino = os.path.join(out_dir, nome)
        overlay = por_frame.get(i)
        if overlay is None:
            shutil.copy2(origem, destino)
        else:
            with Image.open(origem) as img:
                composto = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
            composto.save(destino)
            aplicados += 1
        if progress is not None:
            progress.tick(current=i + 1, total=len(nomes))
    return aplicados


_TEXT_DET = None
_TEXT_DET_FAILED = False


def _text_detector():
    """Detector de texto do PaddleOCR (só caixas, sem reconhecer), carregado uma vez."""
    global _TEXT_DET, _TEXT_DET_FAILED
    if _TEXT_DET is None and not _TEXT_DET_FAILED:
        try:
            from paddleocr import TextDetection
            _TEXT_DET = TextDetection(enable_mkldnn=False)
        except Exception:  # noqa: BLE001
            _TEXT_DET_FAILED = True
    return _TEXT_DET


def detect_source_bbox(frames_dir, frames, start_frame, end_frame, width, height,
                       roi_ratio=0.35, samples=5):
    """BBox do texto original numa fala, só para dimensionar a tarja.

    Usado com `--reuse-ass` (que pula o OCR e não tem bbox): o detector roda em
    até `samples` frames da fala e devolve a união das caixas (caixa alta do
    detector, larga demais, é descartada). Sem detector, cai numa caixa padrão
    centralizada no rodapé.
    """
    import numpy as np
    from PIL import Image
    total = len(frames or [])
    padrao = [round(width * 0.20), round(height * 0.84), round(width * 0.80), round(height * 0.95)]
    if total <= 0:
        return padrao
    s = max(0, min(total - 1, int(start_frame)))
    e = max(s, min(total - 1, int(end_frame)))
    det = _text_detector()
    if det is None:
        return padrao
    topo = max(0, int(height * (1.0 - float(roi_ratio))))
    passos = max(1, int(samples) - 1)
    indices = sorted(set(s + (e - s) * k // passos for k in range(passos + 1)))
    caixas = []
    for idx in indices:
        try:
            with Image.open(os.path.join(frames_dir, frames[idx])) as img:
                recorte = img.crop((0, topo, width, height)).convert("RGB")
            escala = min(1.0, 960.0 / max(1, recorte.width))
            if escala < 1.0:
                recorte = recorte.resize((int(round(recorte.width * escala)),
                                          max(1, int(round(recorte.height * escala)))), Image.LANCZOS)
            resultado = det.predict(np.array(recorte))
        except Exception:  # noqa: BLE001
            continue
        for pagina in resultado or []:
            if not hasattr(pagina, "get"):
                continue
            polis = pagina.get("dt_polys")
            scores = pagina.get("dt_scores")
            if polis is None:
                continue
            for i, poly in enumerate(polis):
                if scores is not None and float(scores[i]) < 0.7:
                    continue
                xs = [float(p[0]) / escala for p in poly]
                ys = [float(p[1]) / escala + topo for p in poly]
                x1, y1, x2, y2 = min(xs), min(ys), max(xs), max(ys)
                bw, bh = x2 - x1, y2 - y1
                if y1 < topo or bh > height * 0.12 or bw > width * 0.95 or bw < width * 0.03:
                    continue
                caixas.append([x1, y1, x2, y2])
    if not caixas:
        return padrao
    u = uniao_bbox(caixas)
    return [round(max(0.0, u[0] - 6)), round(max(0.0, u[1] - 6)),
            round(min(float(width), u[2] + 6)), round(min(float(height), u[3] + 6))]


BAND_RESIDUAL_SCORE = 0.35
BAND_RESIDUAL_MAX_H = 0.12
BAND_RESIDUAL_MIN_H = 0.008
BAND_RESIDUAL_MIN_W = 0.02


def transition_fade_frames(cues, total_frames=None):
    """Frames de transição e fade que o verificador de zero resquício confere.

    Por cue: pontas do fade (`start_frame`, `end_frame`), começo/fim do bloco
    real de fala (`block_start`, `block_end`) e o vizinho imediato de cada ponta
    do bloco (onde o texto original pode entrar antes/sair depois).
    """
    total = None if total_frames is None else int(total_frames)
    sel = set()
    for c in cues or []:
        s = int(c.get("start_frame", 0))
        e = int(c.get("end_frame", s))
        bs = int(c.get("block_start", s))
        be = int(c.get("block_end", e))
        # inclui os vizinhos de fora (s-1/e+1) para pegar texto original que
        # tenha começado antes ou continue depois da janela da tarja.
        candidatos = [s - 1, s, e, e + 1]
        if bs > s:
            candidatos.extend([bs - 1, bs])
        if be < e:
            candidatos.extend([be, be + 1])
        for f in candidatos:
            if f < 0:
                continue
            if total is not None and f >= total:
                continue
            sel.add(f)
    return sorted(sel)


def _band_rect(band):
    if isinstance(band, dict):
        return (float(band.get("x", 0)), float(band.get("y", 0)),
                float(band.get("w", 0)), float(band.get("h", 0)))
    return (float(band[0]), float(band[1]), float(band[2]), float(band[3]))


def box_outside_bands(bbox, bands):
    """True quando a caixa não fica inteira dentro de alguma tarja ativa."""
    x1, y1, x2, y2 = [float(v) for v in bbox[:4]]
    for band in bands or []:
        bx, by, bw, bh = _band_rect(band)
        if (x1 >= bx - 1e-6 and y1 >= by - 1e-6
                and x2 <= bx + bw + 1e-6 and y2 <= by + bh + 1e-6):
            return False
    return True


def band_detect_scope(video, width, height, roi_ratio):
    """Chave de cache das detecções: mesmo vídeo/config reusa as caixas."""
    try:
        st = os.stat(video)
        tag = f"{os.path.abspath(video)}|{st.st_size}|{st.st_mtime_ns}"
    except Exception:  # noqa: BLE001
        tag = os.path.abspath(video) if video else "unknown"
    return f"{BAND_DETECT_CACHE_VERSION}|{tag}|{int(width)}x{int(height)}|{float(roi_ratio):.3f}"


def load_band_detect_cache(path):
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def save_band_detect_cache(path, cache):
    try:
        pasta = os.path.dirname(os.path.abspath(path))
        if pasta:
            os.makedirs(pasta, exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(cache, fh, ensure_ascii=False)
    except Exception:  # noqa: BLE001
        pass


def _detect_cache_key(caminho, width, height, roi_ratio, scope=""):
    base = f"{os.path.basename(caminho)}|{int(width)}x{int(height)}|{float(roi_ratio):.3f}"
    return f"{scope}|{base}" if scope else base


def find_band_residuals(frames_dir, nomes, cues, width, height, frames=None,
                        roi_ratio=0.35, score_min=BAND_RESIDUAL_SCORE, detector=None,
                        cache=None, scope="", stats=None):
    """Detecta texto original fora dos retângulos da tarja (zero resquício).

    Usa o detector de texto do PaddleOCR na faixa inferior dos frames de
    transição/fade (ou dos `frames` indicados) e devolve as caixas que não ficam
    inteiras dentro de nenhuma tarja ativa naquele frame. Caixas altas demais
    (falso positivo do detector em nuvem/corte de cena) são descartadas. Com
    `cache`, reaproveita caixas já detectadas (e nem carrega o modelo se todos
    os frames estiverem em cache).
    """
    if not nomes:
        return []
    total = len(nomes)
    if frames is None:
        frames = transition_fade_frames(cues, total)
    hits = []
    for idx in sorted(set(int(f) for f in frames)):
        if idx < 0 or idx >= total:
            continue
        bands = [c.get("band") for c in (cues or []) if c.get("band")
                 and int(c.get("start_frame", 0)) <= idx <= int(c.get("end_frame", -1))]
        caixas = _detect_subtitle_boxes(detector, os.path.join(frames_dir, nomes[idx]),
                                        width, height, roi_ratio, score_min,
                                        cache=cache, scope=scope, stats=stats)
        for caixa in caixas:
            x1, y1, x2, y2 = [float(v) for v in caixa["bbox"]]
            if not box_outside_bands([x1, y1, x2, y2], bands):
                continue
            hits.append({"frame": idx,
                         "bbox": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                         "score": round(float(caixa["score"]), 3),
                         "bands": [list(_band_rect(b)) for b in bands]})
    return hits


def _glyph_tophat(gray, height):
    """Top-hat que isola o traço claro do glifo (fundo preto/branco/nuvem)."""
    import cv2
    k = max(7, int(round(height * 0.014)) | 1)
    return cv2.morphologyEx(gray, cv2.MORPH_TOPHAT,
                            cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))


def _load_gray(path):
    """Frame em tons de cinza (OpenCV; fallback Pillow)."""
    try:
        import cv2
        img = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
        if img is not None:
            return img
    except Exception:  # noqa: BLE001
        pass
    from PIL import Image
    import numpy as np
    with Image.open(path) as im:
        return np.array(im.convert("L"))


def _detect_subtitle_boxes(det, caminho, width, height, roi_ratio=0.35, score_min=0.5,
                           cache=None, scope="", stats=None):
    """Caixas de texto da faixa inferior de um frame (filtro de geometria).

    Com `cache`, reaproveita as caixas filtradas do frame (a chave inclui o
    escopo do vídeo/dimensões/ROI); só chama o PaddleOCR no cache miss.
    """
    chave = _detect_cache_key(caminho, width, height, roi_ratio, scope)
    if cache is not None and chave in cache:
        if stats is not None:
            stats["cacheHits"] = int(stats.get("cacheHits", 0)) + 1
        caixas = cache[chave]
    else:
        if stats is not None:
            stats["detectorCalls"] = int(stats.get("detectorCalls", 0)) + 1
        import numpy as np
        from PIL import Image
        if det is None:
            det = _text_detector()
        if det is None:
            raise RuntimeError("detector de texto indisponível para verificar o zero resquício")
        topo = max(0, int(height * (1.0 - float(roi_ratio))))
        min_y = topo + 0.45 * (height - topo)
        try:
            with Image.open(caminho) as img:
                recorte = img.crop((0, topo, width, height)).convert("RGB")
            escala = min(1.0, 960.0 / max(1, recorte.width))
            if escala < 1.0:
                recorte = recorte.resize((int(round(recorte.width * escala)),
                                          max(1, int(round(recorte.height * escala)))), Image.LANCZOS)
            resultado = det.predict(np.array(recorte))
        except Exception:  # noqa: BLE001
            caixas = []
        else:
            caixas = []
            for pagina in resultado or []:
                if not hasattr(pagina, "get"):
                    continue
                polis = pagina.get("dt_polys")
                scores = pagina.get("dt_scores")
                if polis is None:
                    continue
                for i, poly in enumerate(polis):
                    sc = float(scores[i]) if scores is not None else 1.0
                    xs = [float(p[0]) / escala for p in poly]
                    ys = [float(p[1]) / escala + topo for p in poly]
                    x1, y1, x2, y2 = min(xs), min(ys), max(xs), max(ys)
                    bw, bh = x2 - x1, y2 - y1
                    if bh > height * BAND_RESIDUAL_MAX_H or bh < max(6.0, height * BAND_RESIDUAL_MIN_H):
                        continue
                    if bw < width * BAND_RESIDUAL_MIN_W or bw < bh * 1.2 or bw > width * 0.98:
                        continue
                    if y1 < min_y or y2 > height:
                        continue
                    caixas.append({"bbox": [x1, y1, x2, y2], "score": round(sc, 3)})
        if cache is not None:
            cache[chave] = caixas
    return [{"bbox": list(c["bbox"]), "score": c["score"]}
            for c in caixas if float(c.get("score", 0.0)) >= float(score_min)]


def detect_source_run(frames_dir, nomes, block_start, block_end, width, height,
                      roi_ratio=0.35, detector=None, search=BAND_RUN_SEARCH,
                      score_min=BAND_RUN_SCORE, cache=None, scope="", stats=None):
    """Run real do texto original que contém o bloco (tempos exatos + bbox).

    Acha a caixa da legenda num frame âncora com o detector do PaddleOCR e
    rastreia o mesmo padrão de glifos (top-hat + matchTemplate) para trás e para
    frente; para no primeiro frame em que o padrão some. Assim a tarja usa os
    frames em que a legenda original existe de fato, sem depender do offset do
    `.ass` nem de `BAND_PAD`, e não aparece em frames vazios.
    """
    import numpy as np
    try:
        import cv2
    except Exception:  # noqa: BLE001
        return None
    total = len(nomes or [])
    if total <= 0:
        return None
    bs = max(0, min(total - 1, int(block_start)))
    be = max(bs, min(total - 1, int(block_end)))
    mid = (bs + be) // 2
    boxes = []
    anchor = mid
    for cand in (mid, bs, be, mid - 3, mid + 3, mid - 6, mid + 6):
        if cand < 0 or cand >= total:
            continue
        try:
            boxes = _detect_subtitle_boxes(detector, os.path.join(frames_dir, nomes[cand]),
                                           width, height, roi_ratio, score_min=0.5,
                                           cache=cache, scope=scope, stats=stats)
        except Exception:  # noqa: BLE001
            boxes = []
        if boxes:
            anchor = cand
            break
    if not boxes:
        return None
    x1 = min(b["bbox"][0] for b in boxes)
    y1 = min(b["bbox"][1] for b in boxes)
    x2 = max(b["bbox"][2] for b in boxes)
    y2 = max(b["bbox"][3] for b in boxes)
    pad = 8
    ix1 = max(0, int(x1) - pad)
    iy1 = max(0, int(y1) - pad)
    ix2 = min(int(width), int(x2) + pad)
    iy2 = min(int(height), int(y2) + pad)
    try:
        gray = _load_gray(os.path.join(frames_dir, nomes[anchor]))
        templ = _glyph_tophat(gray, height)[iy1:iy2, ix1:ix2].astype(np.float32)
    except Exception:  # noqa: BLE001
        return None
    if templ.size == 0 or templ.shape[0] < 2 or templ.shape[1] < 2:
        return None
    mx, my = 30, 20
    sx1 = max(0, ix1 - mx)
    sy1 = max(0, iy1 - my)
    sx2 = min(int(width), ix2 + mx)
    sy2 = min(int(height), iy2 + my)

    def presenca(idx):
        try:
            g = _load_gray(os.path.join(frames_dir, nomes[idx]))
            patch = _glyph_tophat(g, height)[sy1:sy2, sx1:sx2].astype(np.float32)
            if patch.shape[0] < templ.shape[0] or patch.shape[1] < templ.shape[1]:
                return 0.0
            return float(cv2.matchTemplate(patch, templ, cv2.TM_CCOEFF_NORMED).max())
        except Exception:  # noqa: BLE001
            return 0.0

    lo = max(0, bs - int(search))
    hi = min(total - 1, be + int(search))
    inicio = fim = anchor
    f = anchor - 1
    while f >= lo and presenca(f) >= float(score_min):
        inicio = f
        f -= 1
    f = anchor + 1
    while f <= hi and presenca(f) >= float(score_min):
        fim = f
        f += 1
    return {
        "start_frame": inicio,
        "end_frame": fim,
        "bbox": [round(max(0.0, x1 - 6)), round(max(0.0, y1 - 6)),
                 round(min(float(width), x2 + 6)), round(min(float(height), y2 + 6))],
        "anchor_frame": anchor,
    }


# --------------------------------------------------------------------------- #
# Etapas
# --------------------------------------------------------------------------- #
def run(cmd, timeout=None, check=True):
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout,
                          encoding="utf-8", errors="replace")
    if check and proc.returncode != 0:
        detalhe = ((proc.stderr or "") + (proc.stdout or ""))[-600:]
        raise RuntimeError(f"comando falhou ({proc.returncode}): {' '.join(map(str, cmd))}\n{detalhe}")
    return proc


def find_ffmpeg():
    for cand in (shutil.which("ffmpeg"), r"C:\ffmpeg\bin\ffmpeg.exe",
                 os.path.join(ROOT, "tools", "ffmpeg", "bin", "ffmpeg.exe")):
        if cand and os.path.exists(cand):
            return cand
    return None


def find_ffprobe(ffmpeg):
    if not ffmpeg:
        return None
    cand = os.path.join(os.path.dirname(ffmpeg), "ffprobe.exe" if os.name == "nt" else "ffprobe")
    return cand if os.path.exists(cand) else shutil.which("ffprobe")


def find_radvideo():
    for cand in (r"C:\Program Files (x86)\RADVideo\radvideo64.exe",
                 r"C:\Program Files\RADVideo\radvideo64.exe",
                 os.path.join(ROOT, "tools", "radvideo64.exe")):
        if os.path.exists(cand):
            return cand
    return None


def probe_video(ffprobe, caminho):
    if not ffprobe:
        raise RuntimeError("ffprobe não encontrado (instale ffmpeg ou aponte FFMPEG_DIR)")
    out = run([ffprobe, "-v", "error", "-select_streams", "v:0",
               "-show_entries", "stream=width,height,r_frame_rate,nb_frames,duration",
               "-of", "json", caminho]).stdout
    info = json.loads(out or "{}")
    stream = (info.get("streams") or [{}])[0]
    num, _, den = str(stream.get("r_frame_rate") or "25/1").partition("/")
    fps = float(num) / float(den or 1) if den else 25.0
    return {"width": int(stream.get("width") or 0), "height": int(stream.get("height") or 0),
            "fps": round(fps, 3), "duration": float(stream.get("duration") or 0),
            "frames": int(stream.get("nb_frames") or 0)}


def to_mp4(origem, destino, radvideo=None, ffmpeg=None):
    """`.bik` → `.mp4` lossless. ffmpeg primeiro (builds atuais já leem Bink);
    sem ele, cai no RAD Video Tools com o subcomando `BinkConv`."""
    if origem.lower().endswith(".bik"):
        if ffmpeg:
            try:
                run([ffmpeg, "-y", "-i", origem, "-an", "-c:v", "libx264", "-crf", "0",
                     "-preset", "ultrafast", destino], timeout=7200)
                if os.path.exists(destino):
                    return destino
            except (RuntimeError, subprocess.TimeoutExpired):
                pass
        if radvideo:
            # radvideo64 é GUI: sem o subcomando BinkConv ele só abre a janela e
            # trava o pipeline (validação real com GBLOGO.bik).
            try:
                run([radvideo, "BinkConv", origem, destino], timeout=3600)
            except (RuntimeError, subprocess.TimeoutExpired) as exc:
                raise RuntimeError(f"RAD Video Tools falhou ao converter {os.path.basename(origem)}: {exc}") from exc
            if not os.path.exists(destino):
                raise RuntimeError("RAD Video Tools não gerou o .mp4")
            return destino
        raise RuntimeError(".bik exige ffmpeg com suporte a Bink ou radvideo64.exe")
    run([ffmpeg, "-y", "-i", origem, "-an", "-c:v", "libx264", "-crf", "0",
         "-preset", "ultrafast", destino], timeout=7200)
    return destino


def to_bik(radvideo, mp4, bik, timeout=300):
    """MP4 renderizado → `.bik` via `binkc`; devolve o `.bik` ou None.

    radvideo64 é binário GUI: se a interface não responder (sessão sem desktop,
    CLI sem suporte), o pipeline não pode travar; mantém o MP4 renderizado.
    """
    if not radvideo or not os.path.exists(radvideo):
        return None
    try:
        run([radvideo, "binkc", mp4, bik, "/n"], timeout=timeout, check=False)
    except (RuntimeError, subprocess.TimeoutExpired):
        try:
            if os.path.exists(bik):
                os.remove(bik)
        except OSError:
            pass
        return None
    return bik if os.path.exists(bik) else None


def extract_frames(ffmpeg, origem, pasta, audio):
    os.makedirs(pasta, exist_ok=True)
    saida = os.path.join(pasta, "%06d.png")
    try:  # ffmpeg >= 5.1: -fps_mode; o 9.x já removeu -vsync
        run([ffmpeg, "-y", "-i", origem, "-fps_mode", "passthrough", saida], timeout=7200)
    except RuntimeError:
        run([ffmpeg, "-y", "-i", origem, "-vsync", "0", saida], timeout=7200)
    # Áudio é opcional: Bink de logo/menu não tem faixa de som. `-map 0:a:0?`
    # evita o erro "Output file does not contain any stream"; sem áudio o render
    # segue em silêncio.
    try:
        run([ffmpeg, "-y", "-i", origem, "-vn", "-map", "0:a:0?",
             "-acodec", "copy" if origem.lower().endswith(".mp4") else "aac",
             audio], timeout=3600)
    except RuntimeError:
        pass
    if os.path.exists(audio) and os.path.getsize(audio) == 0:
        try:
            os.remove(audio)
        except OSError:
            pass
    return sorted(os.listdir(pasta))


OCR_MIN_CONF = 0.35     # fade-in/out de legenda fica abaixo de 0,5
SEGMENT_PAD = 9         # frames de contexto antes/depois de cada fala
MASK_DILATE = 14        # px de folga da máscara em volta da bbox do texto


def build_ocr(lang="en", score_threshold=OCR_MIN_CONF):
    """PaddleOCR com fallback de assinatura (2.x e 3.x).

    No Windows/CPU o oneDNN do PaddlePaddle 3.x quebra
    (`ConvertPirAttribute2RuntimeAttribute`), então `enable_mkldnn=False` vem
    primeiro; o 2.x não aceita o kwarg e cai na tentativa seguinte.
    """
    try:
        from paddleocr import PaddleOCR
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError("PaddleOCR não disponível no tools/env (rode setup_propainter.py)") from exc
    tentativas = [
        {"lang": lang, "use_textline_orientation": False, "enable_mkldnn": False,
         "text_rec_score_thresh": float(score_threshold)},
        {"lang": lang, "use_textline_orientation": False, "enable_mkldnn": False},
        {"lang": lang, "enable_mkldnn": False},
        {"lang": lang},
    ]
    ultimo = None
    for kw in tentativas:
        try:
            return PaddleOCR(**kw)
        except Exception as exc:  # noqa: BLE001  (assinatura/versão diferente)
            ultimo = exc
    raise RuntimeError(f"PaddleOCR indisponível: {ultimo}")


def run_ocr(ocr, imagem):
    """`predict()` no 3.x; `ocr()` no 2.x (deprecado no 3.x)."""
    if hasattr(ocr, "predict"):
        return ocr.predict(imagem)
    return ocr.ocr(imagem, cls=False)


def ocr_lines(resultado):
    """Normaliza a saída do OCR: 3.x = `rec_texts/rec_polys/rec_scores`;
    2.x = páginas com `[[poly, (texto, conf)], ...]`."""
    linhas = []
    for pagina in resultado or []:
        if hasattr(pagina, "get"):
            textos = pagina.get("rec_texts") or []
            polis = pagina.get("rec_polys")
            if polis is None:
                polis = pagina.get("dt_polys") or []
            confs = pagina.get("rec_scores") or []
            for i, texto in enumerate(textos):
                if i >= len(polis):
                    continue
                linhas.append({"text": str(texto or "").strip(),
                               "conf": float(confs[i]) if i < len(confs) else 1.0,
                               "poly": polis[i]})
            continue
        for linha in pagina or []:
            if not linha or len(linha) < 2:
                continue
            caixa, par = linha[0], linha[1]
            if isinstance(par, (list, tuple)):
                texto, conf = str(par[0] or ""), float(par[1])
            else:
                texto, conf = str(par or ""), 1.0
            linhas.append({"text": texto.strip(), "conf": conf, "poly": caixa})
    return linhas


def ocr_cache_scope(video, roi_ratio, lang, min_conf, step, largura_ocr):
    """Escopo do cache de OCR: mesmo vídeo/config reusa as detecções."""
    try:
        st = os.stat(video)
        tag = f"{os.path.abspath(video)}|{st.st_size}|{st.st_mtime_ns}"
    except Exception:  # noqa: BLE001
        tag = os.path.abspath(video) if video else "unknown"
    return (f"{OCR_CACHE_VERSION}|{tag}|roi={float(roi_ratio):.3f}|lang={lang}|"
            f"conf={float(min_conf):.3f}|step={int(step)}|w={int(largura_ocr)}")


def _ocr_bbox_ok(bbox, width, height, margin=2.0):
    """Caixa de OCR plausível: dentro do frame e com altura de linha de legenda."""
    try:
        x1, y1, x2, y2 = [float(v) for v in bbox[:4]]
    except Exception:  # noqa: BLE001
        return False
    if x2 <= x1 or y2 <= y1:
        return False
    if x1 < -margin or y1 < -margin or x2 > width + margin or y2 > height + margin:
        return False
    # linha de legenda cabe em 12% da altura; acima disso é forma do cenário
    # (ex.: "K" de 156 px acima da legenda no vídeo de 35 s).
    if (y2 - y1) > height * 0.12 or (x2 - x1) > width * 0.98:
        return False
    return True


def _ocr_frame_dets(ocr, caminho, idx, roi_ratio, min_conf, largura_ocr):
    """Detecções de OCR de um frame (bloco reutilizado no modo paralelo)."""
    from PIL import Image
    import numpy as np
    with Image.open(caminho) as img:
        largura, altura = img.size
        topo = int(altura * (1.0 - float(roi_ratio)))
        recorte = img.crop((0, topo, largura, altura)).convert("RGB")
        escala = 1.0
        if largura_ocr and recorte.width > largura_ocr:
            escala = largura_ocr / float(recorte.width)
            recorte = recorte.resize((largura_ocr, max(1, round(recorte.height * escala))),
                                    Image.LANCZOS)
        res = run_ocr(ocr, np.array(recorte))
    dets = []
    for linha in ocr_lines(res):
        texto, conf = linha["text"], linha["conf"]
        if not texto or conf < float(min_conf):
            continue
        xs = [p[0] / escala for p in linha["poly"]]
        ys = [p[1] / escala + topo for p in linha["poly"]]
        bbox = [min(xs), min(ys), max(xs), max(ys)]
        if not _ocr_bbox_ok(bbox, largura, altura):
            continue
        dets.append({"frame": idx, "text": texto, "conf": round(float(conf), 3),
                     "bbox": bbox})
    return dets


_OCR_WORKER = None


def _ocr_worker_init(lang, min_conf):
    global _OCR_WORKER
    _OCR_WORKER = build_ocr(lang, min_conf)


def _ocr_worker_batch(args):
    global _OCR_WORKER
    pasta, itens, roi_ratio, min_conf, largura_ocr = args
    saida = []
    for idx, nome in itens:
        saida.append((idx, nome, _ocr_frame_dets(
            _OCR_WORKER, os.path.join(pasta, nome), idx, roi_ratio, min_conf, largura_ocr)))
    return saida


def ocr_frames(pasta, frames, roi_ratio, step, lang="ch", progress=None,
               min_conf=OCR_MIN_CONF, cache=None, scope="", cache_path=None):
    """PaddleOCR na faixa inferior; devolve detecções cruas por frame.

    A faixa é reduzida para `largura_ocr` antes do OCR (CPU sem GPU: 1920 px
    custa ~13 s/frame, 1280 px ~6 s com o mesmo texto). As coordenadas voltam à
    escala do frame original. `min_conf` é baixo de propósito: no fade-in/out a
    legenda fica translúcida e o OCR devolve 0,35–0,5, não 0,9 — cortar em 0,5
    perdia os primeiros/últimos frames da fala. Com `AUTOLOCALIZE_OCR_WORKERS`
    > 1, os frames pendentes rodam em processos paralelos (mesmo modelo e
    parâmetros); `cache`/`cache_path` guardam checkpoint por frame para retomar.
    """
    from concurrent.futures import ProcessPoolExecutor, as_completed
    largura_ocr = int(os.environ.get("AUTOLOCALIZE_OCR_WIDTH", "1280") or 1280)
    try:
        workers = max(1, int(os.environ.get("AUTOLOCALIZE_OCR_WORKERS", "1") or 1))
    except Exception:  # noqa: BLE001
        workers = 1
    total = max(1, len(frames))
    alvo = [(i, nome) for i, nome in enumerate(frames) if i % max(1, step) == 0]
    por_frame = {}
    pendentes = []
    for idx, nome in alvo:
        chave = f"{scope}|{nome}" if scope else nome
        if cache is not None and chave in cache:
            por_frame[idx] = cache[chave]
        else:
            pendentes.append((idx, nome, chave))
    feitos = len(alvo) - len(pendentes)
    if progress and feitos:
        progress.tick(current=min(total, feitos), total=total)

    def registrar(idx, dets, chave):
        por_frame[idx] = dets
        if cache is not None:
            cache[chave] = dets

    if pendentes:
        if workers > 1 and len(pendentes) > 1:
            try:
                chunk = max(1, int(os.environ.get("AUTOLOCALIZE_OCR_CHUNK", "8") or 8))
            except Exception:  # noqa: BLE001
                chunk = 8
            chaves = {idx: chave for idx, _nome, chave in pendentes}
            tarefas = [[(idx, nome) for idx, nome, _ch in pendentes[j:j + chunk]]
                       for j in range(0, len(pendentes), chunk)]
            with ProcessPoolExecutor(
                    max_workers=min(workers, len(tarefas)),
                    initializer=_ocr_worker_init,
                    initargs=(lang, min_conf)) as ex:
                futuros = {ex.submit(_ocr_worker_batch,
                                     (pasta, itens, roi_ratio, min_conf, largura_ocr)): len(itens)
                           for itens in tarefas}
                for fut in as_completed(futuros):
                    for idx, _nome, dets in fut.result():
                        registrar(idx, dets, chaves[idx])
                    feitos += futuros[fut]
                    if progress:
                        progress.tick(current=min(total, feitos), total=total)
                    if cache is not None and cache_path:
                        save_band_detect_cache(cache_path, cache)
        else:
            ocr = build_ocr(lang, min_conf)
            for k, (idx, nome, chave) in enumerate(pendentes):
                dets = _ocr_frame_dets(ocr, os.path.join(pasta, nome), idx,
                                       roi_ratio, min_conf, largura_ocr)
                registrar(idx, dets, chave)
                feitos += 1
                if progress:
                    progress.tick(current=min(total, feitos), total=total)
                if cache is not None and cache_path and (k % 20 == 19):
                    save_band_detect_cache(cache_path, cache)
    if cache is not None and cache_path:
        save_band_detect_cache(cache_path, cache)
    deteccoes = []
    for idx, _nome in alvo:
        deteccoes.extend(por_frame.get(idx, []))
    return deteccoes


def source_lang_of(ocr_lang):
    """Código do PaddleOCR (`ch`, `en`...) → código do tradutor (`zh`, `en`...).

    O OCR usa `ch` para chinês; `unity-translate.py` só aceita
    `SUPPORTED_SOURCE_LANGS` (`en|zh|es|ja`). Sem esse mapa o tradutor sai com
    erro e a legenda automática ficava em inglês (fallback mudo).
    """
    cod = str(ocr_lang or "en").strip().lower()
    if cod in ("ch", "zh", "chi", "zho", "cn"):
        return "zh"
    return cod if cod in ("en", "es", "ja") else "en"


def translate_blocks(blocos, slug, lang, ollama_host="http://127.0.0.1:11434",
                     progress=None):
    """Traduz os blocos com o pipeline do projeto (rascunho MT + polimento)."""
    if not blocos:
        return []
    idioma = source_lang_of(lang)
    textos = [b["text"] for b in blocos]
    entrada = tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False, encoding="utf-8")
    for i, t in enumerate(textos):
        entrada.write(json.dumps({"id": str(i), "source": t, "text": t, "lang": idioma,
                                  "table": "video", "field": "subtitle"}, ensure_ascii=False) + "\n")
    entrada.close()
    saida = entrada.name + ".map.json"
    script = os.path.join(ROOT, "scripts", "unity-translate.py")
    traducoes = {}
    if os.path.exists(script):
        # `unity-translate.py` escreve um mapa {origem: tradução} (`--map`) e filtra
        # por `--types`; `--types ""` aceita os registros de vídeo (sem `type`).
        run([sys.executable, script, entrada.name, "--map", saida, "--source-lang", idioma,
             "--tone", "souls", "--batch", "8", "--types", ""], timeout=7200,
            check=False)
        try:
            with open(saida, encoding="utf-8") as fh:
                mapa = json.load(fh)
            if isinstance(mapa, dict):
                traducoes = {str(k): str(v) for k, v in mapa.items() if v}
        except Exception:  # noqa: BLE001
            traducoes = {}
    resultado = []
    for i, b in enumerate(blocos):
        alvo = traducoes.get(b["text"], "")
        if not alvo:
            alvo = b["text"]  # sem tradução: mantém o original em vez de perder a fala
        resultado.append({**b, "translation": alvo})
        if progress:
            progress.tick(current=i + 1, total=len(blocos))
    # VRAM livre para a GPU do ProPainter: descarrega todo modelo do Ollama.
    modelos_ollama = ["ali6parmak/hy-mt1.5:latest",
                      "MHKetbi/Unsloth_gemma3-12b-it:q3_K_M",
                      "qwen3-vl-8b-gpu"]
    try:
        sys.path.insert(0, os.path.join(ROOT, "scripts"))
        from translation_prompt import resolve_llm_model  # noqa: PLC0415
        atual = resolve_llm_model()
        if atual not in modelos_ollama:
            modelos_ollama.append(atual)
    except Exception:  # noqa: BLE001
        pass
    try:
        import urllib.request
        for modelo in modelos_ollama:
            req = urllib.request.Request(
                ollama_host + "/api/generate",
                data=json.dumps({"model": modelo, "prompt": "", "keep_alive": 0}).encode("utf-8"),
                headers={"Content-Type": "application/json"})
            urllib.request.urlopen(req, timeout=30).read()
    except Exception:  # noqa: BLE001
        pass
    return resultado


def expand_segments(blocos, total_frames, pad=SEGMENT_PAD):
    """Intervalos `[start - pad, end + pad]` das falas, unidos quando se tocam.

    Só esses frames vão à rede neural; frame sem legenda é cópia direta do
    original (o ProPainter no vídeo inteiro levava horas numa RTX 2060S). O
    `pad` de 9 frames (~0,4 s a 24 fps) cobre o fade-in e o fade-out da legenda,
    quando o OCR já não lê o texto mas ele ainda está na tela.
    """
    faixas = []
    for b in sorted(blocos, key=lambda x: int(x["start_frame"])):
        s = max(0, int(b["start_frame"]) - int(pad))
        e = min(int(total_frames) - 1, int(b["end_frame"]) + int(pad))
        if s > e:
            continue
        if faixas and s <= faixas[-1][1] + 1:
            faixas[-1] = (faixas[-1][0], max(faixas[-1][1], e))
        else:
            faixas.append((s, e))
    return faixas


def roi_box(blocos, width, height, margin=16, dilate=14, min_height=220):
    """Faixa mínima (múltipla de 8) que cobre as bboxes dilatadas + margem.

    A altura ganha contexto até `min_height` (uma linha de legenda tem ~80 px e
    o modelo precisa de vizinhança); largura e altura ficam alinhadas a 8 px,
    que é o que o ProPainter aceita no recorte.
    """
    x1 = min(float(b["bbox"][0]) for b in blocos) - dilate - margin
    x2 = max(float(b["bbox"][2]) for b in blocos) + dilate + margin
    y1 = min(float(b["bbox"][1]) for b in blocos) - dilate - margin
    y2 = max(float(b["bbox"][3]) for b in blocos) + dilate + margin
    if y2 - y1 < min_height:
        sobra = (min_height - (y2 - y1)) / 2.0
        y1 -= sobra
        y2 += sobra
    x0 = int(max(0.0, x1)) // 8 * 8
    y0 = int(max(0.0, y1)) // 8 * 8
    x3 = min(int(width), int(math.ceil(max(x2, 8.0) / 8.0)) * 8)
    y3 = min(int(height), int(math.ceil(max(y2, 8.0) / 8.0)) * 8)
    if x3 - x0 < 8 or y3 - y0 < 8:
        raise RuntimeError(f"ROI de inpainting inválida: {x3 - x0}x{y3 - y0}")
    return (x0, y0, x3 - x0, y3 - y0)


def objeto_union(blocos, dilate=MASK_DILATE):
    """União das bboxes do segmento, já dilatada (coordenadas do frame).

    A união vale para **todos** os frames da janela: no fade-in/fade-out o OCR
    não dispara, mas o texto continua na tela — mascarar só os frames lidos
    deixava a legenda inglesa escapando no começo e no fim de cada fala.
    """
    uniao = uniao_bbox([b["bbox"] for b in blocos])
    return [uniao[0] - dilate, uniao[1] - dilate, uniao[2] + dilate, uniao[3] + dilate]


def parse_ass(caminho):
    """Lê os `Dialogue:` de um `.ass` e devolve `[{start, end, text}]` em segundos.

    Usado por `--reuse-ass`: reaproveita a tradução/tempos já validados sem
    rodar OCR e tradução de novo (o texto PT-BR não muda).
    """
    cues = []
    with open(caminho, encoding="utf-8-sig") as fh:
        for linha in fh:
            if not linha.startswith("Dialogue:"):
                continue
            partes = linha.split(",", 9)
            if len(partes) < 10:
                continue
            def seg(t):
                h, m, s = t.strip().split(":")
                return int(h) * 3600 + int(m) * 60 + float(s)
            texto = re.sub(r"\{[^}]*\}", "", partes[9]).replace("\\N", " ").strip()
            if texto:
                cues.append({"start": seg(partes[1]), "end": seg(partes[2]), "text": texto})
    return cues


def glyph_mask(gray, area, dilate=5):
    """Máscara no formato das letras (brilho + contorno escuro), não retângulo.

    `area` é a união das bboxes do segmento; a máscara fica restrita a ela. O
    texto branco com contorno escuro aparece em fundo claro e escuro; a
    dilatação pequena cobre só a sombra do glifo, sem bloco retangular.
    """
    import cv2
    import numpy as np
    g = gray.astype(np.uint8)
    # Top-hat isola traço fino e claro (letra) de manchas largas do fundo:
    # funciona no preto, no branco e nas nuvens; o contorno escuro do texto
    # entra junto depois da dilatação pequena.
    th = cv2.morphologyEx(g, cv2.MORPH_TOPHAT, np.ones((15, 15), np.uint8))
    m = ((th > 55) & (g > 190)).astype(np.uint8) * 255
    x1, y1, x2, y2 = [int(v) for v in area]
    keep = np.zeros_like(m)
    keep[max(0, y1 - 6):y2 + 6, max(0, x1 - 6):x2 + 6] = 255
    m = cv2.bitwise_and(m, keep)
    if dilate:
        m = cv2.dilate(m, np.ones((int(dilate), int(dilate)), np.uint8))
    return m


def prepare_segments(work_dir, frames_dir, frames, blocos, pad=SEGMENT_PAD, margin=16,
                     dilate=MASK_DILATE, min_height=220, mask_mode="glyph",
                     mask_dilate=5):
    """Recorta frames e máscaras por segmento de fala (ROI mínima).

    Cada segmento grava `<work_dir>/seg_NNN/frames` e `/masks` só com os frames
    com legenda (mais `pad` de contexto); o ProPainter nunca vê o vídeo inteiro
    nem o frame 1080p completo. **Máscara propagada:** a união dilatada das
    bboxes do segmento é desenhada em todos os frames da janela expandida, de
    modo que o LaMa limpe o fade-in inicial e o fade-out final por inteiro.
    """
    from PIL import Image, ImageDraw
    if not frames:
        raise RuntimeError("nenhum frame para recortar os segmentos")
    with Image.open(os.path.join(frames_dir, frames[0])) as img:
        largura, altura = img.size
    segmentos = []
    for idx, (s, e) in enumerate(expand_segments(blocos, len(frames), pad=pad)):
        alvo = [b for b in blocos
                if int(b["end_frame"]) >= s and int(b["start_frame"]) <= e]
        x, y, w, h = roi_box(alvo, largura, altura, margin=margin, dilate=dilate,
                             min_height=min_height)
        pasta = os.path.join(work_dir, f"seg_{idx + 1:03d}")
        frames_seg = os.path.join(pasta, "frames")
        masks_seg = os.path.join(pasta, "masks")
        os.makedirs(frames_seg, exist_ok=True)
        os.makedirs(masks_seg, exist_ok=True)
        nomes = frames[s:e + 1]
        caixa_uniao = objeto_union(alvo, dilate=dilate)
        area = [max(0.0, caixa_uniao[0] - x), max(0.0, caixa_uniao[1] - y),
                min(float(w), caixa_uniao[2] - x), min(float(h), caixa_uniao[3] - y)]
        # Máscara de glifo por frame: cada fala tem sua linha e posição, e no
        # fade o texto ainda aparece; a união de amostras deixava falas de fora.
        for i, nome in enumerate(nomes):
            with Image.open(os.path.join(frames_dir, nome)) as img:
                img.crop((x, y, x + w, y + h)).save(os.path.join(frames_seg, f"{i:04d}.png"))
                mascara_glifo = None
                if mask_mode == "glyph":
                    import numpy as np
                    cinza = np.array(img.crop((x, y, x + w, y + h)).convert("L"))
                    mascara_glifo = glyph_mask(cinza, area, dilate=mask_dilate)
            if mascara_glifo is not None and mascara_glifo.any():
                Image.fromarray(mascara_glifo).save(os.path.join(masks_seg, f"{i:04d}.png"))
            else:
                mascara = Image.new("L", (w, h), 0)
                ImageDraw.Draw(mascara).rectangle(area, fill=255)
                mascara.save(os.path.join(masks_seg, f"{i:04d}.png"))
        segmentos.append({"index": idx + 1, "start": s, "end": e, "frames": nomes,
                          "box": [x, y, w, h], "dir": pasta,
                          "mask_union": [round(v, 1) for v in caixa_uniao],
                          "mask_propagated": True,
                          "frames_dir": frames_seg, "masks_dir": masks_seg})
    return segmentos


def sync_cues(blocos, segmentos, fps, pad=SEGMENT_PAD):
    """Timestamps do `.ass` colados na janela mascarada de cada fala.

    A legenda PT-BR começa no frame em que a máscara começa e termina no frame
    em que ela termina, e não no frame em que o OCR viu o texto: assim o inglês
    do fade não aparece sem PT por cima. Eventos consecutivos nunca se
    sobrepõem — o que termina é cortado no começo do seguinte.
    """
    fps = max(float(fps or 0), 1e-6)
    ordem = list(segmentos or [])
    cues = []
    for b in sorted(blocos, key=lambda x: (int(x["start_frame"]), int(x["end_frame"]))):
        s = max(0, int(b["start_frame"]) - int(pad))
        e = int(b["end_frame"]) + int(pad)
        dono = next((s_ for s_ in ordem
                     if int(s_["start"]) <= int(b["start_frame"]) <= int(s_["end"])), None)
        if dono:
            s = max(s, int(dono["start"]))
            e = min(e, int(dono["end"]))
        if e < s:
            e = s
        cues.append({"start_frame": s, "end_frame": e,
                     "start": s / fps, "end": (e + 1) / fps,
                     "text": b.get("translation") or b["text"]})
    for atual, seguinte in zip(cues, cues[1:]):
        if seguinte["start"] < atual["end"]:
            atual["end"] = max(atual["start"], seguinte["start"])
    return cues


def find_torch_python(propainter_dir=None):
    """Interpretador com PyTorch (o `tools/env` tem Paddle, não tem torch).

    O ProPainter roda em processo próprio e pode usar outro Python: procura em
    ordem e confirma com `import torch`. Sem nenhum, falha — não cai para CPU.
    """
    candidatos = [os.path.join(ROOT, "tools", "env", "Scripts", "python.exe"),
                  os.path.join(ROOT, "tools", "env", "bin", "python"),
                  sys.executable, "py", "python"]
    for cand in candidatos:
        if cand in ("py", "python"):
            cmd = [cand, "-3", "-c", "import torch"] if cand == "py" else [cand, "-c", "import torch"]
        else:
            if not os.path.exists(cand):
                continue
            cmd = [cand, "-c", "import torch"]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        except Exception:  # noqa: BLE001
            continue
        if proc.returncode == 0:
            return cand
    raise RuntimeError(
        "nenhum interpretador com PyTorch: instale torch CUDA (cu121) no `tools/env` "
        "ou no Python global; inpainting em CPU não é opção (levaria horas)")


def cuda_info(python):
    """Confirma CUDA e devolve `(dispositivo, nome da GPU)`.

    Trava de segurança: com `torch.cuda.is_available() == False` o pipeline
    aborta com erro explícito em vez de rodar silenciosamente na CPU.
    """
    codigo = ("import torch;"
              "print(torch.cuda.get_device_name(0) if torch.cuda.is_available() else '');"
              "raise SystemExit(0 if torch.cuda.is_available() else 3)")
    cmd = [python, "-3", "-c", codigo] if python == "py" else [python, "-c", codigo]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    nome = (proc.stdout or "").strip().splitlines()[-1] if (proc.stdout or "").strip() else ""
    if proc.returncode != 0 or not nome:
        raise RuntimeError(
            f"ProPainter sem CUDA em {python}: `torch.cuda.is_available()` = False. "
            "Reinstale torch cu121 (`pip install torch --index-url "
            "https://download.pytorch.org/whl/cu121`); rodar em CPU levaria horas.")
    return "cuda:0", nome


_TORCH_PY = None
_CUDA = None


def torch_runtime(propainter_dir=None):
    """Interpretador com torch e a GPU dele, resolvidos uma vez por execução."""
    global _TORCH_PY, _CUDA
    if _TORCH_PY is None:
        _TORCH_PY = find_torch_python(propainter_dir)
    if _CUDA is None:
        _CUDA = cuda_info(_TORCH_PY)
    return _TORCH_PY, _CUDA


def prefill_segment(seg, radius=15, dilate=9):
    """Apaga o texto do recorte ANTES do ProPainter (`cv2.inpaint` Telea).

    O ProPainter mistura os pixels das janelas temporais no resultado; sem isso
    deixava um fantasma da legenda inglesa dentro do buraco, porque o frame de
    origem ainda tinha o texto. Com o buraco já preenchido não há o que copiar.
    """
    try:
        import cv2
        import numpy as np
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError("opencv ausente no tools/env (pre-fill do segmento)") from exc
    destino = os.path.join(seg["dir"], "prefill")
    os.makedirs(destino, exist_ok=True)
    for i, _nome in enumerate(seg["frames"]):
        img = cv2.imread(os.path.join(seg["frames_dir"], f"{i:04d}.png"))
        mascara = cv2.imread(os.path.join(seg["masks_dir"], f"{i:04d}.png"), cv2.IMREAD_GRAYSCALE)
        if img is None or mascara is None:
            raise RuntimeError(f"frame ou máscara ausente no segmento {seg['index']}")
        if np.count_nonzero(mascara):
            mascara = cv2.dilate(mascara, np.ones((dilate, dilate), np.uint8))
            # Telea em escala nativa numa máscara larga leva segundos por frame;
            # em 1/4 o preenchimento é instantâneo e o ProPainter refina depois.
            altura, largura = img.shape[:2]
            escala = min(1.0, 520.0 / max(largura, altura))
            if escala < 1.0:
                pequeno = (max(1, int(round(largura * escala))), max(1, int(round(altura * escala))))
                base = cv2.resize(img, pequeno, interpolation=cv2.INTER_AREA)
                mpeq = cv2.resize(mascara, pequeno, interpolation=cv2.INTER_NEAREST)
                base = cv2.inpaint(base, mpeq, max(3, int(round(radius * escala))),
                                   cv2.INPAINT_TELEA)
                img = cv2.resize(base, (largura, altura), interpolation=cv2.INTER_LINEAR)
            else:
                img = cv2.inpaint(img, mascara, radius, cv2.INPAINT_TELEA)
        cv2.imwrite(os.path.join(destino, f"{i:04d}.png"), img)
    seg["prefill_dir"] = destino
    return destino


def inpaint(propainter_dir, frames_dir, masks_dir, out_dir, subvideo=30, fp16=True,
            neighbor=6, ref_stride=15, fps=24, resize=1.0):
    """Roda o ProPainter num recorte e devolve a pasta dos frames limpos.

    `--save_frames` é obrigatório: sem ele o ProPainter grava só `.mp4`, e a
    recomposição com o frame original precisa dos PNGs. `--resize_ratio`
    processa em escala menor (0,75; 0,5 num recorte de 1920 px) e o ProPainter
    devolve o PNG no tamanho do recorte. `cuda_info` aborta se não houver GPU.
    """
    script = os.path.join(propainter_dir, "inference_propainter.py")
    if not os.path.exists(script):
        raise RuntimeError("ProPainter não instalado (rode scripts/video/setup_propainter.py)")
    python, _ = torch_runtime(propainter_dir)
    cmd = [python, script, "--video", frames_dir, "--mask", masks_dir,
           "--output", out_dir, "--subvideo_length", str(int(subvideo)),
           "--neighbor_length", str(int(neighbor)), "--ref_stride", str(int(ref_stride)),
           "--resize_ratio", str(float(resize)),
           "--save_fps", str(max(1, int(round(fps)))), "--save_frames"]
    if fp16:
        cmd.append("--fp16")
    run(cmd, timeout=24 * 3600)
    # ProPainter grava em `<output>/<nome do vídeo>/frames/`, não direto em
    # `<output>/frames`: procura o primeiro `frames` com PNG.
    limpos = None
    for raiz, _dirs, arquivos in os.walk(out_dir):
        if os.path.basename(raiz) == "frames" and any(a.lower().endswith(".png") for a in arquivos):
            limpos = raiz
            break
    if not limpos:
        raise RuntimeError(f"ProPainter não gerou frames em {out_dir}")
    return limpos


LAMA_PADRAO = r"C:\ComfyUI\models\inpaint\big-lama.pt"


def find_lama(explicito=None):
    """Modelo LaMa TorchScript: explícito, env, ComfyUI ou `weights/`."""
    for cand in (explicito, os.environ.get("AUTOLOCALIZE_LAMA"), LAMA_PADRAO,
                 os.path.join(ROOT, "weights", "big-lama.pt")):
        if cand and os.path.exists(cand):
            return cand
    raise RuntimeError("modelo LaMa não encontrado (big-lama.pt); passe --lama-model")


def lama_all(segmentos, modelo=None, device="cuda", batch=4, work_dir=None):
    """Roda o LaMa TorchScript em TODOS os segmentos numa execução só.

    LaMa é por frame: ~0,3 s por recorte de 632×224 na RTX 2060 Super, contra
    segundos por frame do ProPainter. Uma execução só carrega o modelo uma vez
    (carregar por segmento custava ~20 s cada). Devolve as pastas limpas.
    """
    if not segmentos:
        return []
    script = os.path.join(ROOT, "scripts", "video", "lama_inpaint.py")
    if not os.path.exists(script):
        raise RuntimeError("scripts/video/lama_inpaint.py ausente")
    python, _ = torch_runtime()
    jobs = [{"index": s["index"], "frames": s["frames_dir"], "masks": s["masks_dir"],
             "output": os.path.join(s["dir"], "clean")} for s in segmentos]
    caminho = os.path.join(work_dir or segmentos[0]["dir"], "lama_jobs.json")
    with open(caminho, "w", encoding="utf-8") as fh:
        json.dump(jobs, fh, ensure_ascii=False)
    run([python, script, "--jobs", caminho, "--model", find_lama(modelo),
         "--device", device, "--batch", str(int(batch))], timeout=6 * 3600)
    return [j["output"] for j in jobs]


def inpaint_segment(propainter_dir, seg, subvideo=48, neighbor=10, ref_stride=10, fps=24,
                    resize=1.0):
    """Prefill + ProPainter só no recorte do segmento (FP16, escala nativa)."""
    entrada = prefill_segment(seg)
    limpos = inpaint(propainter_dir, entrada, seg["masks_dir"],
                     os.path.join(seg["dir"], "clean"), subvideo=subvideo, fp16=True,
                     neighbor=neighbor, ref_stride=ref_stride, fps=fps, resize=resize)
    return limpos, resize


def stitch_segment(frames_dir, seg, limpos_dir, final_dir, feather=4, ghost_blur=0,
                   uniform_fill=True):
    """Devolve o recorte limpo ao frame original, só na área mascarada.

    A máscara (já dilatada) recebe um desfoque de `feather` px para a emenda não
    aparecer; todo o resto do frame continua pixel a pixel o original. Dentro
    da máscara o resultado do ProPainter leva ainda um desfoque `ghost_blur`:
    sobre brilho forte o modelo às vezes devolve um eco fraco da legenda, e o
    borrão (coberto pela legenda nova) apaga esse eco.
    """
    from PIL import Image, ImageFilter
    x, y, w, h = [int(v) for v in seg["box"]]
    for i, nome in enumerate(seg["frames"]):
        original = Image.open(os.path.join(frames_dir, nome)).convert("RGB")
        mascara = Image.open(os.path.join(seg["masks_dir"], f"{i:04d}.png")).convert("L")
        if mascara.getbbox() is None:
            original.save(os.path.join(final_dir, nome))
            continue
        limpo = Image.open(os.path.join(limpos_dir, f"{i:04d}.png")).convert("RGB")
        if limpo.size != (w, h):
            limpo = limpo.resize((w, h), Image.LANCZOS)
        if ghost_blur:
            borrado = limpo.filter(ImageFilter.GaussianBlur(ghost_blur))
            limpo = Image.composite(borrado, limpo, mascara)
        if uniform_fill:
            # Fundo preto/branco: preenche o miolo com a cor local. Sem isso o
            # ProPainter deixa um eco fraco do texto no fade para preto.
            import numpy as np
            import cv2
            arr = np.array(limpo)
            m = np.array(mascara)
            anel = cv2.dilate(m, np.ones((21, 21), np.uint8)) - m
            vals = arr[anel > 0]
            if len(vals) > 100 and float(vals.std()) < 15.0:
                arr[m > 0] = np.median(vals, axis=0).astype(np.uint8)
                limpo = Image.fromarray(arr)
        suave = mascara.filter(ImageFilter.GaussianBlur(feather)) if feather else mascara
        original.paste(Image.composite(limpo, original.crop((x, y, x + w, y + h)), suave), (x, y))
        original.save(os.path.join(final_dir, nome))
    return final_dir


def torch_available():
    try:
        import torch  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def ass_filter_path(caminho):
    r"""Caminho do `.ass` para o filtro `ass=`: escapa `:` e a barra invertida.

    O parser de filtros do ffmpeg trata `:` como separador de opção; sem o
    escape `F:\...` vira "Unable to parse original_size" e o render falha.
    """
    p = os.path.abspath(caminho).replace("\\", "/")
    return p.replace(":", "\\:")


def render(ffmpeg, frames_dir, audio, ass_path, destino, fps):
    """Queima o `.ass` (quando há) nos frames limpos e remuxa o áudio original."""
    cmd = [ffmpeg, "-y", "-framerate", str(fps),
           "-i", os.path.join(frames_dir, "%06d.png")]
    if audio and os.path.exists(audio):
        cmd += ["-i", audio]
    if ass_path:
        cmd += ["-vf", f"ass='{ass_filter_path(ass_path)}'"]
    cmd += ["-c:v", "libx264", "-crf", "16", "-preset", "medium",
            "-pix_fmt", "yuv420p"]
    if audio and os.path.exists(audio):
        cmd += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
    cmd.append(destino)
    run(cmd, timeout=24 * 3600)
    return destino


# --------------------------------------------------------------------------- #
# Orquestração
# --------------------------------------------------------------------------- #
def pipeline(video, slug, roi_ratio=0.35, subvideo=48, font_size=None,
             dry_run=False, ocr_step=1, lang="ch", work_root=None,
             inpaint_engine="lama", lama_model=None, neighbor=10, ref_stride=10,
             mask_dilate=5, reuse_ass=None, resize=1.0):
    from progress_tracker import Progress, progress_path

    if not os.path.exists(video):
        raise FileNotFoundError(video)
    extensao = os.path.splitext(video)[1].lower()
    if extensao not in VIDEO_EXTS:
        raise ValueError(f"extensão não suportada: {extensao}")
    stem = os.path.splitext(os.path.basename(video))[0]
    base = os.path.join(ROOT, "projects", slug) if slug else work_root
    trabalho = os.path.join(base, "04_textures", "video_work", stem)
    os.makedirs(trabalho, exist_ok=True)
    progress = Progress(progress_path(slug), task_type="video_batch", slug=slug,
                        title=f"Vídeo {stem}", stage=STEPS[0], model="ffmpeg", total=5)
    ffmpeg, ffprobe = find_ffmpeg(), None
    if not ffmpeg:
        progress.fail("ffmpeg não encontrado")
        raise RuntimeError("ffmpeg não encontrado")
    ffprobe = find_ffprobe(ffmpeg)
    try:
        origem = video
        if extensao == ".bik":
            origem = to_mp4(video, os.path.join(trabalho, "source.mp4"), find_radvideo(), ffmpeg)
        info = probe_video(ffprobe, origem)
        progress.stage(STEPS[0], model="ffmpeg", total=info.get("frames") or 100)
        frames_dir = os.path.join(trabalho, "frames")
        audio = os.path.join(trabalho, "audio.aac")
        frames = extract_frames(ffmpeg, origem, frames_dir, audio)
        progress.tick(current=len(frames), total=len(frames))

        relatorio = os.path.join(trabalho, "subtitles_extracted.json")
        segundos_ocr = 0.0
        segundos_traducao = 0.0
        if reuse_ass:
            # Tradução/tempos já validados: pula OCR e tradução, mantém o texto.
            cues_ass = parse_ass(reuse_ass)
            faixa = [int(info["width"] * 0.05), int(info["height"] * 0.80),
                     int(info["width"] * 0.95), int(info["height"] * 0.97)]
            blocos = []
            for c in cues_ass:
                s = max(0, int(round(c["start"] * info["fps"])))
                e = min(len(frames) - 1, max(s, int(round(c["end"] * info["fps"])) - 1))
                if s >= len(frames):
                    continue  # fala depois do fim do vídeo (ex.: teste de 35 s com .ass longo)
                # No modo band a tarja é dimensionada pela bbox real do texto
                # original (detect_source_bbox); a faixa fixa só serve ao legado.
                blocos.append({"start_frame": s, "end_frame": e, "text": c["text"],
                               "translation": c["text"],
                               "bbox": None if inpaint_engine == "band" else faixa,
                               "frames": e - s + 1})
            deteccoes = []
            with open(relatorio, "w", encoding="utf-8") as fh:
                json.dump({"video": video, "fps": info["fps"], "width": info["width"],
                           "height": info["height"], "duration": info["duration"],
                           "roiBottomRatio": roi_ratio, "blocks": blocos,
                           "reuseAss": reuse_ass, "detections": 0}, fh,
                          ensure_ascii=False, indent=1)
        else:
            progress.stage(STEPS[1], model="PaddleOCR", total=len(frames))
            ocr_cache_path = os.path.join(trabalho, OCR_CACHE_NAME)
            ocr_cache = load_band_detect_cache(ocr_cache_path)
            largura_ocr = int(os.environ.get("AUTOLOCALIZE_OCR_WIDTH", "1280") or 1280)
            ocr_scope = ocr_cache_scope(video, roi_ratio, lang, OCR_MIN_CONF, ocr_step, largura_ocr)
            inicio_ocr = time.time()
            deteccoes = ocr_frames(frames_dir, frames, roi_ratio, ocr_step, lang, progress,
                                   cache=ocr_cache, scope=ocr_scope, cache_path=ocr_cache_path)
            segundos_ocr = round(time.time() - inicio_ocr, 2)
            save_band_detect_cache(ocr_cache_path, ocr_cache)
            # Caixa fora do frame/alta demais é ruído do detector (ex.: forma
            # do cenário na borda); não pode virar fala nem tarja.
            deteccoes = [d for d in deteccoes
                         if _ocr_bbox_ok(d.get("bbox"), info["width"], info["height"])]
            blocos = group_detections(merge_frame_detections(deteccoes))
            # Um único frame amostrado é 1/(fps/step) de segundo: legenda real aparece
            # em pelo menos dois; o resto é ruído de OCR ("Y", "2") que só sujaria a máscara.
            blocos = [b for b in blocos if int(b.get("frames") or 0) > 1]
            blocos = merge_split_blocks(blocos)
            with open(relatorio, "w", encoding="utf-8") as fh:
                json.dump({"video": video, "fps": info["fps"], "width": info["width"],
                           "height": info["height"], "duration": info["duration"],
                           "roiBottomRatio": roi_ratio, "blocks": blocos,
                           "detections": len(deteccoes)}, fh, ensure_ascii=False, indent=1)

            progress.stage(STEPS[2], model="hy-mt1.5 → gemma3-12b", total=len(blocos))
            inicio_traducao = time.time()
            blocos = translate_blocks(blocos, slug, lang, progress=progress)
            segundos_traducao = round(time.time() - inicio_traducao, 2)
            with open(relatorio, "w", encoding="utf-8") as fh:
                json.dump({"video": video, "fps": info["fps"], "width": info["width"],
                           "height": info["height"], "duration": info["duration"],
                           "roiBottomRatio": roi_ratio, "blocks": blocos,
                           "detections": len(deteccoes)}, fh, ensure_ascii=False, indent=1)
        if dry_run:
            progress.complete("Seco: OCR e tradução prontos, sem render")
            return {"ok": True, "dryRun": True, "report": relatorio, "blocks": len(blocos)}

        steps = steps_for(inpaint_engine)
        if not needs_cuda(inpaint_engine):
            # ---- tarja opaca (band): Pillow + ffmpeg, sem GPU e sem rede ----
            progress.stage(steps[3], model="tarja opaca (band)", total=len(frames))
            inicio_band = time.time()
            pad_band = 0
            alinhados = 0
            segundos_runs = 0.0
            segundos_resid = 0.0
            segundos_render = 0.0
            det_cache_path = os.path.join(trabalho, BAND_DETECT_CACHE_NAME)
            det_cache = load_band_detect_cache(det_cache_path)
            det_scope = band_detect_scope(video, info["width"], info["height"], roi_ratio)
            det_stats = {"detectorCalls": 0, "cacheHits": 0}
            try:
                inicio_runs = time.time()
                # A janela e a bbox da tarja vêm do run real do texto original no
                # vídeo (template de glifos rastreado frame a frame): no
                # `--reuse-ass` isso corrige o offset do `.ass`; no OCR a caixa do
                # reconhecimento é folgada/variável entre frames, e o detector dá a
                # bbox justa sem a tarja depender de BAND_PAD.
                novos = []
                for b in blocos:
                    run = detect_source_run(frames_dir, frames, b["start_frame"],
                                            b["end_frame"], info["width"], info["height"],
                                            roi_ratio, cache=det_cache, scope=det_scope,
                                            stats=det_stats)
                    nb = dict(b)
                    if run:
                        nb["start_frame"] = run["start_frame"]
                        nb["end_frame"] = run["end_frame"]
                        nb["bbox"] = run["bbox"]
                        nb["frames"] = run["end_frame"] - run["start_frame"] + 1
                        alinhados += 1
                    elif reuse_ass:
                        nb["bbox"] = detect_source_bbox(frames_dir, frames, b["start_frame"],
                                                        b["end_frame"], info["width"],
                                                        info["height"], roi_ratio)
                        pad_band = BAND_PAD  # fallback só sem run detectado
                    novos.append(nb)
                blocos = novos
                segundos_runs = round(time.time() - inicio_runs, 2)
                cues = band_cues(blocos, len(frames), info["fps"], info["width"], info["height"],
                                 font_size=font_size, pad=pad_band)
                # Regra fundamental: nenhum resquício da legenda original pode ficar
                # fora da tarja; se escapar, aborta antes do render.
                validate_band_coverage(cues)
                frames_resid = transition_fade_frames(cues, len(frames))
                inicio_resid = time.time()
                residuos = find_band_residuals(frames_dir, frames, cues, info["width"],
                                               info["height"], frames=frames_resid,
                                               roi_ratio=roi_ratio, cache=det_cache,
                                               scope=det_scope, stats=det_stats)
                segundos_resid = round(time.time() - inicio_resid, 2)
                if residuos:
                    exemplos = "; ".join(
                        f"frame {r['frame']} caixa {r['bbox']}" for r in residuos[:5])
                    raise RuntimeError(
                        "regra fundamental da tarja violada: "
                        f"{len(residuos)} texto(s) original(is) fora da tarja em "
                        f"{len(set(r['frame'] for r in residuos))} frame(s) de "
                        f"transição/fade ({exemplos})")
            finally:
                save_band_detect_cache(det_cache_path, det_cache)
            band_dir = os.path.join(trabalho, "band")
            inicio_render = time.time()
            frames_band = render_band_frames(frames_dir, frames, cues, band_dir)
            segundos_render = round(time.time() - inicio_render, 2)
            segundos_band = round(time.time() - inicio_band, 1)
            relatorio_band = {
                "engine": "band", "device": "cpu", "blocks": len(cues), "cues": len(cues),
                "frames_total": len(frames), "frames_band": frames_band,
                "seconds": segundos_band, "originalCovered": True,
                "residualChecked": len(frames_resid), "residualHits": 0,
                "timing": ("source_runs" if reuse_ass and alinhados else
                           ("fallback" if reuse_ass else
                            ("ocr_source_runs" if alinhados else "ocr_runs"))),
                "alignedBlocks": alinhados,
                "secondsOcr": segundos_ocr, "secondsTranslation": segundos_traducao,
                "secondsSourceRuns": segundos_runs, "secondsResidual": segundos_resid,
                "secondsRender": segundos_render,
                "detectorCalls": det_stats["detectorCalls"],
                "detectionCacheHits": det_stats["cacheHits"],
                "cues_info": [{"start_frame": c["start_frame"], "end_frame": c["end_frame"],
                               "start": round(c["start"], 3), "end": round(c["end"], 3),
                               "band": [c["band"]["x"], c["band"]["y"], c["band"]["w"], c["band"]["h"]],
                               "text": c["band"]["text"]} for c in cues]}
            with open(os.path.join(trabalho, "inpaint_report.json"), "w", encoding="utf-8") as fh:
                json.dump(relatorio_band, fh, ensure_ascii=False, indent=1)
            with open(relatorio, "w", encoding="utf-8") as fh:
                json.dump({"video": video, "fps": info["fps"], "width": info["width"],
                           "height": info["height"], "duration": info["duration"],
                           "roiBottomRatio": roi_ratio, "inpaintEngine": "band",
                           "blocks": blocos, "cues": cues, "detections": len(deteccoes)},
                          fh, ensure_ascii=False, indent=1)
            progress.stage(steps[3], model="tarja opaca (band)", total=max(1, len(cues)))
            progress.tick(current=len(cues), total=max(1, len(cues)))
            progress.stage(steps[4], model="ffmpeg/libx264", total=len(frames))
            saida_dir = os.path.join(base, "04_textures", "videos")
            os.makedirs(saida_dir, exist_ok=True)
            destino = os.path.join(saida_dir,
                                   f"{stem}_PTBR{'.mp4' if extensao in SAIDA_MP4 else extensao}")
            render(ffmpeg, band_dir, audio, None, destino, info["fps"])
            if extensao == ".bik":
                bik = os.path.join(saida_dir, f"{stem}_PTBR.bik")
                feito = to_bik(find_radvideo(), destino, bik)
                if feito:
                    destino = feito
            progress.complete("Vídeo traduzido", preview_image_path=relatorio)
            return {"ok": True, "engine": "band", "output": destino, "report": relatorio,
                    "blocks": len(cues), "cues": len(cues), "frames": len(frames),
                    "framesBand": frames_band, "secondsBand": segundos_band,
                    "secondsOcr": segundos_ocr, "secondsTranslation": segundos_traducao,
                    "secondsSourceRuns": segundos_runs, "secondsResidual": segundos_resid,
                    "secondsRender": segundos_render,
                    "detectorCalls": det_stats["detectorCalls"],
                    "cacheHits": det_stats["cacheHits"],
                    "residualChecked": len(frames_resid),
                    "fps": info["fps"], "resolution": f'{info["width"]}x{info["height"]}'}

        progress.stage(STEPS[3], model="ProPainter (FP16, CUDA)", total=len(frames))
        segmentos = prepare_segments(trabalho, frames_dir, frames, blocos,
                                     mask_mode="glyph", mask_dilate=mask_dilate)
        enviados = sum(len(s["frames"]) for s in segmentos)
        final_dir = os.path.join(trabalho, "final")
        os.makedirs(final_dir, exist_ok=True)
        # Frame sem legenda não passa pela rede neural: cópia direta.
        dentro = set()
        for s in segmentos:
            dentro.update(s["frames"])
        for nome in frames:
            if nome not in dentro:
                shutil.copy2(os.path.join(frames_dir, nome), os.path.join(final_dir, nome))
        prog = os.path.join(ROOT, "tools", "propainter")
        dispositivo, gpu_nome = torch_runtime(prog)[1]
        relatorio_inpaint = {"engine": inpaint_engine,
                             "device": f"{dispositivo} {gpu_nome}", "fp16": True,
                             "frames_total": len(frames), "frames_inpaint": enviados,
                             "segments": []}
        if inpaint_engine == "lama":
            lama_all(segmentos, lama_model, work_dir=trabalho)
        feitos = 0
        for seg in segmentos:
            inicio = time.time()
            if inpaint_engine == "lama":
                limpos, resize = os.path.join(seg["dir"], "clean"), "lama"
            else:
                limpos, escala = inpaint_segment(prog, seg, subvideo=subvideo,
                                                neighbor=neighbor, ref_stride=ref_stride,
                                                fps=info["fps"], resize=resize)
            stitch_segment(frames_dir, seg, limpos, final_dir, ghost_blur=0)
            segundos = round(time.time() - inicio, 1)
            relatorio_inpaint["segments"].append({
                "index": seg["index"], "start_frame": seg["start"], "end_frame": seg["end"],
                "frames": len(seg["frames"]), "roi": seg["box"], "resize": escala,
                "mask_union": seg.get("mask_union"),
                "mask_propagated": bool(seg.get("mask_propagated")),
                "seconds": segundos})
            feitos += len(seg["frames"])
            progress.tick(current=feitos, total=max(1, enviados))
            print(f"Inpainting {seg['index']}/{len(segmentos)}: {len(seg['frames'])} frames "
                  f"{seg['box'][2]}x{seg['box'][3]} resize {resize} · {segundos}s", flush=True)
        with open(os.path.join(trabalho, "inpaint_report.json"), "w", encoding="utf-8") as fh:
            json.dump(relatorio_inpaint, fh, ensure_ascii=False, indent=1)
        progress.stage(STEPS[3], model=f"{dispositivo} FP16 · {enviados}/{len(frames)} frames",
                       total=max(1, enviados))

        progress.stage(STEPS[4], model="ffmpeg/libx264", total=len(blocos))
        # Legenda PT-BR colada na janela mascarada (nunca sobre frame sem máscara)
        cues = sync_cues(blocos, segmentos, info["fps"])
        with open(relatorio, "w", encoding="utf-8") as fh:
            json.dump({"video": video, "fps": info["fps"], "width": info["width"],
                       "height": info["height"], "duration": info["duration"],
                       "roiBottomRatio": roi_ratio, "blocks": blocos, "cues": cues,
                       "segmentPad": SEGMENT_PAD, "ocrMinConf": OCR_MIN_CONF,
                       "detections": len(deteccoes)}, fh, ensure_ascii=False, indent=1)
        ass_path = os.path.join(trabalho, "legenda_ptbr.ass")
        if reuse_ass:
            shutil.copy2(reuse_ass, ass_path)
        else:
            with open(ass_path, "w", encoding="utf-8") as fh:
                fh.write(build_ass(cues, info["width"], info["height"], font_size))
        saida_dir = os.path.join(base, "04_textures", "videos")
        os.makedirs(saida_dir, exist_ok=True)
        destino = os.path.join(saida_dir,
                               f"{stem}_PTBR{'.mp4' if extensao in SAIDA_MP4 else extensao}")
        render(ffmpeg, final_dir if os.path.isdir(final_dir) else frames_dir,
               audio, ass_path, destino, info["fps"])
        if extensao == ".bik":
            bik = os.path.join(saida_dir, f"{stem}_PTBR.bik")
            feito = to_bik(find_radvideo(), destino, bik)
            if feito:
                destino = feito
        progress.complete("Vídeo traduzido", preview_image_path=relatorio)
        return {"ok": True, "output": destino, "report": relatorio,
                "blocks": len(blocos), "cues": len(cues), "frames": len(frames),
                "framesInpaint": enviados, "segmentPad": SEGMENT_PAD,
                "fps": info["fps"], "resolution": f'{info["width"]}x{info["height"]}'}
    except Exception as exc:  # noqa: BLE001
        progress.fail(str(exc))
        raise


def self_test():
    """Teste offline: agrupamento temporal, `.ass` com acentos e quebra de linha."""
    dets = [
        {"frame": 0, "text": "小心", "bbox": [10, 10, 90, 40]},
        {"frame": 1, "text": "小心", "bbox": [11, 11, 92, 41]},
        {"frame": 2, "text": "小心！", "bbox": [10, 10, 95, 42]},
        {"frame": 8, "text": "不要过去", "bbox": [30, 12, 200, 44]},
        {"frame": 9, "text": "不要过去", "bbox": [31, 12, 201, 44]},
    ]
    blocos = group_detections(dets, similarity=0.85, max_gap=2)
    assert len(blocos) == 2, blocos
    assert blocos[0]["start_frame"] == 0 and blocos[0]["end_frame"] == 2, blocos[0]
    assert blocos[1]["start_frame"] == 8 and blocos[1]["end_frame"] == 9, blocos[1]

    ass = build_ass([{"start": 0.5, "end": 2.0,
                      "text": "Ação à noite: coração não é ilusão — você já viu? "
                              "A seção de execução continua além da porta, e o "
                              "irmão mais velho não vai esperar por você."}],
                    width=1280, height=720)
    for valor in ("[Script Info]", "[V4+ Styles]", "Dialogue: 0,0:00:00.50",
                  "á", "ç", "ã", "é", "\\N"):
        assert valor in ass, valor
    assert "LegendaPT" in ass
    # quebra de linha só em espaço (nunca no meio da palavra)
    eventos = [l for l in ass.splitlines() if l.startswith("Dialogue:")][0]
    corpo = eventos.split(",,", 1)[1]
    for linha in corpo.split("\\N"):
        assert "  " not in linha.strip(), linha

    # legenda de duas linhas: as duas detecções do mesmo frame viram uma fala só
    dets2 = [
        {"frame": 0, "text": "linha um", "bbox": [100, 900, 500, 940]},
        {"frame": 0, "text": "linha dois", "bbox": [150, 950, 520, 990]},
        {"frame": 1, "text": "linha um linha dois", "bbox": [100, 900, 520, 990]},
    ]
    juntas = group_detections(merge_frame_detections(dets2))
    assert len(juntas) == 1 and juntas[0]["text"] == "linha um linha dois", juntas
    assert juntas[0]["frames"] == 2, juntas[0]

    # mesmo texto separado por pausa curta de OCR vira uma fala só (sem pisca)
    repetidas = [
        {"start_frame": 10, "end_frame": 20, "text": "Igual.", "bbox": [1, 2, 3, 4], "frames": 6},
        {"start_frame": 28, "end_frame": 30, "text": "igual", "bbox": [1, 2, 3, 4], "frames": 2},
        {"start_frame": 40, "end_frame": 44, "text": "Outra.", "bbox": [1, 2, 3, 4], "frames": 3},
    ]
    fundidas = merge_split_blocks(repetidas)
    assert len(fundidas) == 2 and fundidas[0]["end_frame"] == 30, fundidas

    # só os segmentos com legenda (+pad) vão à rede neural; os que se tocam unem.
    # pad padrão = SEGMENT_PAD (9): 10-20 → 1-29, 22-30 → 13-39 (une), 100-110
    assert SEGMENT_PAD == 9
    segs = expand_segments([{"start_frame": 10, "end_frame": 20},
                            {"start_frame": 22, "end_frame": 30},
                            {"start_frame": 100, "end_frame": 110}], 200)
    assert segs == [(1, 39), (91, 119)], segs
    assert expand_segments([], 100) == []
    # ROI: múltipla de 8, cobre a bbox com margem e altura mínima de contexto
    caixa = roi_box([{"bbox": [800, 900, 1200, 950]}], 1920, 1080)
    assert all(v % 8 == 0 for v in caixa), caixa
    assert caixa[3] >= 220 and caixa[0] <= 800 and caixa[0] + caixa[2] >= 1200, caixa

    # máscara do segmento = união dilatada, repetida em TODOS os frames da
    # janela: sem isso o fade-in/fade-out (OCR não dispara) vaza a legenda
    import tempfile
    from PIL import Image as _Image
    temporario = tempfile.mkdtemp(prefix="vpipe_selftest_")
    origem = os.path.join(temporario, "frames")
    os.makedirs(origem)
    nomes_fake = [f"{i:04d}.png" for i in range(12)]
    for nome in nomes_fake:
        _Image.new("RGB", (320, 240), (10, 10, 10)).save(os.path.join(origem, nome))
    fakes = [{"start_frame": 4, "end_frame": 6, "text": "Fala", "bbox": [80, 180, 200, 210]}]
    segs2 = prepare_segments(temporario, origem, nomes_fake, fakes, pad=2, min_height=8)
    assert len(segs2) == 1 and (segs2[0]["start"], segs2[0]["end"]) == (2, 8), segs2[0]
    assert segs2[0]["mask_propagated"] is True, segs2[0]
    mascaras = [_Image.open(os.path.join(segs2[0]["masks_dir"], f"{i:04d}.png")).convert("L")
                for i in range(len(segs2[0]["frames"]))]
    areas = [m.getbbox() for m in mascaras]
    assert areas[0] and len(set(areas)) == 1, areas
    shutil.rmtree(temporario, ignore_errors=True)

    # .ass colado na janela mascarada, sem dois eventos ao mesmo tempo
    cues = sync_cues([{"start_frame": 10, "end_frame": 20, "text": "A"},
                      {"start_frame": 22, "end_frame": 30, "text": "B"}],
                     [{"index": 1, "start": 1, "end": 39}], 24)
    assert cues[0]["start"] == 1 / 24, cues
    assert cues[0]["end"] <= cues[1]["start"], cues
    assert cues[1]["end"] == 40 / 24, cues
    assert len(sync_cues([], [], 24)) == 0

    # tarja opaca (band): motor padrão, sem CUDA; texto higienizado, geometria que
    # cobre a bbox original sem virar faixa gigante e cues sem sobreposição.
    assert DEFAULT_INPAINT_ENGINE == "band" and INPAINT_ENGINES[0] == "band"
    assert needs_cuda("band") is False and needs_cuda("lama") is True and needs_cuda("propainter") is True
    assert steps_for("band")[3] != STEPS[3] and steps_for("lama")[3] == STEPS[3]
    assert band_clean_text("Olá \u2500 mundo \uff5e fim\\Nfim\nok") == "Olá - mundo ~ fim fim ok", \
        band_clean_text("Olá \u2500 mundo \uff5e fim\\Nfim\nok")
    geo = band_layout("Uma fala qualquer de teste", [400, 900, 1000, 950], 1920, 1080)
    assert geo["x"] <= 400 and geo["x"] + geo["w"] >= 1000 and geo["y"] <= 900 \
        and geo["y"] + geo["h"] >= 950, geo
    assert geo["x"] >= 0 and geo["y"] >= 0 and geo["x"] + geo["w"] <= 1920 \
        and geo["y"] + geo["h"] <= 1080, geo
    assert geo["w"] <= round(1920 * 0.94) and geo["h"] <= round(1080 * 0.34) and geo["radius"] >= 6, geo
    # regra fundamental: a tarja cobre a bbox original inteira; se não cobrir,
    # validate_band_coverage aborta antes do render (zero resquício do original).
    geo_larga = band_layout("Teste", [60, 900, 1860, 980], 1920, 1080)
    assert geo_larga["x"] <= 60 and geo_larga["x"] + geo_larga["w"] >= 1860, geo_larga
    assert validate_band_coverage([{"start_frame": 0, "end_frame": 1,
                                    "source_bbox": [60, 900, 1860, 980],
                                    "band": geo_larga}]) is True
    try:
        validate_band_coverage([{"start_frame": 0, "end_frame": 1,
                                 "source_bbox": [0, 900, 1900, 980],
                                 "band": geo_larga}])
        raise AssertionError("validate_band_coverage aceitou tarja com texto original fora")
    except RuntimeError:
        pass
    geol = band_layout("Ação à noite: coração não é ilusão — você já viu? A seção de execução "
                       "continua além da porta, e o irmão mais velho não vai esperar por você.",
                       [300, 900, 1600, 960], 1280, 720)
    assert len(geol["lines"]) >= 2 and geol["x"] >= 0 and geol["x"] + geol["w"] <= 1280, geol
    bc = band_cues([{"start_frame": 10, "end_frame": 20, "text": "A", "bbox": [800, 900, 1100, 950]},
                    {"start_frame": 22, "end_frame": 30, "text": "B", "bbox": [800, 900, 1100, 950]}],
                   100, 24, 1920, 1080)
    assert len(bc) == 2 and bc[0]["end_frame"] < bc[1]["start_frame"], bc
    # tempos vêm do run real: sem BAND_PAD nas pontas e vão entre falas fica vazio
    assert bc[0]["start_frame"] == 10 and bc[0]["end_frame"] == 20, bc
    assert bc[1]["start_frame"] == 22 and bc[1]["end_frame"] == 30, bc
    assert bc[0]["start"] == 10 / 24 and bc[0]["end"] <= bc[1]["start"], bc
    bcg = band_cues([{"start_frame": 10, "end_frame": 20, "text": "A", "bbox": None},
                     {"start_frame": 25, "end_frame": 30, "text": "B", "bbox": None}],
                    100, 24, 1920, 1080)
    assert bcg[0]["end_frame"] == 20 and bcg[1]["start_frame"] == 25, bcg
    # falas coladas: a tarja anterior fica até o fim do bloco dela e a próxima só
    # entra no começo do bloco seguinte (sem sobreposição)
    bcj = band_cues([{"start_frame": 10, "end_frame": 20, "text": "A", "bbox": None},
                     {"start_frame": 21, "end_frame": 30, "text": "B", "bbox": None}],
                    100, 24, 1920, 1080)
    assert bcj[0]["end_frame"] == 20 and bcj[1]["start_frame"] == 21, bcj
    bcp = band_cues([{"start_frame": 10, "end_frame": 20, "text": "A", "bbox": None}],
                    100, 24, 1920, 1080, pad=BAND_PAD)
    assert bcp[0]["start_frame"] == 4 and bcp[0]["end_frame"] == 26, bcp  # fallback opcional
    assert len(band_cues([{"start_frame": 500, "end_frame": 520, "text": "Fora", "bbox": None}],
                         840, 24, 1920, 1080)) == 1  # clampado para o último frame
    assert len(band_cues([{"start_frame": 900, "end_frame": 920, "text": "Depois", "bbox": None}],
                         840, 24, 1920, 1080)) == 0
    temp_band = tempfile.mkdtemp(prefix="vpipe_band_")
    try:
        origem_b = os.path.join(temp_band, "frames")
        saida_b = os.path.join(temp_band, "out")
        os.makedirs(origem_b)
        nomes_b = [f"{i:04d}.png" for i in range(12)]
        for nome in nomes_b:
            _Image.new("RGB", (320, 240), (200, 200, 200)).save(os.path.join(origem_b, nome))
        cues_b = band_cues([{"start_frame": 4, "end_frame": 6, "text": "Fala de teste", "bbox": None}],
                           12, 24, 320, 240)
        assert len(cues_b) == 1 and cues_b[0]["start_frame"] == 4 and cues_b[0]["end_frame"] == 6, cues_b
        n_b = render_band_frames(origem_b, nomes_b, cues_b, saida_b)
        assert n_b == 3, n_b  # só os frames reais do run, sem tarja em frame vazio
        b_b = cues_b[0]["band"]
        px = _Image.open(os.path.join(saida_b, "0006.png")).convert("RGB").getpixel(
            (b_b["x"] + b_b["w"] // 2, b_b["y"] + 2))
        assert px == BAND_FILL, px
        px3 = _Image.open(os.path.join(saida_b, "0003.png")).convert("RGB").getpixel(
            (b_b["x"] + b_b["w"] // 2, b_b["y"] + 2))
        assert px3 == (200, 200, 200), px3
    finally:
        shutil.rmtree(temp_band, ignore_errors=True)
    # idioma do tradutor: OCR `ch` vira `zh`; sem isso o tradutor falhava e a
    # legenda automática ficava no idioma original.
    assert source_lang_of("ch") == "zh" and source_lang_of("zh") == "zh", source_lang_of("ch")
    assert source_lang_of("en") == "en" and source_lang_of("ja") == "ja" and source_lang_of("") == "en"
    # filtro de caixa do OCR: rejeita fora do frame e caixa alta demais (forma do cenário)
    assert _ocr_bbox_ok([100, 900, 800, 960], 1920, 1080)
    assert not _ocr_bbox_ok([-40, 900, 400, 960], 1920, 1080)
    assert not _ocr_bbox_ok([100, 700, 200, 900], 1920, 1080)
    assert not _ocr_bbox_ok([100, 900, 100, 960], 1920, 1080)
    assert not _ocr_bbox_ok([0, 900, 1910, 960], 1920, 1080)
    return {"ok": True, "checks": 17, "blocks": len(blocos), "engine": DEFAULT_INPAINT_ENGINE}


def main(argv=None):
    ap = argparse.ArgumentParser(description="remove legenda queimada e queima PT-BR")
    ap.add_argument("--video")
    ap.add_argument("--slug", default="")
    ap.add_argument("--roi-ratio", type=float, default=0.35,
                    help="faixa inferior do OCR (0.30–0.35 cobre a legenda)")
    ap.add_argument("--subvideo-length", type=int, default=48)
    ap.add_argument("--neighbor-length", type=int, default=10)
    ap.add_argument("--ref-stride", type=int, default=10)
    ap.add_argument("--mask-dilate", type=int, default=5)
    ap.add_argument("--resize-ratio", type=float, default=1.0)
    ap.add_argument("--reuse-ass", default="", help="reaproveita um .ass PT-BR validado")
    ap.add_argument("--font-size", type=int, default=0)
    ap.add_argument("--ocr-step", type=int, default=1)
    ap.add_argument("--lang", default="ch")
    ap.add_argument("--inpaint-engine", "--video-mode", dest="inpaint_engine",
                    choices=INPAINT_ENGINES, default=DEFAULT_INPAINT_ENGINE,
                    help="band (tarja opaca, padrão) | lama | propainter")
    ap.add_argument("--lama-model", default="")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        print(json.dumps(self_test(), ensure_ascii=False))
        return 0
    if not a.video:
        ap.error("--video é obrigatório (ou use --self-test)")
    if not (0 < a.roi_ratio <= 1.0):
        ap.error("--roi-ratio deve ficar entre 0 (exclusivo) e 1.0")
    r = pipeline(a.video, a.slug, roi_ratio=a.roi_ratio, subvideo=a.subvideo_length,
                 font_size=a.font_size or None, dry_run=a.dry_run, ocr_step=a.ocr_step,
                 lang=a.lang, inpaint_engine=a.inpaint_engine,
                 lama_model=a.lama_model or None, neighbor=a.neighbor_length,
                 ref_stride=a.ref_stride, mask_dilate=a.mask_dilate,
                 reuse_ass=a.reuse_ass or None, resize=a.resize_ratio)
    print(json.dumps(r, ensure_ascii=False, indent=1))
    return 0 if r.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
