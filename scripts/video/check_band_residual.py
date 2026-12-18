#!/usr/bin/env python3
"""Verificador automático da regra de zero resquício da tarja (`band`).

Varre os frames de transição e de fade (pontas do fade, começo/fim do bloco de
fala e vizinhos) com o detector de texto do PaddleOCR e acusa qualquer caixa de
texto original que não fique inteira dentro de uma tarja ativa naquele frame.
Fecha a regra fundamental sem depender de conferência visual.

Uso:
  python scripts/video/check_band_residual.py --work-dir <video_work> [--out relatorio.json]
  python scripts/video/check_band_residual.py --self-test
"""
import argparse
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import video_pipeline as vp  # noqa: E402


def load_work(work_dir):
    """Lê `subtitles_extracted.json` (cues com `block_start`/`block_end`/band)."""
    sub_path = os.path.join(work_dir, "subtitles_extracted.json")
    with open(sub_path, encoding="utf-8") as fh:
        sub = json.load(fh)
    cues = sub.get("cues") or []
    if not cues:
        rep_path = os.path.join(work_dir, "inpaint_report.json")
        if os.path.exists(rep_path):
            with open(rep_path, encoding="utf-8") as fh:
                rep = json.load(fh)
            for b, ci in zip(sub.get("blocks") or [], rep.get("cues_info") or []):
                cues.append({"start_frame": ci["start_frame"], "end_frame": ci["end_frame"],
                             "block_start": b["start_frame"], "block_end": b["end_frame"],
                             "band": {"x": ci["band"][0], "y": ci["band"][1],
                                      "w": ci["band"][2], "h": ci["band"][3]}})
    return sub, cues


def check_work_dir(work_dir, frames_dir=None, out=None, roi_ratio=None):
    """Confere o vídeo trabalhado; devolve o relatório e grava `out` se pedido."""
    sub, cues = load_work(work_dir)
    frames_dir = frames_dir or os.path.join(work_dir, "frames")
    nomes = sorted(f for f in os.listdir(frames_dir) if f.lower().endswith(".png"))
    width = int(sub.get("width") or 1920)
    height = int(sub.get("height") or 1080)
    ratio = float(roi_ratio if roi_ratio is not None else sub.get("roiBottomRatio", 0.35))
    frames = vp.transition_fade_frames(cues, len(nomes))
    cache_path = os.path.join(work_dir, vp.BAND_DETECT_CACHE_NAME)
    cache = vp.load_band_detect_cache(cache_path)
    scope = vp.band_detect_scope(sub.get("video") or "", width, height, ratio)
    stats = {"detectorCalls": 0, "cacheHits": 0}
    hits = vp.find_band_residuals(frames_dir, nomes, cues, width, height,
                                  frames=frames, roi_ratio=ratio,
                                  cache=cache, scope=scope, stats=stats)
    vp.save_band_detect_cache(cache_path, cache)
    relatorio = {
        "ok": not hits, "engine": "band",
        "rule": "zero resquício da legenda original fora da tarja",
        "detector": "PaddleOCR TextDetection",
        "scoreMin": vp.BAND_RESIDUAL_SCORE,
        "framesDir": frames_dir, "checked": len(frames), "frames": frames,
        "detectorCalls": stats["detectorCalls"], "cacheHits": stats["cacheHits"],
        "hits": hits,
    }
    if out:
        with open(out, "w", encoding="utf-8") as fh:
            json.dump(relatorio, fh, ensure_ascii=False, indent=1)
    return relatorio


def self_test():
    """Teste offline: seleção dos frames, contenção na tarja e detector real."""
    import numpy as np
    from PIL import Image, ImageDraw, ImageFilter, ImageFont

    checks = 0
    cues = [{"start_frame": 10, "end_frame": 20, "block_start": 12, "block_end": 18,
             "band": {"x": 0, "y": 0, "w": 10, "h": 10}},
            {"start_frame": 21, "end_frame": 30, "block_start": 21, "block_end": 30,
             "band": {"x": 0, "y": 0, "w": 10, "h": 10}}]
    assert vp.transition_fade_frames(cues, 40) == [9, 10, 11, 12, 18, 19, 20, 21, 30, 31], \
        vp.transition_fade_frames(cues, 40)
    assert vp.transition_fade_frames([], 100) == []
    checks += 1
    band = {"x": 100, "y": 900, "w": 400, "h": 80}
    assert vp.box_outside_bands([120, 910, 480, 960], [band]) is False
    assert vp.box_outside_bands([80, 910, 480, 960], [band]) is True
    assert vp.box_outside_bands([120, 910, 480, 960], []) is True
    checks += 1

    tmp = tempfile.mkdtemp(prefix="vpipe_resid_")
    try:
        frames_dir = os.path.join(tmp, "frames")
        os.makedirs(frames_dir)
        font_path = vp._band_font_path()
        font = ImageFont.truetype(font_path, 44) if font_path else ImageFont.load_default()
        rng = np.random.default_rng(7)
        base = rng.normal(150, 35, (1080 // 8, 1920 // 8, 3)).clip(60, 230).astype(np.uint8)
        fundo = Image.fromarray(base).resize((1920, 1080), Image.BICUBIC).filter(
            ImageFilter.GaussianBlur(18))

        def frame(texto, alpha):
            img = fundo.copy().convert("RGBA")
            layer = Image.new("RGBA", (1920, 1080), (0, 0, 0, 0))
            d = ImageDraw.Draw(layer)
            tw = d.textlength(texto, font=font)
            x, y = (1920 - tw) / 2, 900
            for dx, dy in [(-2, 0), (2, 0), (0, 2), (0, -2), (-1, 1), (1, 1)]:
                d.text((x + dx, y + dy), texto, font=font, fill=(20, 15, 10, int(210 * alpha)))
            d.text((x, y), texto, font=font, fill=(255, 255, 255, int(255 * alpha)))
            return Image.alpha_composite(img, layer).convert("RGB")

        nomes = ["0000.png", "0001.png", "0002.png", "0003.png", "0004.png"]
        fundo.save(os.path.join(frames_dir, nomes[0]))
        frame("One of the ten Divine Artifacts.", 1.0).save(os.path.join(frames_dir, nomes[1]))
        frame("One of the ten Divine Artifacts.", 1.0).save(os.path.join(frames_dir, nomes[2]))
        frame("One of the ten Divine Artifacts.", 0.35).save(os.path.join(frames_dir, nomes[3]))
        fundo.save(os.path.join(frames_dir, nomes[4]))
        synth = [
            {"start_frame": 1, "end_frame": 1, "block_start": 1, "block_end": 1,
             "band": {"x": 460, "y": 880, "w": 1000, "h": 100}},  # cobre o texto
            {"start_frame": 2, "end_frame": 3, "block_start": 2, "block_end": 3,
             "band": {"x": 40, "y": 880, "w": 120, "h": 100}},  # não cobre o texto
        ]
        frames = vp.transition_fade_frames(synth, 5)
        assert frames == [0, 1, 2, 3, 4], frames
        hits = vp.find_band_residuals(frames_dir, nomes, synth, 1920, 1080, frames=frames)
        assert all(h["frame"] != 0 and h["frame"] != 1 and h["frame"] != 4 for h in hits), hits
        assert {h["frame"] for h in hits} == {2, 3}, hits
        checks += 1
        # tempos reais: bloco .ass com folga nas duas pontas (0..4) -> run 1..3
        # (texto a 35% ainda faz parte do run; frames vazios 0 e 4 ficam fora)
        cache = {}
        stats = {"detectorCalls": 0, "cacheHits": 0}
        run = vp.detect_source_run(frames_dir, nomes, 0, 4, 1920, 1080,
                                   cache=cache, scope="selftest", stats=stats)
        assert run and run["start_frame"] == 1 and run["end_frame"] == 3, run
        assert run["bbox"][0] < 700 and run["bbox"][2] > 1200, run
        assert stats["detectorCalls"] == 1, stats
        checks += 1
        # reuso: segunda chamada sai do cache, sem rodar o detector de novo
        stats2 = {"detectorCalls": 0, "cacheHits": 0}
        run2 = vp.detect_source_run(frames_dir, nomes, 0, 4, 1920, 1080,
                                    cache=cache, scope="selftest", stats=stats2)
        assert run2 == run and stats2["detectorCalls"] == 0 and stats2["cacheHits"] >= 1, (run2, stats2)
        checks += 1
        return {"ok": True, "checks": checks, "hits": len(hits),
                "run": [run["start_frame"], run["end_frame"]],
                "cachedCalls": stats2["detectorCalls"], "cacheHits": stats2["cacheHits"]}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description="verifica texto original fora da tarja (band)")
    ap.add_argument("--work-dir", default="", help="pasta 04_textures/video_work/<stem>")
    ap.add_argument("--frames-dir", default="", help="pasta de PNGs (padrão: <work-dir>/frames)")
    ap.add_argument("--out", default="", help="grava o relatório JSON aqui")
    ap.add_argument("--roi-ratio", type=float, default=None)
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        print(json.dumps(self_test(), ensure_ascii=False))
        return 0
    if not a.work_dir:
        ap.error("--work-dir é obrigatório (ou use --self-test)")
    r = check_work_dir(a.work_dir, frames_dir=a.frames_dir or None, out=a.out or None,
                       roi_ratio=a.roi_ratio)
    print(json.dumps(r, ensure_ascii=False, indent=1))
    return 0 if r["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
