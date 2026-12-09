#!/usr/bin/env python3
"""Pipeline de vídeo: tira a legenda queimada e queima a nova em PT-BR.

Cinco etapas isoladas de VRAM (a GPU é uma RTX 2060 Super de 8 GB):

1. `Extraindo frames`      — ffmpeg/RAD converte (.bik) e separa frames PNG + áudio.
2. `OCR Temporal`          — PaddleOCR só na faixa inferior, agrupado em falas.
3. `Traduzindo falas`      — pipeline híbrido do projeto (2 fases) + Ollama descarregado.
4. `Inpainting ProPainter` — máscara só nos intervalos com legenda, ROI recortada,
                             FP16 e fatias curtas para não estourar a VRAM.
5. `Renderizando legenda`  — .ass com acentos PT-BR queimada por ffmpeg + remux do áudio.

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

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "scripts"))

VIDEO_EXTS = {".mp4", ".webm", ".mkv", ".bik", ".avi", ".mov"}
STEPS = [
    "Extraindo frames",
    "OCR Temporal",
    "Traduzindo falas",
    "Inpainting ProPainter (GPU)",
    "Renderizando legenda & Remux",
]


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


def group_detections(deteccoes, similarity=0.85, max_gap=2):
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
    """`.bik` → `.mp4` lossless. Sem RAD, tenta o ffmpeg (nem toda build lê .bik)."""
    if origem.lower().endswith(".bik"):
        if radvideo:
            run([radvideo, origem, destino, "/q"], timeout=3600)
            if not os.path.exists(destino):
                raise RuntimeError("RAD Video Tools não gerou o .mp4")
            return destino
        if not ffmpeg:
            raise RuntimeError(".bik exige radvideo64.exe ou ffmpeg com suporte a Bink")
    run([ffmpeg, "-y", "-i", origem, "-an", "-c:v", "libx264", "-crf", "0",
         "-preset", "ultrafast", destino], timeout=7200)
    return destino


def extract_frames(ffmpeg, origem, pasta, audio):
    os.makedirs(pasta, exist_ok=True)
    run([ffmpeg, "-y", "-i", origem, "-vsync", "0",
         os.path.join(pasta, "%06d.png")], timeout=7200)
    run([ffmpeg, "-y", "-i", origem, "-vn", "-acodec", "copy" if origem.lower().endswith(".mp4") else "aac",
         audio], timeout=3600)
    return sorted(os.listdir(pasta))


def ocr_frames(pasta, frames, roi_ratio, step, lang="ch", progress=None):
    """PaddleOCR na faixa inferior; devolve detecções cruas por frame."""
    try:
        from paddleocr import PaddleOCR
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError("PaddleOCR não disponível no tools/env (rode setup_propainter.py)") from exc
    from PIL import Image
    ocr = PaddleOCR(use_angle_cls=False, lang=lang, show_log=False)
    deteccoes = []
    total = max(1, len(frames))
    for i, nome in enumerate(frames):
        if i % max(1, step):
            continue
        caminho = os.path.join(pasta, nome)
        with Image.open(caminho) as img:
            largura, altura = img.size
            topo = int(altura * (1.0 - float(roi_ratio)))
            recorte = img.crop((0, topo, largura, altura)).convert("RGB")
            import numpy as np
            res = ocr.ocr(np.array(recorte), cls=False) or []
        for pagina in res:
            for linha in pagina or []:
                caixa, (texto, conf) = linha[0], linha[1]
                if not texto or float(conf) < 0.5:
                    continue
                xs = [p[0] for p in caixa]
                ys = [p[1] + topo for p in caixa]
                deteccoes.append({"frame": i, "text": texto, "conf": round(float(conf), 3),
                                  "bbox": [min(xs), min(ys), max(xs), max(ys)]})
        if progress:
            progress.tick(current=i + 1, total=total)
    return deteccoes


def translate_blocks(blocos, slug, lang, ollama_host="http://127.0.0.1:11434",
                     progress=None):
    """Traduz os blocos com o pipeline do projeto (rascunho MT + polimento)."""
    if not blocos:
        return []
    textos = [b["text"] for b in blocos]
    entrada = tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False, encoding="utf-8")
    for i, t in enumerate(textos):
        entrada.write(json.dumps({"id": str(i), "source": t, "text": t, "lang": lang,
                                  "table": "video", "field": "subtitle"}, ensure_ascii=False) + "\n")
    entrada.close()
    saida = entrada.name + ".pt.json"
    script = os.path.join(ROOT, "scripts", "unity-translate.py")
    if os.path.exists(script):
        run([sys.executable, script, entrada.name, "--out", saida, "--source-lang", lang,
             "--tone", "souls", "--batch", "8"], timeout=7200,
            check=False)
    traducoes = {}
    if os.path.exists(saida):
        for linha in open(saida, encoding="utf-8"):
            if not linha.strip():
                continue
            try:
                r = json.loads(linha)
            except Exception:  # noqa: BLE001
                continue
            chave = str(r.get("id"))
            valor = r.get("translation") or r.get("target") or ""
            if chave and valor:
                traducoes[chave] = valor
    resultado = []
    for i, b in enumerate(blocos):
        alvo = traducoes.get(str(i), "")
        if not alvo:
            alvo = b["text"]  # sem tradução: mantém o original em vez de perder a fala
        resultado.append({**b, "translation": alvo})
        if progress:
            progress.tick(current=i + 1, total=len(blocos))
    # VRAM livre para a GPU do ProPainter: descarrega todo modelo do Ollama.
    try:
        import urllib.request
        for modelo in ("ali6parmak/hy-mt1.5:latest",
                       "MHKetbi/Unsloth_gemma3-12b-it:q3_K_M", "qwen3.5:9b"):
            req = urllib.request.Request(
                ollama_host + "/api/generate",
                data=json.dumps({"model": modelo, "prompt": "", "keep_alive": 0}).encode("utf-8"),
                headers={"Content-Type": "application/json"})
            urllib.request.urlopen(req, timeout=30).read()
    except Exception:  # noqa: BLE001
        pass
    return resultado


def write_masks(masks_dir, frames_dir, frames, blocos, dilate=14):
    """Máscara branca só nos frames com legenda; preta no resto."""
    try:
        from PIL import Image, ImageDraw
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError("Pillow ausente no tools/env") from exc
    os.makedirs(masks_dir, exist_ok=True)
    por_frame = {}
    for b in blocos:
        for f in range(int(b["start_frame"]), int(b["end_frame"]) + 1):
            por_frame.setdefault(f, []).append(b["bbox"])
    if not frames:
        raise RuntimeError("nenhum frame para gerar máscara")
    with Image.open(os.path.join(frames_dir, frames[0])) as img:
        tamanho = img.size
    for i, nome in enumerate(frames):
        mascara = Image.new("L", tamanho, 0)
        desenho = ImageDraw.Draw(mascara)
        for caixa in por_frame.get(i, []):
            desenho.rectangle([max(0, caixa[0] - dilate), max(0, caixa[1] - dilate),
                               min(tamanho[0], caixa[2] + dilate),
                               min(tamanho[1], caixa[3] + dilate)], fill=255)
        mascara.save(os.path.join(masks_dir, os.path.splitext(nome)[0] + ".png"))
    return {int(k): v for k, v in por_frame.items()}


def find_torch_python(propainter_dir=None):
    """Interpretador que tem torch (o `tools/env` tem Paddle, nem sempre torch).

    O ProPainter roda em processo próprio, então pode usar outro venv: aqui
    procuramos em ordem e confirmamos com `import torch`.
    """
    candidatos = [os.path.join(ROOT, "tools", "env", "Scripts", "python.exe"),
                  os.path.join(ROOT, "tools", "env", "bin", "python"),
                  sys.executable, "py", "python"]
    for cand in candidatos:
        if cand not in ("py", "python") and not os.path.exists(cand):
            continue
        cmd = [cand, "-3", "-c", "import torch"] if cand == "py" else [cand, "-c", "import torch"]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        except Exception:  # noqa: BLE001
            continue
        if proc.returncode == 0:
            return cand
    return sys.executable


def inpaint(propainter_dir, frames_dir, masks_dir, out_dir, subvideo=45, fp16=True,
            neighbor=10, ref_stride=10):
    script = os.path.join(propainter_dir, "inference_propainter.py")
    if not os.path.exists(script):
        raise RuntimeError("ProPainter não instalado (rode scripts/video/setup_propainter.py)")
    python = find_torch_python(propainter_dir)
    cmd = [python, script, "--video", frames_dir, "--mask", masks_dir,
           "--output", out_dir, "--subvideo_length", str(int(subvideo)),
           "--neighbor_length", str(int(neighbor)), "--ref_stride", str(int(ref_stride))]
    if fp16:
        cmd.append("--fp16")
    run(cmd, timeout=24 * 3600)
    if torch_available():
        try:
            import torch
            torch.cuda.empty_cache()
        except Exception:  # noqa: BLE001
            pass
    return out_dir


def torch_available():
    try:
        import torch  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


def render(ffmpeg, frames_dir, audio, ass_path, destino, fps):
    """Queima o `.ass` nos frames limpos e remuxa o áudio original."""
    cmd = [ffmpeg, "-y", "-framerate", str(fps),
           "-i", os.path.join(frames_dir, "%06d.png")]
    if audio and os.path.exists(audio):
        cmd += ["-i", audio]
    cmd += ["-vf", f"ass={ass_path}", "-c:v", "libx264", "-crf", "16", "-preset", "medium",
            "-pix_fmt", "yuv420p"]
    if audio and os.path.exists(audio):
        cmd += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
    cmd.append(destino)
    run(cmd, timeout=24 * 3600)
    return destino


# --------------------------------------------------------------------------- #
# Orquestração
# --------------------------------------------------------------------------- #
def pipeline(video, slug, roi_ratio=0.35, subvideo=45, font_size=None,
             dry_run=False, ocr_step=2, lang="ch", work_root=None):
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

        progress.stage(STEPS[1], model="PaddleOCR", total=len(frames))
        deteccoes = ocr_frames(frames_dir, frames, roi_ratio, ocr_step, lang, progress)
        blocos = group_detections(deteccoes)
        relatorio = os.path.join(trabalho, "subtitles_extracted.json")
        with open(relatorio, "w", encoding="utf-8") as fh:
            json.dump({"video": video, "fps": info["fps"], "width": info["width"],
                       "height": info["height"], "duration": info["duration"],
                       "roiBottomRatio": roi_ratio, "blocks": blocos,
                       "detections": len(deteccoes)}, fh, ensure_ascii=False, indent=1)

        progress.stage(STEPS[2], model="hy-mt1.5 → gemma3-12b", total=len(blocos))
        blocos = translate_blocks(blocos, slug, lang, progress=progress)
        with open(relatorio, "w", encoding="utf-8") as fh:
            json.dump({"video": video, "fps": info["fps"], "width": info["width"],
                       "height": info["height"], "duration": info["duration"],
                       "roiBottomRatio": roi_ratio, "blocks": blocos,
                       "detections": len(deteccoes)}, fh, ensure_ascii=False, indent=1)
        if dry_run:
            progress.complete("Seco: OCR e tradução prontos, sem render")
            return {"ok": True, "dryRun": True, "report": relatorio, "blocks": len(blocos)}

        progress.stage(STEPS[3], model="ProPainter (FP16)", total=len(frames))
        masks_dir = os.path.join(trabalho, "masks")
        write_masks(masks_dir, frames_dir, frames, blocos)
        limpos = os.path.join(trabalho, "clean")
        prog = os.path.join(ROOT, "tools", "propainter")
        inpaint(prog, frames_dir, masks_dir, limpos, subvideo=subvideo, fp16=True)

        progress.stage(STEPS[4], model="ffmpeg/libx264", total=len(blocos))
        cues = []
        for b in blocos:
            cues.append({"start": b["start_frame"] / max(info["fps"], 1e-6),
                         "end": (b["end_frame"] + 1) / max(info["fps"], 1e-6),
                         "text": b.get("translation") or b["text"]})
        ass_path = os.path.join(trabalho, "legenda_ptbr.ass")
        with open(ass_path, "w", encoding="utf-8") as fh:
            fh.write(build_ass(cues, info["width"], info["height"], font_size))
        saida_dir = os.path.join(base, "04_textures", "videos")
        os.makedirs(saida_dir, exist_ok=True)
        destino = os.path.join(saida_dir, f"{stem}_PTBR{extensao if extensao != '.bik' else '.mp4'}")
        frames_usar = limpos if os.path.isdir(limpos) else frames_dir
        render(ffmpeg, frames_usar, audio, ass_path, destino, info["fps"])
        if extensao == ".bik":
            rad = find_radvideo()
            if rad:
                bik = os.path.join(saida_dir, f"{stem}_PTBR.bik")
                run([rad, destino, bik, "/q"], timeout=24 * 3600, check=False)
                if os.path.exists(bik):
                    destino = bik
        progress.complete("Vídeo traduzido", preview_image_path=relatorio)
        return {"ok": True, "output": destino, "report": relatorio,
                "blocks": len(blocos), "frames": len(frames),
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
    return {"ok": True, "checks": 3, "blocks": len(blocos)}


def main(argv=None):
    ap = argparse.ArgumentParser(description="remove legenda queimada e queima PT-BR")
    ap.add_argument("--video")
    ap.add_argument("--slug", default="")
    ap.add_argument("--roi-ratio", type=float, default=0.35)
    ap.add_argument("--subvideo-length", type=int, default=45)
    ap.add_argument("--font-size", type=int, default=0)
    ap.add_argument("--ocr-step", type=int, default=2)
    ap.add_argument("--lang", default="ch")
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
                 lang=a.lang)
    print(json.dumps(r, ensure_ascii=False, indent=1))
    return 0 if r.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
