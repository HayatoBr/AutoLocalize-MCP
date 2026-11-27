#!/usr/bin/env python3
"""Garante modelos de inpaint + API do ComfyUI antes de lotes de textura.

Uso: <python> scripts/textures/setup_comfy_models.py [--comfy-dir C:\\ComfyUI] \
        [--url http://127.0.0.1:8188] [--check-only] [--start] [--stop] [--no-gpu]
Verifica:
  - C:\\ComfyUI\\models\\inpaint\\big-lama.pt (baixa do HF se faltar)
  - API do ComfyUI em COMFYUI_URL (reusa se ja estiver aberta; --start sobe
    com GPU via comfy_server e informa o pid para --stop)
Saida JSON no stdout: {"ok", "models", "api", "gpu", "hint"}.
"""
import argparse
import json
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)
import comfy_server as cs  # noqa: E402

DEFAULT_COMFY_DIR = cs.COMFY_DIR
DEFAULT_URL = cs.COMFY_URL
# Release oficial do IOPaint/lama-cleaner (TorchScript, ~196 MB). O repo HF
# antigo (angaoo/bigli) sumiu e devolvia 404/401.
LAMA_URL = "https://github.com/Sanster/models/releases/download/add_big_lama/big-lama.pt"
LAMA_SIZE_HINT = 300 * 1024 * 1024


def log(msg):
    print(msg, flush=True, file=sys.stderr)


def ensure_file(dest, url, min_bytes=10 * 1024 * 1024):
    if os.path.exists(dest) and os.path.getsize(dest) >= min_bytes:
        return {"path": dest, "downloaded": False, "bytes": os.path.getsize(dest)}
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    log(f"Baixando {os.path.basename(dest)} (~{LAMA_SIZE_HINT // 1024 // 1024}MB) de {url} ...")
    if "huggingface.co" in url:
        try:
            from huggingface_hub import hf_hub_download  # type: ignore
            repo = url.split("huggingface.co/", 1)[1].split("/resolve/", 1)[0]
            p = hf_hub_download(repo_id=repo, filename=os.path.basename(dest),
                                local_dir=os.path.dirname(dest))
            if os.path.abspath(p) != os.path.abspath(dest):
                import shutil
                shutil.copyfile(p, dest)
            log("Download concluido via huggingface_hub.")
            return {"path": dest, "downloaded": True, "bytes": os.path.getsize(dest)}
        except ImportError:
            log("huggingface_hub ausente — usando download direto (sem resume).")
        except Exception as e:
            log(f"huggingface_hub falhou ({str(e)[:120]}), tentando direto...")

    import urllib.request

    def _report(blocks, bs, total):
        done = blocks * bs
        pct = f"{100.0 * done / total:.1f}%" if total > 0 else f"{done // 1024 // 1024}MB"
        print(f"\r  ... {pct}", end="", flush=True, file=sys.stderr)

    try:
        urllib.request.urlretrieve(url, dest, reporthook=_report)
        print(file=sys.stderr)
    except Exception as e:
        raise RuntimeError(f"Download falhou: {e}. Baixe manualmente de {url} para {dest}.")
    if os.path.getsize(dest) < min_bytes:
        raise RuntimeError(f"Arquivo baixado muito pequeno ({os.path.getsize(dest)}B) — download incompleto.")
    return {"path": dest, "downloaded": True, "bytes": os.path.getsize(dest)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--comfy-dir", default=DEFAULT_COMFY_DIR)
    ap.add_argument("--url", default=DEFAULT_URL)
    ap.add_argument("--check-only", action="store_true")
    ap.add_argument("--start", action="store_true")
    ap.add_argument("--stop", action="store_true")
    ap.add_argument("--pid", type=int, default=0)
    ap.add_argument("--no-gpu", action="store_true")
    a = ap.parse_args()

    if a.stop:
        print(json.dumps(cs.stop_server(a.pid or None), ensure_ascii=False))
        return 0

    lama_path = os.path.join(a.comfy_dir, "models", "inpaint", "big-lama.pt")
    models = {}
    ok = True
    if a.check_only:
        exists = os.path.exists(lama_path)
        models["big-lama"] = {"path": lama_path, "exists": exists}
        if not exists:
            ok = False
    else:
        try:
            models["big-lama"] = {"ok": True, **ensure_file(lama_path, LAMA_URL)}
        except Exception as e:
            models["big-lama"] = {"ok": False, "path": lama_path, "error": str(e)[:300]}
            ok = False

    api = cs.probe(a.url)
    started = None
    if a.start and not api.get("reachable"):
        started = cs.start_server(a.comfy_dir, a.url, gpu=not a.no_gpu)
        api = cs.probe(a.url) if started.get("ok") else api
    if not api.get("reachable"):
        ok = False

    result = {"ok": ok and all(m.get("ok", m.get("exists", False)) for m in models.values()),
              "models": models, "api": api, "gpu": cs.gpu_info(),
              "comfy_dir": a.comfy_dir, "url": a.url,
              "entry": cs.find_entry(a.comfy_dir), "python": cs.find_python(a.comfy_dir),
              "launch": cs.build_launch_cmd(a.comfy_dir, a.url, not a.no_gpu)}
    if started:
        result["started"] = started
    if not result["ok"]:
        result["hint"] = ("Modelos: rode sem --check-only para auto-download. "
                          "API: use --start (sobe com GPU e devolve pid) ou inicie o ComfyUI manualmente. "
                          "O pipeline sobe/derruba o ComfyUI sozinho a cada chamada.")
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 2


if __name__ == "__main__":
    sys.exit(main())
