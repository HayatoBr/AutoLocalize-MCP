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
    saida = os.path.join(pasta, "%06d.png")
    try:  # ffmpeg >= 5.1: -fps_mode; o 9.x já removeu -vsync
        run([ffmpeg, "-y", "-i", origem, "-fps_mode", "passthrough", saida], timeout=7200)
    except RuntimeError:
        run([ffmpeg, "-y", "-i", origem, "-vsync", "0", saida], timeout=7200)
    run([ffmpeg, "-y", "-i", origem, "-vn", "-acodec", "copy" if origem.lower().endswith(".mp4") else "aac",
         audio], timeout=3600)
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


def ocr_frames(pasta, frames, roi_ratio, step, lang="ch", progress=None,
               min_conf=OCR_MIN_CONF):
    """PaddleOCR na faixa inferior; devolve detecções cruas por frame.

    A faixa é reduzida para `largura_ocr` antes do OCR (CPU sem GPU: 1920 px
    custa ~13 s/frame, 960 px custa ~4,7 s com o mesmo texto). As coordenadas
    voltam à escala do frame original. `min_conf` é baixo de propósito: no
    fade-in/fade-out a legenda fica translúcida e o OCR devolve 0,35–0,5, não
    0,9 — cortar em 0,5 perdia os primeiros/últimos frames da fala.
    """
    from PIL import Image
    import numpy as np
    ocr = build_ocr(lang, min_conf)
    largura_ocr = int(os.environ.get("AUTOLOCALIZE_OCR_WIDTH", "1280") or 1280)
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
            escala = 1.0
            if largura_ocr and recorte.width > largura_ocr:
                escala = largura_ocr / float(recorte.width)
                recorte = recorte.resize((largura_ocr, max(1, round(recorte.height * escala))),
                                        Image.LANCZOS)
            res = run_ocr(ocr, np.array(recorte))
        for linha in ocr_lines(res):
            texto, conf = linha["text"], linha["conf"]
            if not texto or conf < float(min_conf):
                continue
            xs = [p[0] / escala for p in linha["poly"]]
            ys = [p[1] / escala + topo for p in linha["poly"]]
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
    saida = entrada.name + ".map.json"
    script = os.path.join(ROOT, "scripts", "unity-translate.py")
    traducoes = {}
    if os.path.exists(script):
        # `unity-translate.py` escreve um mapa {origem: tradução} (`--map`) e filtra
        # por `--types`; `--types ""` aceita os registros de vídeo (sem `type`).
        run([sys.executable, script, entrada.name, "--map", saida, "--source-lang", lang,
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


def prepare_segments(work_dir, frames_dir, frames, blocos, pad=SEGMENT_PAD, margin=16,
                     dilate=MASK_DILATE, min_height=220):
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
        for i, nome in enumerate(nomes):
            with Image.open(os.path.join(frames_dir, nome)) as img:
                img.crop((x, y, x + w, y + h)).save(os.path.join(frames_seg, f"{i:04d}.png"))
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


def inpaint_segment(propainter_dir, seg, subvideo=30, neighbor=6, ref_stride=15, fps=24):
    """Prefill + ProPainter só no recorte do segmento (FP16, escala nativa)."""
    entrada = prefill_segment(seg)
    limpos = inpaint(propainter_dir, entrada, seg["masks_dir"],
                     os.path.join(seg["dir"], "clean"), subvideo=subvideo, fp16=True,
                     neighbor=neighbor, ref_stride=ref_stride, fps=fps, resize=1.0)
    return limpos, 1.0


def stitch_segment(frames_dir, seg, limpos_dir, final_dir, feather=4, ghost_blur=6):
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
    """Queima o `.ass` nos frames limpos e remuxa o áudio original."""
    cmd = [ffmpeg, "-y", "-framerate", str(fps),
           "-i", os.path.join(frames_dir, "%06d.png")]
    if audio and os.path.exists(audio):
        cmd += ["-i", audio]
    cmd += ["-vf", f"ass='{ass_filter_path(ass_path)}'", "-c:v", "libx264", "-crf", "16", "-preset", "medium",
            "-pix_fmt", "yuv420p"]
    if audio and os.path.exists(audio):
        cmd += ["-c:a", "aac", "-b:a", "192k", "-shortest"]
    cmd.append(destino)
    run(cmd, timeout=24 * 3600)
    return destino


# --------------------------------------------------------------------------- #
# Orquestração
# --------------------------------------------------------------------------- #
def pipeline(video, slug, roi_ratio=0.35, subvideo=30, font_size=None,
             dry_run=False, ocr_step=1, lang="ch", work_root=None,
             inpaint_engine="lama", lama_model=None):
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
        blocos = group_detections(merge_frame_detections(deteccoes))
        # Um único frame amostrado é 1/(fps/step) de segundo: legenda real aparece
        # em pelo menos dois; o resto é ruído de OCR ("Y", "2") que só sujaria a máscara.
        blocos = [b for b in blocos if int(b.get("frames") or 0) > 1]
        blocos = merge_split_blocks(blocos)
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

        progress.stage(STEPS[3], model="ProPainter (FP16, CUDA)", total=len(frames))
        segmentos = prepare_segments(trabalho, frames_dir, frames, blocos)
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
                limpos, resize = inpaint_segment(prog, seg, subvideo=subvideo, fps=info["fps"])
            stitch_segment(frames_dir, seg, limpos, final_dir,
                           ghost_blur=6 if inpaint_engine == "propainter" else 0)
            segundos = round(time.time() - inicio, 1)
            relatorio_inpaint["segments"].append({
                "index": seg["index"], "start_frame": seg["start"], "end_frame": seg["end"],
                "frames": len(seg["frames"]), "roi": seg["box"], "resize": resize,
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
        with open(ass_path, "w", encoding="utf-8") as fh:
            fh.write(build_ass(cues, info["width"], info["height"], font_size))
        saida_dir = os.path.join(base, "04_textures", "videos")
        os.makedirs(saida_dir, exist_ok=True)
        destino = os.path.join(saida_dir,
                               f"{stem}_PTBR{'.mp4' if extensao in SAIDA_MP4 else extensao}")
        render(ffmpeg, final_dir if os.path.isdir(final_dir) else frames_dir,
               audio, ass_path, destino, info["fps"])
        if extensao == ".bik":
            rad = find_radvideo()
            if rad:
                bik = os.path.join(saida_dir, f"{stem}_PTBR.bik")
                run([rad, destino, bik, "/q"], timeout=24 * 3600, check=False)
                if os.path.exists(bik):
                    destino = bik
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
    return {"ok": True, "checks": 9, "blocks": len(blocos)}


def main(argv=None):
    ap = argparse.ArgumentParser(description="remove legenda queimada e queima PT-BR")
    ap.add_argument("--video")
    ap.add_argument("--slug", default="")
    ap.add_argument("--roi-ratio", type=float, default=0.35,
                    help="faixa inferior do OCR (0.30–0.35 cobre a legenda)")
    ap.add_argument("--subvideo-length", type=int, default=30)
    ap.add_argument("--font-size", type=int, default=0)
    ap.add_argument("--ocr-step", type=int, default=1)
    ap.add_argument("--lang", default="ch")
    ap.add_argument("--inpaint-engine", choices=("lama", "propainter"), default="lama")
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
                 lama_model=a.lama_model or None)
    print(json.dumps(r, ensure_ascii=False, indent=1))
    return 0 if r.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
