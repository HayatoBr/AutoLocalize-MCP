#!/usr/bin/env python3
"""Laboratorio isolado de traducao de texturas (UI limpa + texto sobre arte).

Testa UM arquivo por chamada e grava tudo em temp/texture_lab/<nome>/:
  01_style_ref.png   recorte original com margem (referencia de estilo)
  02_mask.png        mascara dos tracos restrita aos poligonos do OCR (+20% na base)
  03_clean_bg.png    fundo reconstruido (LaMa ou MAT via ComfyUI)
  04_text_mask.png   letras PT-BR (branco/preto) — guia do art_title e do phrase
  05_pre_composite.png  letras sobre o fundo limpo antes do acabamento
  06_final_output.png   resultado final (alpha original reaplicado)
  07_comparison_grid.png  original | mascara | fundo limpo | final
  report.json        tempos, VRAM, OCR, gate, inventario do ambiente

O nucleo visual (mascara poligonal, manchete, perfil, estilo e tipografia) vem
de `ocr_and_style.py` / `texture_pipeline.py` — este arquivo so orquestra o
experimento e nao mantem copias das funcoes oficiais.

Perfis (--mode):
  ui_clean    placa/gradiente simples -> limpa + Pillow (auto-fit, acentos)
  art_phrase  frase/titulo sobre ilustracao -> limpa + tipografia com gradiente,
              contorno, sombra e grao amostrados do original
  art_title   glow/texto-arte -> mesmo caminho rapido do art_phrase (LaMa + Pillow,
              grafia exata). --use-kontext troca por FLUX.1 Kontext (opt-in).

Uso:
  python test_texture_lab.py --image tex.png --text "Super Sucesso" --mode auto
  python test_texture_lab.py --image tex.png --text "..." --mode art_phrase --inpaint-model mat
  python test_texture_lab.py --image tex.png --text "..." --mode art_title --use-kontext
"""
import argparse
import difflib
import json
import os
import sys
import time
import urllib.request
import uuid

_HERE = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.abspath(os.path.join(_HERE, "..", ".."))
sys.path.insert(0, _HERE)

import ocr_and_style as oas  # noqa: E402
import comfy_server as cs  # noqa: E402
import texture_pipeline as tp  # noqa: E402
from ocr_and_style import (  # noqa: E402
    build_mask_refined,
    classify,
    fit_text,
    line_px,
    load_font,
    norm_text,
    render_styled_text,
    sample_art_style,
    select_blocks,
    union_box,
)

try:
    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter
    _OK = True
except ImportError as _e:  # pragma: no cover
    _OK = False
    _IMPORT_ERROR = str(_e)

KONTEXT_GGUF = "flux1-kontext-dev-Q4_K_S.gguf"
T5_ENCODER = "t5xxl_fp8_e4m3fn.safetensors"
CLIP_L = "clip_l.safetensors"
FLUX_VAE = "ae.safetensors"
LAB_ROOT_DEFAULT = os.path.join(_ROOT, "temp", "texture_lab")


# ---------------------------------------------------------------- utilidades
def similarity(a, b):
    return round(difflib.SequenceMatcher(None, norm_text(a), norm_text(b)).ratio(), 3)


def best_similarity(read_blocks, expected):
    """Melhor janela de blocos OCR vs texto esperado (ignora 'Bellatia' etc.)."""
    texts = [str(t) for t in read_blocks if str(t).strip()]
    best = 0.0
    for i in range(len(texts)):
        for j in range(i, min(len(texts), i + 4)):
            best = max(best, difflib.SequenceMatcher(
                None, norm_text(" ".join(texts[i:j + 1])), norm_text(expected)).ratio())
    return round(best, 3)


# ---------------------------------------------------------------- ComfyUI
def comfy_stats(url):
    try:
        with urllib.request.urlopen(url + "/system_stats", timeout=10) as r:
            d = json.loads(r.read().decode())
        dev = (d.get("devices") or [{}])[0]
        return {"vram_total_mb": round(dev.get("vram_total", 0) / 1048576),
                "vram_free_mb": round(dev.get("vram_free", 0) / 1048576),
                "torch_vram_free_mb": round((dev.get("torch_vram_free") or 0) / 1048576)}
    except Exception as e:
        return {"error": str(e)[:120]}


def upload(url, path, field="image"):
    boundary = "----lab" + uuid.uuid4().hex
    data = open(path, "rb").read()
    name = os.path.basename(path)
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{field}\"; filename=\"{name}\"\r\n"
            f"Content-Type: application/octet-stream\r\n\r\n").encode() + data + (
        f"\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"subfolder\"\r\n\r\n\r\n"
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"type\"\r\n\r\ninput\r\n"
        f"--{boundary}--\r\n").encode()
    req = urllib.request.Request(url + "/upload/image", data=body,
                                 headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.loads(r.read().decode())["name"]


def submit(url, wf, out_path, timeout=900):
    payload = json.dumps({"prompt": wf, "client_id": uuid.uuid4().hex}).encode()
    req = urllib.request.Request(url + "/prompt", data=payload,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        prompt_id = json.loads(r.read().decode()).get("prompt_id")
    if not prompt_id:
        raise RuntimeError("ComfyUI nao retornou prompt_id")
    t0 = time.time()
    while time.time() - t0 < timeout:
        time.sleep(1.5)
        try:
            with urllib.request.urlopen(f"{url}/history/{prompt_id}", timeout=30) as r:
                hist = json.loads(r.read().decode())
        except Exception:
            continue
        if prompt_id in hist:
            for node in hist[prompt_id].get("outputs", {}).values():
                for im in node.get("images", []):
                    view = (f"{url}/view?filename={im['filename']}&subfolder={im.get('subfolder', '')}"
                            f"&type={im.get('type', 'output')}")
                    with urllib.request.urlopen(view, timeout=180) as r:
                        open(out_path, "wb").write(r.read())
                    return out_path
            raise RuntimeError("ComfyUI terminou sem imagem de saida")
    raise RuntimeError(f"ComfyUI nao respondeu em {timeout}s")


def inpaint(url, rgb_path, mask_path, out_path, model="lama"):
    if model == "mat":
        wf = {
            "1": {"class_type": "LoadImage", "inputs": {"image": "__IMG__"}},
            "2": {"class_type": "LoadImageMask", "inputs": {"image": "__MASK__", "channel": "red"}},
            "3": {"class_type": "INPAINT_LoadInpaintModel",
                  "inputs": {"model_name": "MAT_Places512_G_fp16.safetensors"}},
            "4": {"class_type": "INPAINT_InpaintWithModel",
                  "inputs": {"inpaint_model": ["3", 0], "image": ["1", 0], "mask": ["2", 0], "seed": 0}},
            "5": {"class_type": "SaveImage", "inputs": {"images": ["4", 0], "filename_prefix": "lab_mat"}},
        }
    else:
        with open(tp.active_workflow_path(), encoding="utf-8") as f:
            wf = json.load(f)
        for k in [k for k in wf if k.startswith("$")]:
            del wf[k]
        wf["4"]["inputs"]["filename_prefix"] = "lab_lama"
    wf["1"]["inputs"]["image"] = upload(url, rgb_path)
    wf["2"]["inputs"]["image"] = upload(url, mask_path)
    return submit(url, wf, out_path)


def kontext_edit(url, image_path, prompt, out_path, seed=42, steps=20, guidance=2.5, timeout=1800):
    wf = {
        "1": {"class_type": "UnetLoaderGGUF", "inputs": {"unet_name": KONTEXT_GGUF}},
        "2": {"class_type": "DualCLIPLoader",
              "inputs": {"clip_name1": T5_ENCODER, "clip_name2": CLIP_L, "type": "flux"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": FLUX_VAE}},
        "4": {"class_type": "LoadImage", "inputs": {"image": "__IMG__"}},
        "5": {"class_type": "FluxKontextImageScale", "inputs": {"image": ["4", 0]}},
        "6": {"class_type": "VAEEncode", "inputs": {"pixels": ["5", 0], "vae": ["3", 0]}},
        "7": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["2", 0]}},
        "8": {"class_type": "FluxGuidance", "inputs": {"conditioning": ["7", 0], "guidance": guidance}},
        "9": {"class_type": "ReferenceLatent", "inputs": {"conditioning": ["8", 0], "latent": ["6", 0]}},
        "10": {"class_type": "CLIPTextEncode", "inputs": {"text": "", "clip": ["2", 0]}},
        "11": {"class_type": "KSampler",
               "inputs": {"model": ["1", 0], "seed": seed, "steps": steps, "cfg": 1.0,
                          "sampler_name": "euler", "scheduler": "simple",
                          "positive": ["9", 0], "negative": ["10", 0],
                          "latent_image": ["6", 0], "denoise": 1.0}},
        "12": {"class_type": "VAEDecode", "inputs": {"samples": ["11", 0], "vae": ["3", 0]}},
        "13": {"class_type": "SaveImage", "inputs": {"images": ["12", 0], "filename_prefix": "lab_kontext"}},
    }
    wf["4"]["inputs"]["image"] = upload(url, image_path)
    return submit(url, wf, out_path, timeout=timeout)


# ---------------------------------------------------------------- grade
def comparison_grid(paths_labels, out_path, height=320):
    imgs = []
    for p, label in paths_labels:
        if not p or not os.path.exists(p):
            continue
        im = Image.open(p).convert("RGB")
        r = height / im.height
        imgs.append((im.resize((max(1, int(im.width * r)), height), Image.LANCZOS), label))
    if not imgs:
        return None
    pad, label_h = 12, 26
    total_w = sum(im.width for im, _ in imgs) + pad * (len(imgs) + 1)
    grid = Image.new("RGB", (total_w, height + label_h + pad * 2), (24, 24, 24))
    d = ImageDraw.Draw(grid)
    x = pad
    for im, label in imgs:
        grid.paste(im, (x, pad + label_h))
        d.text((x, pad), label, font=load_font(18), fill=(230, 230, 230))
        x += im.width + pad
    grid.save(out_path)
    return out_path


# ---------------------------------------------------------------- inventario
def inventory(comfy_dir):
    def has(folder, name):
        return os.path.exists(os.path.join(comfy_dir, "models", folder, name))

    nodes = sorted(os.listdir(os.path.join(comfy_dir, "custom_nodes"))) if os.path.isdir(
        os.path.join(comfy_dir, "custom_nodes")) else []
    return {
        "big_lama": has("inpaint", "big-lama.pt"),
        "mat": has("inpaint", "MAT_Places512_G_fp16.safetensors"),
        "kontext_gguf": has("diffusion_models", KONTEXT_GGUF),
        "t5xxl_fp8": has("text_encoders", T5_ENCODER),
        "clip_l": has("text_encoders", CLIP_L),
        "flux_vae": has("vae", FLUX_VAE),
        "sd15_inpainting": has("checkpoints", "sd-v1-5-inpainting.ckpt"),
        "sd15_base": has("checkpoints", "dreamshaper_8.safetensors"),
        "controlnet": [n for n in ("control_v11p_sd15_canny.pth", "control_v11p_sd15_lineart.pth")
                       if has("controlnet", n)],
        "ipadapter_models": has("ipadapter", "") or any(
            f.endswith((".safetensors", ".bin"))
            for f in (os.listdir(os.path.join(comfy_dir, "models", "ipadapter"))
                      if os.path.isdir(os.path.join(comfy_dir, "models", "ipadapter")) else [])),
        "custom_nodes": [n for n in nodes if n.lower().startswith(("comfyui", "comfy"))],
        "fontdiffuser": os.path.isdir(os.path.join(_ROOT, "tools", "FontDiffuser")),
    }


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description="Laboratorio isolado de textura (1 arquivo)")
    ap.add_argument("--image", required=True)
    ap.add_argument("--text", required=True)
    ap.add_argument("--mode", default="auto", choices=["auto", "ui_clean", "art_phrase", "art_title"])
    ap.add_argument("--inpaint-model", default="lama", choices=["lama", "mat"])
    ap.add_argument("--source", default="",
                    help="texto original a substituir (default: grupo de maior altura, a manchete)")
    ap.add_argument("--out-root", default=LAB_ROOT_DEFAULT)
    ap.add_argument("--comfy-url", default=cs.COMFY_URL)
    ap.add_argument("--comfy-dir", default=cs.COMFY_DIR)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--steps", type=int, default=20)
    ap.add_argument("--use-kontext", action="store_true",
                    help="opt-in: tenta FLUX.1 Kontext antes do render tipografico")
    ap.add_argument("--keep-server", action="store_true")
    ap.add_argument("--comfy-gpu", default="1", choices=["0", "1"],
                    help="1 = --gpu-only (LaMa). Kontext em 8GB precisa de 0 (offload)")
    ap.add_argument("--no-server", action="store_true", help="usa ComfyUI ja aberto, nao gerencia")
    a = ap.parse_args()

    if not _OK:
        print(json.dumps({"ok": False, "error": f"dependencias: {_IMPORT_ERROR}"}))
        return 1
    if not os.path.exists(a.image):
        print(json.dumps({"ok": False, "error": f"imagem nao encontrada: {a.image}"}))
        return 1

    t_start = time.time()
    name = os.path.splitext(os.path.basename(a.image))[0]
    out_dir = os.path.join(a.out_root, name)
    os.makedirs(out_dir, exist_ok=True)
    timings, notes, errors = {}, [], []

    rgb, alpha = tp.load_rgb_alpha(a.image)
    rgb_plate = tp.to_plate(rgb, alpha)
    inv = inventory(a.comfy_dir)

    # ---- OCR + estilo + recorte de referencia
    t = time.time()
    recs = oas.ocr_image(a.image)
    ocr_via = "paddleocr"
    if not recs:
        guess = oas.ollama_read_region(a.image)
        if guess:
            w, h = rgb.size
            recs = [{"polygon": [[w * .08, h * .35], [w * .92, h * .35], [w * .92, h * .65], [w * .08, h * .65]],
                     "text": guess, "conf": 0.2}]
            ocr_via = "ollama-fallback"
    if not recs:
        print(json.dumps({"ok": False, "error": "OCR nao detectou texto", "out": out_dir}, ensure_ascii=False))
        return 2
    timings["ocr_s"] = round(time.time() - t, 2)
    target_recs, sel_mode = select_blocks(recs, a.source)
    polys = [r["polygon"] for r in target_recs]
    orig_texts = [r["text"] for r in target_recs]
    style = oas.sample_style(a.image, polys[0])
    style["_text"] = " ".join(orig_texts)
    style.update(sample_art_style(a.image, build_mask_refined(rgb_plate, polys, 6)))

    w, h = rgb.size
    ref_box = union_box(polys, w, h, pad=max(6, int(min(w, h) * 0.03)))
    style_ref = os.path.join(out_dir, "01_style_ref.png")
    rgb.crop(tuple(ref_box)).save(style_ref)

    mode = a.mode
    cls_metrics = {}
    if mode == "auto":
        mode, cls_metrics = classify(a.image, rgb_plate, polys, style)

    # ---- mascara + inpaint
    mask_path = os.path.join(out_dir, "02_mask.png")
    clean_path = os.path.join(out_dir, "03_clean_bg.png")
    rgb_tmp = os.path.join(out_dir, "input_rgb.png")
    rgb_plate.save(rgb_tmp)
    dilate = tp.DILATE_BY_MODE.get(mode, 6)
    mask = build_mask_refined(rgb_plate, polys, dilate)
    mask.save(mask_path)
    # o gate procura <clean>.mask.png
    mask.save(clean_path + ".mask.png")

    gate = {"clean": False, "skipped": True}
    inpaint_s = None
    use_kontext = bool(a.use_kontext and mode == "art_title")

    if a.no_server:
        srv = {"ok": bool(cs.probe(a.comfy_url).get("reachable")), "url": a.comfy_url,
               "gpu": cs.gpu_info(), "started_by_us": False, "pid": None}
    else:
        srv = cs.start_server(a.comfy_dir, a.comfy_url, gpu=(a.comfy_gpu == "1"))
    if not srv.get("ok"):
        print(json.dumps({"ok": False, "error": "ComfyUI indisponivel", "server": srv}, ensure_ascii=False))
        return 1
    # VRAM real antes da inferencia (so depois da API responder).
    gpu_before = comfy_stats(a.comfy_url)
    if use_kontext and not (inv["kontext_gguf"] and inv["t5xxl_fp8"] and inv["clip_l"]):
        notes.append("Kontext incompleto: caindo para o render tipografico (LaMa + Pillow).")
        use_kontext = False

    if not use_kontext:
        t = time.time()
        inpaint(a.comfy_url, rgb_tmp, mask_path, clean_path, a.inpaint_model)
        inpaint_s = round(time.time() - t, 2)
        gate = oas.validate_clean(clean_path, polys, 8, original_path=a.image,
                                  original_texts=orig_texts, mask_path=mask_path)
        retries = 0
        while (not gate.get("clean") and retries < 2
               and gate.get("method") != "degenerate-clean"):
            retries += 1
            mask = build_mask_refined(rgb_plate, polys, dilate + retries * 4)
            mask.save(mask_path)
            mask.save(clean_path + ".mask.png")
            inpaint(a.comfy_url, rgb_tmp, mask_path, clean_path, a.inpaint_model)
            gate = oas.validate_clean(clean_path, polys, 8, original_path=a.image,
                                      original_texts=orig_texts, mask_path=mask_path)
        if gate.get("method") == "degenerate-clean" and tp.accept_gate(gate, mode, cls_metrics):
            # Texto luminoso sobre preto puro: o inpaint devolve preto uniforme.
            # Nao ha arte a preservar; serve como base limpa do render.
            notes.append("Fundo uniforme (degenerate-clean): aceito como base limpa do render.")
        elif not gate.get("clean"):
            # Anti-sobreposicao: sem fundo limpo comprovado, NAO renderiza.
            bad = {"ok": False, "status": "needs_review", "reason": "residual-text",
                   "image": a.image, "text": a.text, "mode_used": mode,
                   "source_match": sel_mode, "gate": gate, "style": style,
                   "timings_s": {**timings, "inpaint_s": inpaint_s,
                                 "total_s": round(time.time() - t_start, 1)},
                   "inventory": inv, "out_dir": out_dir,
                   "files": {"style_ref": style_ref, "mask": mask_path, "clean_bg": clean_path}}
            with open(os.path.join(out_dir, "report.json"), "w", encoding="utf-8") as f:
                json.dump(bad, f, ensure_ascii=False, indent=1)
            cs.free_vram(a.comfy_url)
            if srv.get("started_by_us") and not a.keep_server:
                cs.stop_server(srv.get("pid"))
            print(json.dumps(bad, ensure_ascii=False, indent=1))
            return 2

    # ---- render
    clean_base = Image.open(clean_path).convert("RGB") if os.path.exists(clean_path) else rgb_plate
    if mode != "art_title" and alpha is not None:
        clean_base = tp.from_plate(clean_base, alpha)

    final_path = os.path.join(out_dir, "06_final_output.png")
    text_mask_path = os.path.join(out_dir, "04_text_mask.png")
    pre_path = os.path.join(out_dir, "05_pre_composite.png")
    box = union_box(polys, w, h, pad=max(2, int(min(w, h) * 0.01)))
    render_info = {}
    ocr_audit = {}
    words_text = a.text

    if mode == "art_title" and use_kontext:
        # guia visual do titulo
        guide = Image.new("RGB", (w, h), (0, 0, 0))
        gd = ImageDraw.Draw(guide)
        font, lines = fit_text(gd, words_text, box[2] - box[0], box[3] - box[1])
        yy = (h - len(lines) * line_px(font) * 1.04) / 2
        for ln in lines:
            lw = gd.textlength(ln, font=font)
            gd.text(((w - lw) / 2, yy), ln, font=font, fill=(255, 255, 255), anchor="lt")
            yy += line_px(font) * 1.04
        guide.save(text_mask_path)
        spelled = "; ".join(
            f'"{w}" = ' + "-".join(w) for w in words_text.split() if len(w) <= 12)
        prompt = (f'Replace the text "{style["_text"]}" with "{words_text}" in the same visual style. '
                  f'Keep the exact artwork, illustration, colors, glow, outline, shadows, background and layout '
                  f'unchanged. Only the letters change. Spell exactly ({spelled}), with correct accents '
                  f'and no extra letters.')
        seeds = [a.seed]
        t = time.time()
        raw = os.path.join(out_dir, "06_kontext_raw.png")
        kontext_edit(a.comfy_url, a.image, prompt, raw, seed=seeds[0], steps=a.steps)
        timings["kontext_s"] = round(time.time() - t, 2)
        got = oas.ocr_image(raw)
        read = " ".join(r["text"] for r in got)
        ocr_audit = {"read": read, "similarity": best_similarity([r["text"] for r in got], words_text),
                     "conf": round(max([r.get("conf", 0) for r in got] or [0]), 3), "seed": seeds[0]}
        if ocr_audit["similarity"] < 0.98:
            seeds.append(a.seed + 1)
            notes.append(f"OCR leu '{read}' (sim {ocr_audit['similarity']}) -> retry seed {seeds[-1]}.")
            t = time.time()
            kontext_edit(a.comfy_url, a.image, prompt, raw, seed=seeds[-1], steps=a.steps)
            timings["kontext_retry_s"] = round(time.time() - t, 2)
            got = oas.ocr_image(raw)
            read = " ".join(r["text"] for r in got)
            ocr_audit.update({"read": read, "similarity": best_similarity([r["text"] for r in got], words_text),
                              "conf": round(max([r.get("conf", 0) for r in got] or [0]), 3),
                              "seed": seeds[-1]})
        out = Image.open(raw).convert("RGB").resize((w, h), Image.LANCZOS)
        if alpha is not None:
            out.putalpha(alpha.resize(out.size))
        out.save(final_path)
        render_info = {"engine": "flux-kontext-gguf", "seeds": seeds, "prompt": prompt}
        if ocr_audit["similarity"] < 0.98:
            # Kontext copia o desenho das letras e troca/duplica caracteres. Se o
            # OCR nao confirmar a grafia, cai para o render tipografico validado
            # (fundo LaMa + Pillow) em vez de entregar texto errado.
            notes.append(f"Kontext nao acertou a grafia (sim {ocr_audit['similarity']}); "
                         "fallback para art_phrase (LaMa + Pillow).")
            f_mask = build_mask_refined(rgb_plate, polys, 9)
            f_mask.save(mask_path)
            f_mask.save(clean_path + ".mask.png")
            t = time.time()
            inpaint(a.comfy_url, rgb_tmp, mask_path, clean_path, a.inpaint_model)
            inpaint_s = round(time.time() - t, 2)
            gate = oas.validate_clean(clean_path, polys, 8, original_path=a.image,
                                      original_texts=orig_texts, mask_path=mask_path)
            if gate.get("clean"):
                clean_base = Image.open(clean_path).convert("RGB")
                if alpha is not None:
                    clean_base = tp.from_plate(clean_base, alpha)
                tp.render_ui(clean_base, alpha, [words_text], [box], style, pre_path)
                render_info = render_styled_text(clean_base, alpha, words_text, box, style, final_path)
                render_info.update({"engine": "pillow-art-fallback", "kontext_seeds": seeds,
                                    "fallback_reason": "kontext-ocr-mismatch"})
                got = oas.ocr_image(final_path)
                read = " ".join(r["text"] for r in got)
                ocr_audit = {"read": read,
                             "similarity": best_similarity([r["text"] for r in got], words_text),
                             "conf": round(max([r.get("conf", 0) for r in got] or [0]), 3),
                             "kontext_read": ocr_audit.get("read"),
                             "kontext_similarity": ocr_audit.get("similarity")}
            else:
                notes.append("Fallback tambem reprovou no gate: textura fica para revisao manual.")
    else:
        # mascara-guia das letras PT-BR
        guide = Image.new("L", (w, h), 0)
        gd = ImageDraw.Draw(guide)
        font, lines = fit_text(gd, words_text, box[2] - box[0], box[3] - box[1])
        yy = (h - len(lines) * line_px(font) * 1.04) / 2
        for ln in lines:
            lw = gd.textlength(ln, font=font)
            gd.text(((w - lw) / 2, yy), ln, font=font, fill=255, anchor="lt")
            yy += line_px(font) * 1.04
        guide.save(text_mask_path)
        pre = clean_base.copy()
        tp.render_ui(pre, alpha, [words_text], [box], style, pre_path)
        if mode == "ui_clean":
            render_info = tp.render_ui(clean_base, alpha, [words_text], [box], style, final_path)
            render_info["engine"] = "pillow-ui"
        else:
            render_info = render_styled_text(clean_base, alpha, words_text, box, style, final_path)
            render_info["engine"] = "pillow-art"
        got = oas.ocr_image(final_path)
        read = " ".join(r["text"] for r in got)
        ocr_audit = {"read": read, "similarity": best_similarity([r["text"] for r in got], words_text),
                     "conf": round(max([r.get("conf", 0) for r in got] or [0]), 3)}

    cs.free_vram(a.comfy_url)
    gpu_after = comfy_stats(a.comfy_url)

    grid = comparison_grid([
        (style_ref, "01 original"),
        (mask_path, "02 mascara"),
        (clean_path, "03 fundo limpo" if os.path.exists(clean_path) else "03 (n/a)"),
        (final_path, "06 final"),
    ], os.path.join(out_dir, "07_comparison_grid.png"))

    report = {
        "ok": True,
        "status": "success" if (ocr_audit.get("similarity") or 0) >= 0.95 else "needs_review",
        "image": a.image,
        "text": words_text,
        "mode_requested": a.mode,
        "mode_used": mode,
        "inpaint_model": a.inpaint_model,
        "classification": cls_metrics,
        "ocr_via": ocr_via,
        "source_match": sel_mode,
        "ocr_blocks": [{"text": r["text"], "conf": round(r.get("conf", 0), 3)} for r in recs],
        "translated_blocks": [{"text": r["text"], "conf": round(r.get("conf", 0), 3)} for r in target_recs],
        "gate": {k: v for k, v in (gate or {}).items() if k != "ignored"},
        "gate_ignored": (gate or {}).get("ignored", []),
        "style": {k: v for k, v in style.items() if not k.startswith("_")},
        "render": render_info,
        "ocr_audit": ocr_audit,
        "timings_s": {**timings, "inpaint_s": inpaint_s, "total_s": round(time.time() - t_start, 1)},
        "gpu": {"before": gpu_before, "after": gpu_after, "device": srv.get("gpu")},
        "inventory": inv,
        "notes": notes,
        "errors": errors,
        "files": {
            "style_ref": style_ref,
            "mask": mask_path,
            "clean_bg": clean_path,
            "text_mask": text_mask_path,
            "pre_composite": pre_path,
            "final": final_path,
            "grid": grid,
        },
        "out_dir": out_dir,
    }
    with open(os.path.join(out_dir, "report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))
    if srv.get("started_by_us") and not a.keep_server:
        report["server_stop"] = cs.stop_server(srv.get("pid"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
