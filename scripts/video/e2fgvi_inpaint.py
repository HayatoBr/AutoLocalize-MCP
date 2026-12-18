#!/usr/bin/env python3
"""Roda o E2FGVI-HQ (CVPR 2022) sobre uma pasta de frames + máscaras e grava PNGs.

Diferença para o `test.py` oficial: não abre janela matplotlib e grava um PNG por
frame, para o pipeline juntar depois. O modelo é temporal, então precisa da
sequência inteira (ou de uma janela longa), não de recortes soltos.

Uso:
  py -3 scripts/video/e2fgvi_inpaint.py \
      --frames temp/e2/in/frames --masks temp/e2/in/masks \
      --out temp/e2/out --ckpt tools/e2fgvi/release_model/E2FGVI-HQ-CVPR22.pth \
      --neighbor-stride 5 --num-ref 6 --step 10
"""
import argparse
import os
import sys
import time

import cv2
import numpy as np
import torch
from PIL import Image
from torchvision import transforms

RAIZ = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
E2FGVI = os.path.join(RAIZ, "tools", "e2fgvi")
if E2FGVI not in sys.path:
    sys.path.insert(0, E2FGVI)


def carregar(pasta, resize=None):
    nomes = sorted(os.listdir(pasta))
    itens = []
    for nome in nomes:
        img = Image.open(os.path.join(pasta, nome)).convert("RGB")
        if resize:
            img = img.resize(resize, Image.BILINEAR)
        itens.append(img)
    return itens, nomes


def tensor(imgs):
    t = transforms.ToTensor()
    return torch.stack([t(i) for i in imgs])


def refs_por_frame(f, vizinhos, total, step, num_ref):
    if num_ref < 0:
        return [i for i in range(0, total, step) if i not in vizinhos]
    ini = max(0, f - step * (num_ref // 2))
    fim = min(total - 1, f + step * (num_ref // 2))
    saida = []
    for i in range(ini, fim + 1, step):
        if i not in vizinhos:
            saida.append(i)
            if len(saida) >= num_ref:
                break
    return saida


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--frames", required=True)
    ap.add_argument("--masks", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--ckpt", required=True)
    ap.add_argument("--neighbor-stride", type=int, default=5)
    ap.add_argument("--num-ref", type=int, default=6)
    ap.add_argument("--step", type=int, default=10)
    ap.add_argument("--dilate", type=int, default=3, help="px extras na máscara (além dos 2 do modelo)")
    args = ap.parse_args()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if device.type != "cuda":
        raise SystemExit("CUDA indisponível: o E2FGVI não roda em CPU neste fluxo")

    import importlib
    net = importlib.import_module("model.e2fgvi_hq")
    modelo = net.InpaintGenerator().to(device)
    modelo.load_state_dict(torch.load(args.ckpt, map_location=device))
    modelo.eval()
    print(f"modelo carregado: {args.ckpt}", flush=True)

    frames, nomes = carregar(args.frames)
    largura, altura = frames[0].size
    mascaras, nomes_m = carregar(args.masks, (largura, altura))
    if len(mascaras) != len(frames):
        raise SystemExit(f"máscaras {len(mascaras)} != frames {len(frames)}")

    binarias = []
    for m in mascaras:
        a = (np.array(m.convert("L")) > 0).astype(np.uint8) * 255
        if args.dilate:
            k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (args.dilate * 2 + 1, args.dilate * 2 + 1))
            a = cv2.dilate(a, k)
        binarias.append(np.expand_dims((a > 0).astype(np.uint8), 2))

    # fica na CPU: mandar o vídeo inteiro para a GPU estoura os 8 GB e o driver
    # passa a paginar (3-4x mais lento). Só a janela atual vai para a placa.
    imgs = tensor(frames).unsqueeze(0) * 2 - 1
    msks = tensor([Image.fromarray(b[:, :, 0] * 255) for b in binarias]).unsqueeze(0)
    base = [np.array(f).astype(np.uint8) for f in frames]
    total = len(frames)
    saida = [None] * total

    mod_h, mod_w = 60, 108
    pad_h = (mod_h - altura % mod_h) % mod_h
    pad_w = (mod_w - largura % mod_w) % mod_w
    os.makedirs(args.out, exist_ok=True)
    t0 = time.time()

    for n, f in enumerate(range(0, total, args.neighbor_stride), 1):
        vizinhos = list(range(max(0, f - args.neighbor_stride),
                              min(total, f + args.neighbor_stride + 1)))
        refs = refs_por_frame(f, vizinhos, total, args.step, args.num_ref)
        idxs = vizinhos + refs
        sel_i = imgs[:1, idxs].to(device)
        sel_m = msks[:1, idxs].to(device)
        with torch.no_grad():
            entrada = sel_i * (1 - sel_m)
            entrada = torch.cat([entrada, torch.flip(entrada, [3])], 3)[:, :, :, :altura + pad_h, :]
            entrada = torch.cat([entrada, torch.flip(entrada, [4])], 4)[:, :, :, :, :largura + pad_w]
            pred, _ = modelo(entrada, len(vizinhos))
            pred = (pred[:, :, :altura, :largura] + 1) / 2
            pred = pred.cpu().permute(0, 2, 3, 1).numpy() * 255
        for i, idx in enumerate(vizinhos):
            img = pred[i].astype(np.uint8) * binarias[idx] + base[idx] * (1 - binarias[idx])
            if saida[idx] is None:
                saida[idx] = img.astype(np.float32)
            else:
                saida[idx] = saida[idx] * 0.5 + img.astype(np.float32) * 0.5
        if n % 10 == 0 or f + args.neighbor_stride >= total:
            print(f"{n} janelas · frame {f}/{total} · {time.time() - t0:.1f}s", flush=True)

    for i, nome in enumerate(nomes):
        bgr = cv2.cvtColor(np.clip(saida[i], 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
        cv2.imwrite(os.path.join(args.out, os.path.splitext(nome)[0] + ".png"), bgr)
    print(f"ok · {total} frames · {time.time() - t0:.1f}s", flush=True)


if __name__ == "__main__":
    main()
