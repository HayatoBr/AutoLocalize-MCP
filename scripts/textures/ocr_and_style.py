#!/usr/bin/env python3
"""OCR de alta precisao + amostragem de estilo + fallback visao + gate de limpeza.

Sem dependencias obrigatorias: funciona com stdlib+PIL; se PaddleOCR/OpenCV
estiverem instalados usa eles, senao cai para deteccao heuristica documentada.
Ollama (modelo unico qwen3-vl-30b-cpu / qwen3-vl-30b-hibrido, ver
scripts/translation_prompt.py) e usado SOMENTE como fallback de leitura
(regiao recortada), nunca para traduzir.

Funcoes:
  ocr_image(path) -> [{polygon:[[x,y]x4], text, conf}]
  sample_style(image, polygon) -> {color_hex, has_outline, has_shadow}
  build_mask_refined(rgb, polys, dilate=9) -> mascara L (tracos AND poligono OCR)
  select_blocks(recs, source="") -> (blocos da manchete, modo de selecao)
  background_metrics(rgb, polys) / classify(image, rgb, polys, style) -> perfil
  sample_art_style(image, mask) -> {fill_light, fill_dark, outline, shadow, grain}
  render_styled_text(base, alpha, text, box, style, out) -> tipografia rica
  validate_clean(clean_path, polygons, threshold=...) -> {clean: bool, residual: [...]}
      Gate anti-sobreposicao: retorna clean=False se qualquer OCR (ou diferenca
      de bordas) ainda detectar texto dentro da mascara dilatada.
      NUNCA retorne clean=True sem ter rodado a verificacao.
"""
import base64
import difflib
import json
import os
import sys

try:
    from PIL import Image, ImageDraw, ImageFilter, ImageFont
except ImportError:
    Image = None
    ImageDraw = None
    ImageFilter = None
    ImageFont = None

OLLAMA_HOST = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
# Modelo unico texto+visao: LLM_MODE=cpu|hibrido ou config/llm.json (fallback).
try:
    _SCRIPTS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if _SCRIPTS_DIR not in sys.path:
        sys.path.insert(0, _SCRIPTS_DIR)
    from translation_prompt import resolve_llm_model as _resolve_llm_model
except Exception:  # noqa: BLE001
    _resolve_llm_model = lambda env=None: "qwen3-vl-30b-cpu"  # noqa: E731
VISION_MODEL = os.environ.get("OLLAMA_VISION_MODEL") or _resolve_llm_model()
# Foco em GPU: PaddleOCR em CUDA quando disponivel (COMFYUI_GPU=0 desliga).
USE_GPU = os.environ.get("COMFYUI_GPU", "1") != "0"
# Visao libera VRAM logo apos a leitura (nao disputa com o LaMa).
VISION_KEEP_ALIVE = os.environ.get("OLLAMA_VISION_KEEP_ALIVE", "15s")


def gpu_available():
    try:
        import torch  # type: ignore
        return bool(torch.cuda.is_available())
    except Exception:
        return False


def _paddle():
    """Cria PaddleOCR priorizando GPU, com fallback progressivo de assinatura.

    paddleocr 2.x: use_gpu=True | paddleocr 3.x: device="gpu".
    """
    from paddleocr import PaddleOCR  # type: ignore
    want_gpu = USE_GPU and gpu_available()
    attempts = []
    if want_gpu:
        attempts += [{"lang": "en", "show_log": False, "use_gpu": True},
                     {"lang": "en", "device": "gpu"}]
    # enable_mkldnn=False: paddlepaddle 3.x no Windows/CPU quebra no oneDNN
    # ("ConvertPirAttribute2RuntimeAttribute not support"); PaddleOCR 2.x nao
    # aceita o kwarg e cai no proximo formato.
    attempts += [{"lang": "en", "show_log": False}, {"lang": "en", "enable_mkldnn": False},
                 {"lang": "en"}]
    last = None
    for kw in attempts:
        try:
            return PaddleOCR(**kw)
        except Exception as e:  # assinatura/versao diferente
            last = e
            continue
    raise RuntimeError(f"PaddleOCR indisponivel: {last}")


def _load_rgb(path):
    if Image is None:
        raise RuntimeError("PIL (pillow) nao instalado: pip install pillow")
    return Image.open(path).convert("RGB")


def _recs_from_result(out):
    """Normaliza a saida do PaddleOCR: 2.x = listas [poly, (text, conf)] por pagina;
    3.x = OCRResult/dict com rec_texts/rec_polys/rec_scores (paddlex)."""
    recs = []
    for page in (out or []):
        if hasattr(page, "get"):
            texts = page.get("rec_texts") or []
            polys = page.get("rec_polys")
            if polys is None:
                polys = page.get("dt_polys") or []
            scores = page.get("rec_scores") or []
            for i, text in enumerate(texts):
                text = str(text or "").strip()
                if not text or i >= len(polys):
                    continue
                recs.append({"polygon": [[float(x), float(y)] for x, y in polys[i]],
                             "text": text,
                             "conf": float(scores[i]) if i < len(scores) else 0.0})
            continue
        for row in (page or []):
            if not row or len(row) < 2:
                continue
            poly, (text, conf) = row[0], row[1]
            if text and str(text).strip():
                recs.append({"polygon": [[float(x), float(y)] for x, y in poly],
                             "text": str(text).strip(), "conf": float(conf)})
    return recs


def _run_ocr(ocr, path):
    """predict() (3.x) com fallback para ocr() (2.x, deprecado no 3.x)."""
    if hasattr(ocr, "predict"):
        return ocr.predict(path)
    return ocr.ocr(path)


def ocr_image(path):
    """Tenta PaddleOCR com poligonos; fallback: bloco unico cobrindo o centro."""
    try:
        ocr = _paddle()
        recs = _recs_from_result(_run_ocr(ocr, path))
        if recs:
            return recs
    except ImportError:
        pass
    except Exception as e:
        print(f"AVISO PaddleOCR falhou ({str(e)[:120]}), usando fallback.", file=sys.stderr)
    # Fallback documentado: sem PaddleOCR nao ha coordenadas confiaveis —
    # retorna lista vazia e o pipeline marca para revisao em vez de inventar box.
    return []


def ollama_read_region(image_path, bbox=None):
    """Fallback de LEITURA via VISION_MODEL (regiao recortada). Retorna texto ou ''."""
    try:
        import urllib.request
        if Image is None:
            return ""
        img = _load_rgb(image_path)
        if bbox:
            x0, y0, x1, y1 = [int(v) for v in bbox]
            img = img.crop((max(0, x0), max(0, y0), x1, y1))
        img.thumbnail((768, 768))
        import io
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode()
        payload = json.dumps({"model": VISION_MODEL, "stream": False,
                              "keep_alive": VISION_KEEP_ALIVE,
                              "messages": [{"role": "user", "content": "Read ALL visible text in this game texture crop. Reply with the text only, one line per block.",
                                             "images": [b64]}]}).encode()
        req = urllib.request.Request(OLLAMA_HOST + "/api/chat", data=payload,
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=120) as r:
            body = json.loads(r.read().decode())
        return (body.get("message", {}).get("content", "") or "").strip()
    except Exception as e:
        print(f"AVISO fallback visao indisponivel: {str(e)[:120]}", file=sys.stderr)
        return ""


def sample_style(image_path, polygon):
    """Amostra cor dominante da fonte + contorno/sombra dentro da bbox (PIL puro)."""
    try:
        img = _load_rgb(image_path)
        xs = [p[0] for p in polygon]; ys = [p[1] for p in polygon]
        box = (max(0, int(min(xs))), max(0, int(min(ys))), int(max(xs)), int(max(ys)))
        crop = img.crop(box)
        small = crop.resize((32, 32)).convert("RGB")
        px = list(small.getdata())
        # Cor da fonte ~= pixel mais distante do canto (fundo); heuristica simples e documentada.
        bg = px[0]
        def dist(a, b):
            return sum((x - y) ** 2 for x, y in zip(a, b))
        font = max(px, key=lambda c: dist(c, bg))
        # Contorno/sombra: variancia alta nas bordas do crop indica outline.
        edge = px[:32] + px[-32:]
        var = sum(dist(c, bg) for c in edge) / max(1, len(edge))
        return {"color_hex": "#%02x%02x%02x" % font, "has_outline": var > 8000,
                "has_shadow": var > 20000, "bg_hex": "#%02x%02x%02x" % bg}
    except Exception as e:
        return {"color_hex": "#FFFFFF", "has_outline": False, "has_shadow": False,
                "bg_hex": "#000000", "warning": str(e)[:120]}


# ---------- nucleo visual: mascara poligonal, manchete, perfil e render rico ----------
FONT_CANDIDATES = (
    "C:/Windows/Fonts/arialbd.ttf",
    "C:/Windows/Fonts/segoeuib.ttf",
    "C:/Windows/Fonts/arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
)


def hexc(rgb):
    return "#%02x%02x%02x" % tuple(int(max(0, min(255, c))) for c in rgb[:3])


def _rgb(h):
    h = (h or "#ffffff").lstrip("#")
    if len(h) == 8:
        h = h[:6]
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def load_font(size):
    for cand in FONT_CANDIDATES:
        try:
            return ImageFont.truetype(cand, size)
        except Exception:
            continue
    return ImageFont.load_default()


def norm_text(s):
    return " ".join("".join(ch.lower() if ch.isalnum() else " " for ch in str(s)).split())


def union_box(polys, w, h, pad=0):
    xs = [p[0] for poly in polys for p in poly]
    ys = [p[1] for poly in polys for p in poly]
    return [max(0, int(min(xs)) - pad), max(0, int(min(ys)) - pad),
            min(w, int(max(xs)) + pad), min(h, int(max(ys)) + pad)]


def polygon_mask(size, polys, dilate=6):
    """Fallback sem numpy: poligonos dilatados (comportamento antigo)."""
    if Image is None:
        raise RuntimeError("PIL (pillow) nao instalado: pip install pillow")
    mask = Image.new("L", size, 0)
    d = ImageDraw.Draw(mask)
    for poly in polys:
        d.polygon([tuple(p) for p in poly], fill=255)
    k = max(5, min(13, int(dilate)))
    k = k if k % 2 else k + 1
    return mask.filter(ImageFilter.MaxFilter(k))


def build_mask_refined(rgb, polys, dilate=9, min_dist=70):
    """Mascara dos glifos restrita aos poligonos do OCR (nao inunda a bbox).

    Para cada poligono: recorte com margem pequena (~5% nas laterais e no topo,
    ~20% na base p/ sombra/extrusao 3D), tracos por limiar adaptativo e AND
    logico com a mascara poligonal exata ANTES de dilatar. Assim elementos
    claros da arte fora do texto (pena, pergaminho, louros) nunca entram na
    mascara e o LaMa nao os apaga.
    """
    try:
        import numpy as np
    except ImportError:
        return polygon_mask(rgb.size, polys, dilate)
    arr = np.asarray(rgb.convert("RGB")).astype(np.int16)
    h, w = arr.shape[:2]
    mask = np.zeros((h, w), np.uint8)
    for poly in polys:
        xs = [p[0] for p in poly]
        ys = [p[1] for p in poly]
        bw, bh = int(max(xs)) - int(min(xs)), int(max(ys)) - int(min(ys))
        pad_x = max(2, int(bw * 0.05))
        pad_top = max(2, int(bh * 0.05))
        pad_bottom = max(3, int(bh * 0.20))
        x0, y0 = max(0, int(min(xs)) - pad_x), max(0, int(min(ys)) - pad_top)
        x1, y1 = min(w, int(max(xs)) + pad_x), min(h, int(max(ys)) + pad_bottom)
        crop = arr[y0:y1, x0:x1]
        if crop.size == 0:
            continue
        ch, cw = crop.shape[:2]
        # Poligono exato do OCR (coordenadas locais ao recorte).
        poly_img = Image.new("L", (cw, ch), 0)
        ImageDraw.Draw(poly_img).polygon(
            [(float(px) - x0, float(py) - y0) for px, py in poly], fill=255)
        poly_mask = np.asarray(poly_img).astype(np.uint8) > 10
        frame = np.concatenate([crop[0], crop[-1], crop[:, 0], crop[:, -1]])
        bg = np.median(frame, axis=0)
        dist = np.abs(crop - bg).sum(axis=2)
        # Limiar adaptativo. Se os glifos ocupam a maior parte do recorte o
        # percentil 72 EMPATA com o pico e nada passaria (mascara vazia): nesse
        # caso desce para metade do pico, que ainda separa traco de fundo.
        peak = float(dist.max())
        p72 = float(np.percentile(dist, 72))
        thr = max(min_dist, p72 if p72 < peak else peak * 0.5)
        strokes = (dist > thr).astype(np.uint8) * 255
        # Remove poeira isolada antes de dilatar (grao de glow vira ruido).
        if ch >= 3 and cw >= 3:
            strokes = np.asarray(Image.fromarray(strokes).filter(ImageFilter.MinFilter(3)))
        # AND com o poligono: arte clara vizinha nao vira buraco no inpaint.
        strokes = np.where(poly_mask, strokes, 0).astype(np.uint8)
        mask[y0:y1, x0:x1] = np.maximum(mask[y0:y1, x0:x1], strokes)
    k = max(5, min(13, int(dilate)))
    k = k if k % 2 else k + 1
    return Image.fromarray(mask).filter(ImageFilter.MaxFilter(k))


def select_blocks(recs, source=""):
    """Escolhe so os blocos OCR que formam o texto a substituir.

    Com `source`: blocos que casam com esse texto (limiar 0,6).
    Sem `source`: o grupo de MAIOR altura de glifo (a manchete, >= 75% do mais
    alto). Rotulos menores (selo/emblema, ex.: 'Bellatia') continuam sendo arte
    intocada em vez de serem mascarados e apagados pelo inpaint.
    """
    if not source:
        if len(recs) <= 1:
            return recs, "all"
        heights = [max(p[1] for p in r["polygon"]) - min(p[1] for p in r["polygon"])
                   for r in recs]
        tallest = max(heights)
        picked = [r for r, hh in zip(recs, heights) if hh >= tallest * 0.75]
        if len(picked) == len(recs):
            return recs, "all"
        return picked, "dominant-height"
    src = norm_text(source)
    picked = []
    for r in recs:
        t = norm_text(r["text"])
        if not t:
            continue
        if t in src or difflib.SequenceMatcher(None, t, src).ratio() >= 0.6 or t in src.replace(" ", ""):
            picked.append(r)
    return (picked or recs), ("source-match" if picked else "source-fallback-all")


def background_metrics(rgb, polys, style=None):
    """Luminancia/desvio/contraste do fundo ao redor dos glifos.

    Mede so o que NAO e glifo (mascara refinada); um fundo plano e claro indica
    UI limpa, um fundo escuro e plano com letras claras indica texto luminoso.
    """
    try:
        import numpy as np
    except ImportError:
        return {"bg_lum": 0.0, "bg_std": 0.0, "contrast": 0.0}
    w, h = rgb.size
    box = union_box(polys, w, h)
    mask = build_mask_refined(rgb, polys, 6)
    arr = np.asarray(rgb.convert("RGB")).astype(np.int16)
    m = np.asarray(mask).astype(np.uint8) > 10
    x0, y0, x1, y1 = box
    crop = arr[y0:y1, x0:x1]
    mc = m[y0:y1, x0:x1]
    bg = crop[~mc] if (~mc).any() else crop.reshape(-1, 3)
    bg_lum = float(bg.mean()) if len(bg) else 0.0
    bg_std = float(bg.std()) if len(bg) else 0.0
    font_lum = (style or {}).get("font_lum", 255)
    return {"bg_lum": round(bg_lum, 1), "bg_std": round(bg_std, 1),
            "contrast": round(abs(font_lum - bg_lum), 1)}


def classify(image_path, rgb, polys, style):
    """ui_clean x art_phrase x art_title a partir do fundo atras dos glifos."""
    metrics = background_metrics(rgb, polys, style)
    words = len(str((style or {}).get("_text", "")).split())
    # Glow/texto-arte: fundo quase preto plano + letras muito mais claras.
    glow = metrics["bg_lum"] < 45 and metrics["contrast"] > 90 and metrics["bg_std"] < 40
    metrics.update({"words": words, "glow": glow})
    if glow and words <= 4:
        return "art_title", metrics
    if metrics["bg_std"] < 14:
        return "ui_clean", metrics
    return "art_phrase", metrics


def sample_art_style(image_path, mask_img):
    """Cor de preenchimento, gradiente, contorno e sombra medidos nos glifos."""
    import numpy as np
    img = Image.open(image_path).convert("RGB")
    arr = np.asarray(img).astype(np.int16)
    m = np.asarray(mask_img.resize(img.size)).astype(np.uint8) > 10
    if not m.any():
        return {"fill": "#ffffff", "fill_light": "#ffffff", "fill_dark": "#cccccc",
                "outline": "#000000", "shadow": "#000000", "has_outline": False,
                "has_shadow": False, "grain": 0.0}
    ys, xs = np.where(m)
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    # So a parte INTERNA do glifo (erodida ~2-3 px) mede o preenchimento puro,
    # sem contaminacao do contorno/glow da borda.
    inner = np.asarray(Image.fromarray((m * 255).astype(np.uint8))
                       .filter(ImageFilter.MinFilter(3))).astype(np.uint8) > 10
    if inner.sum() < 40:
        inner = m
    px = arr[inner]
    lum = px.mean(axis=1)
    sat = px.max(axis=1) - px.min(axis=1)
    rows = np.indices(inner.shape)[0]
    y_mid = (y0 + y1) // 2

    def _fill_of(sel):
        vals = arr[sel & inner]
        if len(vals) < 10:
            return None
        lv = vals.mean(axis=1)
        hi = vals[lv >= np.percentile(lv, 70)]
        return np.median(hi if len(hi) >= 5 else vals, axis=0)

    fill_light = _fill_of(rows < y_mid)
    fill_dark = _fill_of(rows >= y_mid)
    if fill_light is None and fill_dark is None:
        fill = np.median(px, axis=0)
        fill_light = fill_dark = fill
    elif fill_light is None:
        fill_light = fill_dark
    elif fill_dark is None:
        fill_dark = fill_light
    fill = (np.asarray(fill_light) + np.asarray(fill_dark)) / 2.0
    # Mantem o degrade sempre que a diferenca real for perceptivel (>=10).
    if np.abs(np.asarray(fill_light) - np.asarray(fill_dark)).sum() < 10:
        fill_light = fill_dark = fill
    # Contorno: cor QUANTIZADA mais frequente no anel saturado (laranja do original,
    # nao o amarelo do glow).
    ring = np.asarray(Image.fromarray((m * 255).astype(np.uint8))
                      .filter(ImageFilter.MaxFilter(9))).astype(np.uint8) > 10
    ring &= ~m
    ring_px = arr[ring]
    outline = fill
    has_outline = False
    if len(ring_px):
        ring_sat = ring_px.max(axis=1) - ring_px.min(axis=1)
        cand = ring_px[(ring_sat >= 50) & (ring_px.mean(axis=1) > 50)]
        if len(cand) >= 10:
            q = (cand // 24) * 24
            keys, counts = np.unique(q, axis=0, return_counts=True)
            outline = keys[int(np.argmax(counts))] + 12
            has_outline = True
    # Sombra: pixels escuros logo abaixo/direita dos glifos.
    shift = np.zeros_like(m)
    dy, dx = max(2, (y1 - y0) // 40), max(2, (x1 - x0) // 60)
    shift[dy:, dx:] = m[:-dy, :-dx]
    shadow_zone = shift & ~m
    shadow = np.array([0, 0, 0])
    has_shadow = False
    sp = arr[shadow_zone]
    if len(sp):
        dark = sp[sp.mean(axis=1) < np.median(sp.mean(axis=1))]
        if len(dark):
            shadow = np.median(dark, axis=0)
            has_shadow = float(np.median(dark.mean(axis=1))) < 90
    # Grao: desvio local do fundo (fora dos glifos).
    bg_px = arr[~ring]
    grain = min(10.0, float(np.std(bg_px))) if len(bg_px) else 0.0
    return {"fill": hexc(fill), "fill_light": hexc(fill_light), "fill_dark": hexc(fill_dark),
            "outline": hexc(outline), "outline_rgb": [int(c) for c in outline],
            "shadow": hexc(shadow), "has_outline": has_outline, "has_shadow": has_shadow,
            "grain": round(min(18.0, grain), 2),
            "font_lum": round(float(np.median(lum)), 1),
            "font_sat": round(float(np.median(sat)), 1)}


def wrap_lines(draw, text, font, max_w):
    words, lines, cur = str(text).split(), [], ""
    for word in words:
        trial = (cur + " " + word).strip()
        try:
            w = draw.textlength(trial, font=font)
        except Exception:
            w = len(trial) * font.size * 0.6
        if w <= max_w or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines or [str(text)]


def line_px(font):
    try:
        asc, desc = font.getmetrics()
        return asc + desc
    except Exception:
        return font.size


def fit_text(draw, text, box_w, box_h, max_ratio=0.96, start=None):
    """Maior tamanho de fonte que cabe na caixa, com word-wrap."""
    size = int(start or max(10, box_h * 0.62))
    while size > 8:
        font = load_font(size)
        lines = wrap_lines(draw, text, font, box_w * max_ratio)
        lh = line_px(font)
        widest = max((draw.textlength(ln, font=font) for ln in lines), default=0)
        if (len(lines) * lh * 1.04 <= box_h and widest <= box_w * max_ratio) or size <= 9:
            return font, lines
        size -= 2
    font = load_font(size)
    return font, wrap_lines(draw, text, font, box_w * max_ratio)


def render_styled_text(base, alpha, text, box, style, out_path, ss=2, placement="center"):
    """Tipografia com gradiente + contorno + sombra + grao sobre o fundo limpo.

    Contorno calibrado por `stroke = max(2, int(font.size * 0.042))`, anel externo
    de `stroke * 2` e halo suave; supersampling 2x para bordas limpas.
    """
    img = base.convert("RGB")
    x0, y0, x1, y1 = box
    bw, bh = max(8, x1 - x0), max(8, y1 - y0)
    # Supersampling para bordas limpas.
    W, H = bw * ss, bh * ss
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    font, lines = fit_text(d, text, W, H)
    lh = line_px(font)
    total = len(lines) * lh * 1.04
    cy = (H - total) / 2
    stroke = max(2, int(font.size * 0.042))

    # Sombra projetada (deslocada e suavizada).
    if style.get("has_shadow", True):
        sh = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ds = ImageDraw.Draw(sh)
        yy = cy + max(2, font.size * 0.05)
        for ln in lines:
            lw = d.textlength(ln, font=font)
            sh_rgb = _rgb(style.get("shadow", "#000000"))
            ds.text(((W - lw) / 2, yy), ln, font=font, fill=sh_rgb + (200,),
                    anchor="lt", stroke_width=stroke, stroke_fill=sh_rgb + (200,))
            yy += lh * 1.04
        layer.alpha_composite(sh.filter(ImageFilter.GaussianBlur(max(1, font.size * 0.05))))

    # Glow suave (halo) atras do contorno, como no texto original.
    if style.get("has_outline", True):
        glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        yy = cy
        for ln in lines:
            lw = d.textlength(ln, font=font)
            gd.text(((W - lw) / 2, yy), ln, font=font, fill=_rgb(style.get("outline", "#000000")) + (85,),
                    anchor="lt", stroke_width=stroke * 2, stroke_fill=_rgb(style.get("outline", "#000000")) + (85,))
            yy += lh * 1.04
        layer.alpha_composite(glow.filter(ImageFilter.GaussianBlur(max(1, font.size * 0.035))))

    # Preenchimento em gradiente vertical (claro em cima, escuro embaixo).
    grad = Image.new("RGB", (W, H))
    gd = ImageDraw.Draw(grad)
    c1 = _rgb(style.get("fill_light", style.get("fill", "#ffffff")))
    c2 = _rgb(style.get("fill_dark", style.get("fill", "#ffffff")))
    for yy in range(H):
        t = yy / max(1, H - 1)
        gd.line([(0, yy), (W, yy)], fill=tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3)))
    # Contorno primeiro (anel largo por fora), preenchimento por cima SEM stroke
    # (antes o fill cobria o contorno inteiro e a letra saia chapada).
    if style.get("has_outline", True):
        outline = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        od = ImageDraw.Draw(outline)
        yy = cy
        for ln in lines:
            lw = d.textlength(ln, font=font)
            od.text(((W - lw) / 2, yy), ln, font=font, fill=_rgb(style.get("outline", "#000000")) + (255,),
                    anchor="lt", stroke_width=stroke * 2,
                    stroke_fill=_rgb(style.get("outline", "#000000")) + (255,))
            yy += lh * 1.04
        layer.alpha_composite(outline)

    text_mask = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(text_mask)
    yy = cy
    for ln in lines:
        lw = d.textlength(ln, font=font)
        md.text(((W - lw) / 2, yy), ln, font=font, fill=255, anchor="lt")
        yy += lh * 1.04
    fill_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    fill_layer.paste(grad, (0, 0), text_mask)
    layer.alpha_composite(fill_layer)

    # Grao amostrado do original, aplicado so nas letras.
    if style.get("grain", 0) > 2:
        try:
            import numpy as np
            noise = np.random.default_rng(7).normal(0, style["grain"] / 2, (H, W, 1)).repeat(3, axis=2)
            arr = np.asarray(layer.convert("RGB")).astype(np.float32) + noise
            arr = np.clip(arr, 0, 255).astype(np.uint8)
            alpha_arr = np.asarray(layer.getchannel("A"))
            layer = Image.fromarray(np.dstack([arr, alpha_arr]))
        except ImportError:
            pass

    layer = layer.resize((bw, bh), Image.LANCZOS)
    img.paste(layer, (x0, y0), layer)
    if alpha is not None:
        img.putalpha(alpha.resize(img.size))
    img.save(out_path)
    return {"font_px": font.size, "lines": lines, "stroke_px": stroke}


def _norm_text(s):
    return "".join(ch.lower() for ch in str(s) if ch.isalnum())


def _text_related(res_text, original_texts):
    """A deteccao da limpa parece o texto que existia ali? (substring ou >=0.7)"""
    r = _norm_text(res_text)
    if not r:
        return True
    for t in original_texts or []:
        n = _norm_text(t)
        if not n:
            continue
        if r in n or n in r:
            return True
        if difflib.SequenceMatcher(None, r, n).ratio() >= 0.7:
            return True
    return False


def _pixel_residue(clean_path, original_path, polygons, dilate_px=8, mask_path=None):
    """Detecta tracos do original que o inpaint NAO tocou (mesmo pixel).

    Pega texto de baixo contraste que o OCR nao le (ex.: letras douradas atras de
    ornamento). Marca pixels com detalhe local forte (texto) que ficaram a <12 de
    distancia do original — se a maioria sobreviveu, o miolo nao foi reconstruido.
    """
    try:
        import numpy as np
    except ImportError:
        return None
    try:
        c = np.asarray(_load_rgb(clean_path).convert("RGB"), np.int16)
        o = np.asarray(_load_rgb(original_path).convert("RGB"), np.int16)
    except Exception:
        return None
    if c.shape != o.shape:
        return None
    h, w = c.shape[:2]
    mask = np.zeros((h, w), bool)
    if mask_path:
        try:
            m = _load_rgb(mask_path).convert("L").resize((w, h))
            mask = np.asarray(m, np.uint8) > 10
        except Exception:
            mask = np.zeros((h, w), bool)
    if not mask.any():
        for poly in polygons:
            xs = [p[0] for p in poly]; ys = [p[1] for p in poly]
            x0 = max(0, int(min(xs)) - dilate_px); y0 = max(0, int(min(ys)) - dilate_px)
            x1 = min(w, int(max(xs)) + dilate_px); y1 = min(h, int(max(ys)) + dilate_px)
            mask[y0:y1, x0:x1] = True
    if not mask.any():
        return None
    lum = o.mean(axis=2)
    lum_c = c.mean(axis=2)
    blur = lambda a: np.asarray(Image.fromarray(np.asarray(a, np.uint8)).filter(ImageFilter.BoxBlur(2)), np.int16)
    strokes = mask & (np.abs(lum - blur(lum)) > 12)
    n = int(strokes.sum())
    if n < 40:
        return {"strokes": n, "still_sharp": 0, "ratio": 0.0, "checked": False}
    # Bordas nitidas que SOBREVIVERAM na imagem limpa: inpaint bom devolve area
    # lisa; texto que ficou continua com contorno definido (independe de cor).
    sharp = np.abs(lum_c - blur(lum_c))[strokes]
    still = int((sharp > 10).sum())
    ratio = still / max(1, n)
    return {"strokes": n, "still_sharp": still, "ratio": round(ratio, 3),
            "checked": ratio > 0.35 and n >= 40}


def validate_clean(clean_path, polygons, dilate_px=8, ocr_conf_threshold=0.3,
                   original_path=None, original_texts=None, mask_path=None):
    """Gate anti-sobreposicao: prova que a area mascarada esta sem o texto ORIGINAL.

    1) Re-roda OCR na imagem limpa dentro da area mascarada:
       - deteccao FORA dos poligonos originais = icone/emblema -> ignorada;
       - deteccao dentro mas sem relacao com o texto original e com conf < 0,85 =
         ruido de OCR em ornamento -> ignorada (registrada em `ignored`);
       - texto relacionado ao original (substring ou similaridade >= 0,7) ou com
         conf >= 0,85 = residual de verdade -> clean=False.
    2) Se `original_path` for dado: compara pixels dentro da mascara; tracos do
       original que sobreviveram (diff < 12 em >40% dos tracos) = residual que o
       OCR nao consegue ler (letras de baixo contraste) -> clean=False.
    3) Sem PaddleOCR: energia de bordas (fallback antigo).
    Retorna {clean, residual, ignored, method, pixel}.
    """
    if not polygons:
        return {"clean": True, "residual": [], "ignored": [], "method": "no-polygons"}
    # 0) Imagem degenerada (uniforme) nao prova nada: inpaint que devolve preto
    #    "some" com o texto mas destruiu a arte. Nunca aprovar nesse caso.
    try:
        gray = _load_rgb(clean_path).convert("L")
        px = list(gray.resize((128, 128)).getdata())
        mean = sum(px) / max(1, len(px))
        std = (sum((p - mean) ** 2 for p in px) / max(1, len(px))) ** 0.5
        if std < 1.0:
            return {"clean": False, "method": "degenerate-clean", "std": round(std, 2),
                    "residual": [{"reason": "blank-image", "std": round(std, 2)}]}
    except Exception:
        pass
    texts = list(original_texts or [])
    if original_path and not mask_path:
        guess = clean_path + ".mask.png"
        mask_path = guess if os.path.exists(guess) else None
    pixel = (_pixel_residue(clean_path, original_path, polygons, dilate_px, mask_path)
             if original_path else None)
    pixel_residual = bool(pixel and pixel.get("checked"))
    # 1) OCR de verificacao (mesmo motor da deteccao).
    try:
        ocr = _paddle()
        residual = []
        ignored = []
        for rec in _recs_from_result(_run_ocr(ocr, clean_path)):
            if rec["conf"] < ocr_conf_threshold:
                continue
            if not _intersects(rec["polygon"], polygons, dilate_px):
                ignored.append({**rec, "why": "fora-da-area-de-texto (icone/emblema)"})
                continue
            if not _text_related(rec["text"], texts) and rec["conf"] < 0.85:
                ignored.append({**rec, "why": "ocr-ruido-sem-relacao-com-o-original"})
                continue
            residual.append(rec)
        if pixel_residual:
            residual.append({"reason": "pixels-preservados", **(pixel or {})})
        method = "paddleocr-recheck+pixels" if original_path else "paddleocr-recheck"
        return {"clean": len(residual) == 0, "residual": residual, "ignored": ignored,
                "method": method, "pixel": pixel}
    except ImportError:
        pass
    except Exception as e:
        return {"clean": False, "residual": [], "ignored": [], "method": "ocr-error",
                "error": str(e)[:160]}
    # 2) Fallback sem OCR: energia de bordas (Sobel simples via PIL).
    try:
        img = _load_rgb(clean_path).convert("L")
        w, h = img.size
        px = img.load()
        scores = []
        for poly in polygons:
            xs = [p[0] for p in poly]; ys = [p[1] for p in poly]
            x0 = max(1, int(min(xs)) - dilate_px); y0 = max(1, int(min(ys)) - dilate_px)
            x1 = min(w - 1, int(max(xs)) + dilate_px); y1 = min(h - 1, int(max(ys)) + dilate_px)
            energy = 0; n = 0
            for y in range(y0, y1, 2):
                for x in range(x0, x1, 2):
                    gx = abs(px[x + 1, y] - px[x - 1, y])
                    gy = abs(px[x, y + 1] - px[x, y - 1])
                    energy += gx + gy; n += 1
            scores.append(energy / max(1, n))
        avg = sum(scores) / max(1, len(scores))
        # Fundo reconstruido pelo LaMa e suave (energia baixa); texto nitido = energia alta.
        clean = avg < 24.0
        return {"clean": clean, "residual": [] if clean else [{"reason": "edge-energy", "avg_edge": round(avg, 2)}],
                "method": "edge-energy-fallback", "avg_edge": round(avg, 2)}
    except Exception as e:
        return {"clean": False, "residual": [], "method": "unavailable",
                "error": str(e)[:160]}


def _intersects(poly, polygons, dilate_px):
    px = [p[0] for p in poly]; py = [p[1] for p in poly]
    x0, y0, x1, y1 = min(px), min(py), max(px), max(py)
    for q in polygons:
        qx = [p[0] for p in q]; qy = [p[1] for p in q]
        qx0, qy0 = min(qx) - dilate_px, min(qy) - dilate_px
        qx1, qy1 = max(qx) + dilate_px, max(qy) + dilate_px
        if not (x1 < qx0 or x0 > qx1 or y1 < qy0 or y0 > qy1):
            return True
    return False


if __name__ == "__main__":
    # CLI de depuracao: ocr | style | validate-clean
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["ocr", "style", "validate-clean"])
    ap.add_argument("--image", required=True)
    ap.add_argument("--poly", default="")
    ap.add_argument("--original", default="", help="original para checar pixels preservados")
    a = ap.parse_args()
    if a.cmd == "ocr":
        print(json.dumps(ocr_image(a.image), ensure_ascii=False))
    elif a.cmd == "style":
        poly = json.loads(a.poly) if a.poly else [[10, 10], [100, 10], [100, 40], [10, 40]]
        print(json.dumps(sample_style(a.image, poly), ensure_ascii=False))
    else:
        poly = json.loads(a.poly) if a.poly else []
        orig = getattr(a, "original", "") or None
        print(json.dumps(validate_clean(a.image, poly, original_path=orig), ensure_ascii=False))
