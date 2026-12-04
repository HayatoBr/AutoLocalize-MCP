#!/usr/bin/env python3
"""Orquestrador interno de traducao de texturas (anti-sobreposicao garantida).

Ciclo por chamada: o ComfyUI SOBE no inicio da traducao (GPU) e DESLIGA no fim
(comfy_server.comfy_session). Em lote, sobe 1x no inicio do lote e desliga no
fim — o lote inteiro e uma chamada.

Pipeline estrito (fases isoladas, sem desenho sobre original):
  0. Perfil: ui_clean x art_phrase x art_title (--style-mode; auto detecta por
     luminancia, desvio e contraste do fundo ao redor dos glifos).
  1. Metadados: DDS/TGA (compressao, mipmaps) + separacao do canal Alpha.
  2. OCR (ocr_and_style.ocr_image, GPU quando disponivel) + manchete + estilo +
     fallback Ollama visao.
  3. Mascara poligonal refinada (tracos AND poligono do OCR; dilate 13 em arte,
     6 em UI) -> inpaint via ComfyUI (LaMa) -> *_clean.png.
  4. GATE: validate_clean(*_clean.png) — se residual, dilata + repete (ate 2x) ou
     aborta com status needs_review. Fundo uniforme (degenerate-clean) so e aceito
     como base quando o perfil e de arte e o fundo original e escuro e plano.
  5. Reaplica Alpha + render PT-BR: tipografia estilizada (gradiente, contorno,
     sombra, grao, word-wrap) em arte; fonte unica em UI.
  6. Reempacota (DDS mesma compressao via texconv se disponivel; senao PNG/TGA).

Uso:
  texture_pipeline.py --input img.png --out out/ --glossary texture_glossary.json
  texture_pipeline.py --input img.png --out out/ --style-mode art_title
  texture_pipeline.py --input img.png --out out/ --no-manage-server   (usa ComfyUI ja aberto)
  texture_pipeline.py --validate-clean clean.png --polys polys.json
Retorna JSON no stdout; exit 2 = needs_review (residual), exit 1 = erro.
"""
import argparse
import json
import os
import struct
import sys
import time
import urllib.request

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)
import ocr_and_style as oas  # noqa: E402
import comfy_server as cs  # noqa: E402
sys.path.insert(0, os.path.dirname(_HERE))
import progress_tracker as pt  # noqa: E402,F401  (HUD: scripts/progress_hud.py)

try:
    from PIL import Image, ImageDraw, ImageFont, ImageFilter
    _PIL = True
except ImportError:
    _PIL = False

COMFY_URL = cs.COMFY_URL
# Padrao: Crop+Stitch + LaMa (medido como melhor em UI plana). Fallback direto
# se TEXTURE_DISABLE_CROP_STITCH=1 (sem o custom node de crop).
WORKFLOW_PATH = os.path.join(_HERE, "comfy_inpaint_workflow.json")
DIRECT_WORKFLOW_PATH = os.path.join(_HERE, "comfy_inpaint_workflow_direct.json")

# Perfis de textura: UI plana usa fonte unica; arte usa tipografia estilizada.
STYLE_MODES = ("auto", "ui_clean", "art_phrase", "art_title")
ART_MODES = ("art_phrase", "art_title")
# Arte: 13 px cobre contorno grosso/sombra sem deixar halo. UI: 6 px basta.
DILATE_BY_MODE = {"ui_clean": 6, "art_phrase": 13, "art_title": 13}
MAX_INPAINT_RETRIES = 2


def active_workflow_path():
    if os.environ.get("TEXTURE_DISABLE_CROP_STITCH") == "1":
        return DIRECT_WORKFLOW_PATH
    return WORKFLOW_PATH


def resolve_style_mode(style_mode):
    return style_mode if style_mode in STYLE_MODES else "auto"


# ---------- Passo 1: metadados + alpha ----------

def inspect_format(path):
    ext = os.path.splitext(path)[1].lower()
    info = {"ext": ext, "alpha": False, "compression": None, "mipmaps": None}
    with open(path, "rb") as f:
        head = f.read(128)
    if ext == ".dds" and head[:4] == b"DDS ":
        try:
            fourcc = head[84:88]
            mipmaps = struct.unpack_from("<I", head, 28)[0]
            info["compression"] = fourcc.decode("ascii", "replace").strip("\x00 ")
            info["mipmaps"] = mipmaps
            info["alpha"] = bool(struct.unpack_from("<I", head, 80)[0] & 0x1)
        except Exception:
            pass
    elif ext == ".tga":
        info["alpha"] = len(head) >= 18 and head[16] in (32,)
    elif ext == ".png":
        info["alpha"] = True
    return info


def load_rgb_alpha(path):
    """RGB para o inpaint + Alpha original (reaplicado so no render).

    Sem placa/composicao: o RGB cru e o que existe atras dos glifos (pincel).
    A area transparente aparece preta no RGB, mas isso nao atrapalha porque a
    mascara cobre SO os tracos do texto (build_text_mask), e o LaMa preenche
    cada glifo com o pincel ao redor.
    """
    if not _PIL:
        raise RuntimeError("PIL (pillow) nao instalado: pip install pillow")
    img = Image.open(path)
    alpha = img.getchannel("A") if "A" in img.getbands() else None
    return img.convert("RGB"), alpha


# ---------- Passo 3: mascara + inpaint ----------

def build_mask(size, polygons, dilate_px=6):
    """Poligonos dilatados (fallback sem numpy)."""
    if not _PIL:
        raise RuntimeError("PIL necessario para mascara.")
    return oas.polygon_mask(size, polygons, dilate_px)


def build_text_mask(rgb, polygons, dilate_px=6, min_dist=70):
    """Mascara dos TRACOS restrita aos poligonos do OCR (nucleo visual).

    Substitui a mascara antiga (bbox com margem de 22% e fallback para a bbox
    inteira): o AND com o poligono exato impede que arte clara vizinha (pincel,
    pergaminho, louros) entre na mascara e seja apagada pelo LaMa.
    """
    return oas.build_mask_refined(rgb, polygons, dilate_px, min_dist=min_dist)


PLATE = (255, 255, 255)


def load_glossary_doc(*paths_to_docs):
    """Mescla glossários: aceita mapas planos e {entries:[...]}; o último vence."""
    out = {}
    for p in paths_to_docs:
        if not p or not os.path.exists(p):
            continue
        try:
            out.update(flatten_glossary(json.loads(open(p, encoding="utf-8").read())))
        except Exception:
            pass
    return out


def flatten_glossary(doc):
    """Aceita {source: target} ou {"entries": [{source,target,translate}]}.
    Sem isso um glossário do projeto (com meta/entries) era ignorado no render."""
    if not isinstance(doc, dict):
        return {}
    if isinstance(doc.get("entries"), list):
        out = {}
        for e in doc["entries"]:
            if not isinstance(e, dict) or not e.get("source") or not e.get("target"):
                continue
            if e.get("translate") is False:
                continue
            out[str(e["source"])] = str(e["target"])
        return out
    return {k: v for k, v in doc.items() if isinstance(v, str)}


def to_plate(rgb, alpha):
    """Compõe o RGB sobre branco para o inpaint (área transparente vira preto no
    RGB cru e o LaMa preencheria tudo de preto). Sem alpha, devolve igual."""
    if alpha is None:
        return rgb
    base = Image.new("RGB", rgb.size, PLATE)
    base.paste(rgb, (0, 0), alpha)
    return base


def from_plate(img, alpha, min_alpha=90):
    """Desfaz a composição sobre branco (RGB = (C - (1-a)*plate) / a).
    Aplicado depois do gate, só onde o alpha é relevante; o render reaplica o
    alpha original, então o pincel volta à cor escura sem dupla transparência."""
    if alpha is None:
        return img
    try:
        import numpy as np
    except ImportError:
        return img
    arr = np.asarray(img.convert("RGB")).astype(np.float64)
    a = np.asarray(alpha.resize(img.size)).astype(np.float64) / 255.0
    m = a * 255 >= min_alpha
    out = arr.copy()
    for c in range(3):
        out[..., c][m] = np.clip((arr[..., c][m] - (1 - a[m]) * PLATE[c]) / a[m], 0, 255)
    return Image.fromarray(out.astype(np.uint8))


def comfy_inpaint(rgb_path, mask_img, out_clean_path, prefix="alama_clean", timeout=600):
    """Envia RGB + mascara para o ComfyUI (ja em execucao) e salva a imagem limpa."""
    with open(active_workflow_path(), encoding="utf-8") as f:
        wf = json.load(f)
    for k in list(wf):
        if k.startswith("$"):
            del wf[k]
    mask_path = out_clean_path + ".mask.png"
    mask_img.save(mask_path)

    def _upload(fp):
        # /upload/image do ComfyUI so aceita type=input|output|temp; a mascara vai
        # como input (o nome do arquivo ja a distingue).
        import uuid as _uuid
        boundary = "----comfy" + _uuid.uuid4().hex
        with open(fp, "rb") as fh:
            data = fh.read()
        name = os.path.basename(fp)
        # subfolder vazio = pasta input/ do ComfyUI ("mask" ali vira input/mask e o
        # LoadImage nao acha o arquivo). O tipo do campo nao importa para o LoadImage.
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{name}\"\r\n"
                f"Content-Type: application/octet-stream\r\n\r\n").encode() + data + (
            f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"subfolder\"\r\n\r\n\r\n"
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"type\"\r\n\r\ninput\r\n"
            f"--{boundary}--\r\n").encode()
        req = urllib.request.Request(COMFY_URL + "/upload/image", data=body,
                                     headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read().decode())["name"]

    wf["1"]["inputs"]["image"] = _upload(rgb_path)
    wf["2"]["inputs"]["image"] = _upload(mask_path)
    wf["4"]["inputs"]["filename_prefix"] = prefix

    import uuid
    payload = json.dumps({"prompt": wf, "client_id": uuid.uuid4().hex}).encode()
    req = urllib.request.Request(COMFY_URL + "/prompt", data=payload,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        prompt_id = json.loads(r.read().decode()).get("prompt_id")
    if not prompt_id:
        raise RuntimeError("ComfyUI nao retornou prompt_id.")
    t0 = time.time()
    while time.time() - t0 < timeout:
        time.sleep(1.5)
        try:
            with urllib.request.urlopen(f"{COMFY_URL}/history/{prompt_id}", timeout=30) as r:
                hist = json.loads(r.read().decode())
        except Exception:
            continue
        if prompt_id in hist:
            for node_out in hist[prompt_id].get("outputs", {}).values():
                for im in node_out.get("images", []):
                    url = (f"{COMFY_URL}/view?filename={im['filename']}"
                           f"&subfolder={im.get('subfolder', '')}&type={im.get('type', 'output')}")
                    with urllib.request.urlopen(url, timeout=120) as r:
                        open(out_clean_path, "wb").write(r.read())
                    return out_clean_path
    raise RuntimeError("ComfyUI nao devolveu a imagem limpa no prazo.")


# ---------- Passo 5: render PT-BR (so apos gate) ----------

def render_ui(clean_path, alpha, texts, boxes, style, out_path):
    """UI plana: uma caixa por bloco, fonte unica, auto-fit, cor/sombra amostradas."""
    if not _PIL:
        raise RuntimeError("PIL necessario para render.")
    img = clean_path.convert("RGB") if isinstance(clean_path, Image.Image) else Image.open(clean_path).convert("RGB")
    d = ImageDraw.Draw(img)
    done = []
    for text, box in zip(texts, boxes):
        x0, y0, x1, y1 = [int(v) for v in box]
        bw, bh = max(8, x1 - x0), max(8, y1 - y0)
        font, lines = oas.fit_text(d, text, bw, bh)
        lh = oas.line_px(font)
        total = len(lines) * lh * 1.05
        # "lt" = topo-esquerda: cy e o topo da linha (com "ls" o texto descia
        # abaixo da bbox original).
        cy = y0 + (bh - total) / 2
        color = style.get("color_hex", "#FFFFFF") if isinstance(style, dict) else "#FFFFFF"
        shadow = style.get("has_shadow", True) if isinstance(style, dict) else True
        outline = style.get("has_outline", False) if isinstance(style, dict) else False
        for ln in lines:
            try:
                lw = d.textlength(ln, font=font)
            except Exception:
                lw = len(ln) * font.size * 0.55
            tx = x0 + (bw - lw) / 2
            if shadow:
                d.text((tx + 2, cy + 2), ln, font=font, fill="black", anchor="lt")
            if outline:
                d.text((tx, cy), ln, font=font, fill=color, anchor="lt",
                       stroke_width=max(1, font.size // 24),
                       stroke_fill=style.get("outline", "#000000"))
            else:
                d.text((tx, cy), ln, font=font, fill=color, anchor="lt")
            cy += lh * 1.05
        done.append({"font_px": font.size, "lines": lines})
    if alpha is not None:
        img.putalpha(alpha.resize(img.size))
    img.save(out_path)
    return {"engine": "pillow-ui", "blocks": len(done), "render": done}


def render_translation(clean_path, alpha, texts, boxes, style, out_path,
                       clean_validated=False, mode="ui_clean"):
    """Desenha a traducao. BLOQUEIA se clean_validated != True (anti-sobreposicao).

    Em art_phrase/art_title os blocos viram uma manchete (word-wrap na bbox
    original) e usam render_styled_text(): gradiente, contorno calibrado,
    halo e grao amostrados do original.
    """
    if clean_validated is not True:
        raise RuntimeError("RESIDUAL_TEXT: render bloqueado — a imagem limpa nao passou por validate_clean(). "
                           "Apague primeiro (inpainting), valide, e so entao renderize. Sobreposicao proibida.")
    if not texts:
        raise RuntimeError("render sem texto: nada para desenhar.")
    if mode in ART_MODES:
        if not _PIL:
            raise RuntimeError("PIL necessario para render.")
        img = clean_path.convert("RGB") if isinstance(clean_path, Image.Image) else Image.open(clean_path).convert("RGB")
        xs = [float(v) for b in boxes for v in (b[0], b[2])]
        ys = [float(v) for b in boxes for v in (b[1], b[3])]
        box = [max(0, int(min(xs))), max(0, int(min(ys))), int(max(xs)), int(max(ys))]
        text = " ".join(str(t).strip() for t in texts if str(t).strip())
        info = oas.render_styled_text(img, alpha, text, box, style, out_path)
        info.update({"engine": "pillow-art", "mode": mode})
        return info
    return render_ui(clean_path, alpha, texts, boxes, style, out_path)


def accept_gate(gate, mode, metrics=None):
    """A imagem limpa prova que o texto original saiu? (gate anti-sobreposicao)

    `validate_clean` devolve clean=False + method='degenerate-clean' quando o
    inpaint zerou a textura (std < 1). Em texto luminoso sobre preto puro isso e
    a base correta do render; em outro perfil (ou fundo claro/colorido) continua
    bloqueado para revisao manual.
    """
    if gate.get("clean"):
        return True
    if gate.get("method") != "degenerate-clean":
        return False
    if mode not in ART_MODES:
        return False
    m = metrics or {}
    return float(m.get("bg_lum", 255)) < 45 and float(m.get("bg_std", 999)) < 40


# ---------- Orquestrador ----------

def translate_texture(input_path, out_dir, glossary=None, lang="pt", dilate_px=None,
                      skip_comfy=False, session=None, manage_server=True,
                      gpu=True, comfy_dir=None, comfy_url=None, clean_dir=None,
                      style_mode="auto", progress=None, item_index=0, item_total=0):
    """Pipeline completo de 1 textura. Retorna dict JSON-serializavel.

    style_mode: auto | ui_clean | art_phrase | art_title. Em auto o perfil sai
    de luminancia/desvio/contraste do fundo ao redor dos glifos. Arte usa
    mascara poligonal com dilate 13 e tipografia estilizada; ui_clean usa 6 e
    fonte unica. A manchete (maior altura de glifo) e o alvo em arte; rotulos
    menores (selo/emblema) ficam intocados.

    session: dict de comfy_session ja aberto (lote) — se None, esta chamada
    sobe o ComfyUI e o desliga no fim (comportamento padrao).
    clean_dir: projeto multi-jogo separa `*_clean.png` (04_textures/clean) do
    render final (04_textures/pt); sem ele, ambos ficam em out_dir.
    progress: `progress_tracker.Progress` do lote (HUD ao vivo, fora do stdio);
    None = sem progresso. item_index/item_total posicionam o arquivo no lote.
    """
    os.makedirs(out_dir, exist_ok=True)
    if clean_dir:
        os.makedirs(clean_dir, exist_ok=True)
    base = os.path.splitext(os.path.basename(input_path))[0]
    fmt = inspect_format(input_path)
    rgb, alpha = load_rgb_alpha(input_path)
    rgb_model = to_plate(rgb, alpha)  # branco atrás = modelo enxerga o pincel
    tmp_rgb = os.path.join(out_dir, base + ".rgb.png")
    rgb_model.save(tmp_rgb)

    if progress:
        progress.stage("OCR da textura", preview_image_path=input_path)
    recs = oas.ocr_image(input_path)
    if not recs:
        guess = oas.ollama_read_region(input_path)
        if guess:
            w, h = rgb.size
            recs = [{"polygon": [[w * .1, h * .4], [w * .9, h * .4], [w * .9, h * .6], [w * .1, h * .6]],
                     "text": guess, "conf": 0.2, "via": "ollama-fallback"}]
    if not recs:
        return {"ok": False, "status": "needs_review", "reason": "no-text-or-no-ocr",
                "hint": "OCR nao detectou texto e o fallback de visao nao leu nada. Nada foi alterado."}

    # Perfil antes da selecao: a classificacao olha a textura inteira (manchete
    # + rotulos) para separar UI plana de texto sobre arte.
    all_polys = [r["polygon"] for r in recs]
    all_texts = [r["text"] for r in recs]
    style = oas.sample_style(input_path, all_polys[0])
    style["_text"] = " ".join(all_texts)
    style.update(oas.sample_art_style(input_path,
                                      oas.build_mask_refined(rgb_model, all_polys, 6)))
    mode_requested = resolve_style_mode(style_mode)
    mode = mode_requested
    metrics = oas.background_metrics(rgb_model, all_polys, style)
    if mode == "auto":
        mode, metrics = oas.classify(input_path, rgb_model, all_polys, style)

    # Manchete: em arte, rotulos menores (selo/emblema) ficam como arte intocada.
    if mode == "ui_clean":
        target_recs, source_match = recs, "all"
    else:
        target_recs, source_match = oas.select_blocks(recs, "")
    polys = [r["polygon"] for r in target_recs]
    orig_texts = [r["text"] for r in target_recs]
    if len(target_recs) != len(recs):
        style = oas.sample_style(input_path, polys[0])
        style["_text"] = " ".join(orig_texts)
        style.update(oas.sample_art_style(input_path,
                                          oas.build_mask_refined(rgb_model, polys, 6)))
    boxes = []
    for p in polys:
        xs = [q[0] for q in p]
        ys = [q[1] for q in p]
        boxes.append([min(xs), min(ys), max(xs), max(ys)])
    dilate = int(dilate_px) if dilate_px else DILATE_BY_MODE.get(mode, 6)
    if progress:
        progress.tick(current=item_index, total=item_total or None,
                      preview_source=" | ".join(orig_texts)[:400],
                      preview_image_path=input_path)

    clean_path = os.path.join(clean_dir or out_dir, base + "_clean.png")
    if progress:
        progress.stage("Inpaint LaMa", preview_image_path=clean_path)
    server = None
    if skip_comfy:
        clean = rgb.filter(ImageFilter.GaussianBlur(3))
        clean.save(clean_path)
        simulated = True
        gate = oas.validate_clean(clean_path, polys, dilate,
                                  original_path=input_path, original_texts=orig_texts)
    else:
        import contextlib
        ctx = (contextlib.nullcontext(session) if session is not None
               else cs.comfy_session(comfy_dir or cs.COMFY_DIR, comfy_url or COMFY_URL,
                                     manage=manage_server, gpu=gpu))
        simulated = False
        with ctx as server:
            if not server.get("ok"):
                return {"ok": False, "status": "comfyui-unavailable",
                        "error": server.get("error") or "ComfyUI nao respondeu",
                        "hint": server.get("hint") or "Verifique COMFYUI_DIR/COMFYUI_URL ou deixe o ComfyUI aberto.",
                        "logTail": server.get("logTail")}
            mask = build_text_mask(rgb_model, polys, dilate)
            comfy_inpaint(tmp_rgb, mask, clean_path)
            gate = oas.validate_clean(clean_path, polys, dilate,
                                      original_path=input_path, original_texts=orig_texts)
            retries = 0
            while (not gate.get("clean") and retries < MAX_INPAINT_RETRIES
                   and gate.get("method") != "degenerate-clean"):
                retries += 1
                mask = build_text_mask(rgb_model, polys, dilate + retries * 4)
                comfy_inpaint(tmp_rgb, mask, clean_path)
                gate = oas.validate_clean(clean_path, polys, dilate + retries * 4,
                                          original_path=input_path, original_texts=orig_texts)
    if progress:
        progress.stage("Gate anti-sobreposição", preview_image_path=clean_path)
    degenerate_accepted = bool(not gate.get("clean") and gate.get("method") == "degenerate-clean"
                               and accept_gate(gate, mode, metrics))
    if not gate.get("clean") and not degenerate_accepted:
        return {"ok": False, "status": "needs_review", "reason": "residual-text",
                "style_mode": mode, "style_mode_requested": mode_requested,
                "classification": metrics, "residual": gate.get("residual", []),
                "method": gate.get("method"), "clean_path": clean_path,
                "hint": "Texto original ainda visivel apos inpainting. Traducao NAO renderizada "
                        "(anti-sobreposicao). Dilate mais a mascara ou revise manualmente."}

    # Recupera a cor real por trás do branco (senão o pincel escuro sai lavado).
    clean_for_render = Image.open(clean_path).convert("RGB")
    if not simulated:
        clean_for_render = from_plate(clean_for_render, alpha)

    gloss = flatten_glossary(glossary) if isinstance(glossary, dict) and "entries" in glossary else (glossary or {})
    texts_pt = [gloss.get(r["text"], gloss.get(r["text"].strip(), r["text"])) for r in target_recs]

    out_name = base + "_pt" + (fmt["ext"] if fmt["ext"] in (".png", ".tga") else ".png")
    out_path = os.path.join(out_dir, out_name)
    if progress:
        progress.stage("Render PT-BR", preview_image_path=clean_path)
    render_info = render_translation(clean_for_render, alpha, texts_pt, boxes, style,
                                     out_path, clean_validated=True, mode=mode)
    if progress:
        progress.tick(current=item_index + 1, preview_target=" | ".join(texts_pt)[:400],
                      preview_image_path=out_path)
    notes = []
    if degenerate_accepted:
        notes.append("Fundo uniforme (degenerate-clean) aceito como base: texto luminoso "
                     "sobre fundo escuro plano, sem arte a preservar na area mascarada.")
    return {"ok": True, "status": "success", "clean_path": clean_path,
            "new_texture_path": out_path, "format": fmt, "style": style,
            "style_mode": mode, "style_mode_requested": mode_requested,
            "classification": metrics, "source_match": source_match,
            "render": render_info, "degenerate_accepted": degenerate_accepted,
            "blocks": len(target_recs), "simulated_clean": simulated,
            "comfy": {"url": COMFY_URL, "started_by_us": bool(server and server.get("started_by_us")),
                      "gpu": (server or {}).get("gpu")} if not skip_comfy else None,
            "notes": notes,
            "note": "ComfyUI sobe no inicio e desliga no fim da chamada; fundo reconstruido e "
                    "validado antes de renderizar (sem sobreposicao)."}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input")
    ap.add_argument("--out", default="")
    ap.add_argument("--clean-dir", default="")
    ap.add_argument("--project-slug", default="")
    ap.add_argument("--project-dir", default="")
    ap.add_argument("--glossary", default="")
    ap.add_argument("--progress-file", default="",
                    help="progress.json do HUD (src/progress-tracker.js cria; vazio = sem HUD)")
    ap.add_argument("--style-mode", default="auto", choices=list(STYLE_MODES),
                    help="auto detecta o perfil; ui_clean usa fonte unica; "
                         "art_phrase/art_title usam mascara poligonal + tipografia estilizada")
    ap.add_argument("--validate-clean", default="")
    ap.add_argument("--polys", default="")
    ap.add_argument("--skip-comfy", action="store_true")
    ap.add_argument("--no-manage-server", action="store_true")
    ap.add_argument("--no-gpu", action="store_true")
    ap.add_argument("--comfy-dir", default=cs.COMFY_DIR)
    ap.add_argument("--comfy-url", default=COMFY_URL)
    a = ap.parse_args()
    # --project-slug/--project-dir: resolve out/clean/glossary pela árvore do projeto.
    slug = a.project_slug or (os.path.basename(a.project_dir.rstrip("/\\")) if a.project_dir else "")
    paths = None
    if slug:
        sys.path.insert(0, os.path.dirname(_HERE))
        import project_paths as pp  # noqa: E402
        paths = pp.project_paths(slug)
    a.out = a.out or (paths["pt"] if paths else os.path.join("temp", "workspace", "textures-pt"))
    a.clean_dir = a.clean_dir or (paths["clean"] if paths else "")
    a.glossary = a.glossary or (paths["textureGlossary"] if paths else "")
    if a.validate_clean:
        polys = json.loads(open(a.polys, encoding="utf-8").read()) if a.polys else []
        print(json.dumps(oas.validate_clean(a.validate_clean, polys), ensure_ascii=False))
        return
    if not a.input:
        print("Uso: texture_pipeline.py --input IMG --out DIR [--glossary G.json] "
              "[--style-mode auto|ui_clean|art_phrase|art_title] "
              "[--skip-comfy] [--no-manage-server] [--no-gpu]", file=sys.stderr)
        sys.exit(1)
    # Glossário de textura + glossário curado do projeto (este vence no conflito).
    gloss = load_glossary_doc(a.glossary, paths["glossary"] if paths else None)
    progress = pt.Progress(
        path=a.progress_file or pt.progress_path(slug),
        task_type="texture", slug=slug or "",
        title=f"Textura — {os.path.basename(a.input)}",
        stage="Preparando textura", total=1)
    try:
        r = translate_texture(a.input, a.out, gloss, skip_comfy=a.skip_comfy,
                              manage_server=not a.no_manage_server, gpu=not a.no_gpu,
                              comfy_dir=a.comfy_dir, comfy_url=a.comfy_url,
                              clean_dir=a.clean_dir or None, style_mode=a.style_mode,
                              progress=progress)
        if r.get("ok"):
            progress.complete(preview_image_path=r.get("new_texture_path") or r.get("clean_path") or "")
        else:
            progress.complete(stage=f"Barrada no gate: {r.get('reason') or r.get('status')}",
                             preview_image_path=r.get("clean_path") or "")
        print(json.dumps(r, ensure_ascii=False))
        if not r.get("ok") and r.get("status") == "needs_review":
            if paths:
                pp.add_review(slug, {"type": "texture", "reason": r.get("reason") or "needs_review",
                                     "path": a.input, "original": a.input,
                                     "current": r.get("clean_path") or "", "status": "needs_review"})
            sys.exit(2)
    except Exception as e:
        progress.fail(e)
        print(json.dumps({"ok": False, "status": "error", "error": str(e)[:500]}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
