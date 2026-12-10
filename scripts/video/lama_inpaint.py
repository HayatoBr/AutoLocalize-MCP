#!/usr/bin/env python3
"""Inpainting LaMa (TorchScript) frame a frame, sem servidor do ComfyUI.

O `big-lama.pt` é um TorchScript que recebe `(imagem 0..1, máscara 0/1)` com
`1` no buraco e devolve a imagem reconstruída. Roda em lote na GPU e é ordens de
grandeza mais rápido que o ProPainter para uma faixa de legenda. Vários
segmentos vão numa execução só (`--jobs`), para carregar o modelo uma vez.

Uso:
    python scripts/video/lama_inpaint.py --frames <dir> --masks <dir> --output <dir>
    python scripts/video/lama_inpaint.py --jobs jobs.json
    python scripts/video/lama_inpaint.py --check
"""
import argparse
import json
import os
import sys
import time


def pad8(img):
    """LaMa exige altura/largura múltiplas de 8; preenche com reflexo."""
    import cv2
    h, w = img.shape[:2]
    ph, pw = (-h) % 8, (-w) % 8
    if ph or pw:
        img = cv2.copyMakeBorder(img, 0, ph, 0, pw, cv2.BORDER_REFLECT_101)
    return img, (h, w)


def processar(modelo, frames, masks, output, device="cuda", batch=4, dilate=3):
    """Roda o LaMa em todos os PNG de `frames` e grava em `output`."""
    import cv2
    import numpy as np
    import torch

    nomes = sorted(f for f in os.listdir(frames) if f.lower().endswith(".png"))
    if not nomes:
        raise SystemExit(f"nenhum PNG em {frames}")
    os.makedirs(output, exist_ok=True)
    kernel = np.ones((max(1, dilate), max(1, dilate)), np.uint8)
    lote_tam = max(1, int(batch))
    inicio = time.time()
    for i in range(0, len(nomes), lote_tam):
        lote = nomes[i:i + lote_tam]
        imgs, mascaras, formas = [], [], []
        for nome in lote:
            img = cv2.imread(os.path.join(frames, nome))
            mascara = cv2.imread(os.path.join(masks, nome), cv2.IMREAD_GRAYSCALE)
            if img is None or mascara is None:
                raise SystemExit(f"frame ou máscara ausente: {nome}")
            if dilate > 1:
                mascara = cv2.dilate(mascara, kernel)
            img, forma = pad8(img)
            mascara, _ = pad8(mascara)
            imgs.append(img)
            mascaras.append(mascara)
            formas.append(forma)
        tensor = torch.from_numpy(np.stack([cv2.cvtColor(x, cv2.COLOR_BGR2RGB) for x in imgs])
                                  ).float().div(255).permute(0, 3, 1, 2).to(device)
        mt = torch.from_numpy(np.stack([(x > 127).astype(np.float32) for x in mascaras])
                              ).unsqueeze(1).to(device)
        with torch.no_grad():
            saida = modelo(tensor, mt)
        saida = saida.clamp(0, 1).mul(255).byte().permute(0, 2, 3, 1).cpu().numpy()
        for j, nome in enumerate(lote):
            h, w = formas[j]
            cv2.imwrite(os.path.join(output, nome),
                        cv2.cvtColor(saida[j], cv2.COLOR_RGB2BGR)[:h, :w])
    return {"frames": len(nomes), "seconds": round(time.time() - inicio, 1)}


def main(argv=None):
    ap = argparse.ArgumentParser(description="inpainting LaMa por frame")
    ap.add_argument("--frames", help="pasta dos recortes (PNG)")
    ap.add_argument("--masks", help="pasta das máscaras (PNG, branco = buraco)")
    ap.add_argument("--output", help="pasta de saída")
    ap.add_argument("--jobs", help="JSON com [{frames, masks, output}, ...]")
    ap.add_argument("--model", default=r"C:\ComfyUI\models\inpaint\big-lama.pt")
    ap.add_argument("--device", default="cuda")
    ap.add_argument("--batch", type=int, default=4)
    ap.add_argument("--dilate", type=int, default=3)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)

    import torch

    if a.device.startswith("cuda") and not torch.cuda.is_available():
        raise SystemExit("CUDA indisponível: LaMa em CPU não é opção")
    if not os.path.exists(a.model):
        raise SystemExit(f"modelo LaMa não encontrado: {a.model}")
    modelo = torch.jit.load(a.model, map_location=a.device).eval()
    if a.check:
        print(json.dumps({"ok": True, "model": a.model, "device": a.device,
                          "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else ""}))
        return 0

    if a.jobs:
        with open(a.jobs, encoding="utf-8") as fh:
            jobs = json.load(fh)
    elif a.frames and a.masks and a.output:
        jobs = [{"frames": a.frames, "masks": a.masks, "output": a.output}]
    else:
        ap.error("use --jobs ou --frames/--masks/--output")

    inicio = time.time()
    total = 0
    for job in jobs:
        r = processar(modelo, job["frames"], job["masks"], job["output"],
                      device=a.device, batch=a.batch, dilate=a.dilate)
        total += r["frames"]
        print(f"segmento {job.get('index', '?')}: {r['frames']} frames · {r['seconds']}s", flush=True)
    print(json.dumps({"ok": True, "frames": total, "device": a.device, "model": a.model,
                      "seconds": round(time.time() - inicio, 1)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
