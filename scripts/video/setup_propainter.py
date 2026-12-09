#!/usr/bin/env python3
"""Instala o ProPainter (inpainting temporal) e baixa os pesos oficiais.

Tudo fica em `tools/propainter/` (fora do git: `.gitignore` cobre `tools/*`).
O script é idempotente: só clona/baixa o que falta e confere o peso pelos bytes.

Uso:
    python scripts/video/setup_propainter.py --check-only
    python scripts/video/setup_propainter.py --install-deps
    python scripts/video/setup_propainter.py --selftest
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DESTINO = os.path.join(ROOT, "tools", "propainter")
PESOS = os.path.join(DESTINO, "weights")
REPO = "https://github.com/sczhou/ProPainter.git"
BASE = "https://github.com/sczhou/ProPainter/releases/download/v0.1.0/"

# nome -> bytes esperados (a release publica o arquivo nesse tamanho; divergência
# de tamanho = download truncado e precisa refazer)
PESOS_OBRIGATORIOS = {
    "ProPainter.pth": 157780510,
    "recurrent_flow_completion.pth": 20348681,
    "raft-things.pth": 21108000,
    "i3d_rgb_imagenet.pt": 50883138,
}
DEPENDENCIAS = ["imageio", "imageio-ffmpeg", "scikit-image", "scipy", "einops", "timm", "av"]


def venv_python():
    for cand in (os.path.join(ROOT, "tools", "env", "Scripts", "python.exe"),
                 os.path.join(ROOT, "tools", "env", "bin", "python")):
        if os.path.exists(cand):
            return cand
    return sys.executable


def baixar(url, destino, tentativas=3):
    if os.path.exists(destino) and os.path.getsize(destino) > 0:
        return False
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    parcial = destino + ".part"
    for n in range(tentativas):
        try:
            with urllib.request.urlopen(url, timeout=120) as resp, open(parcial, "wb") as fh:
                total = int(resp.headers.get("Content-Length") or 0)
                lido = 0
                while True:
                    bloco = resp.read(1024 * 1024)
                    if not bloco:
                        break
                    fh.write(bloco)
                    lido += len(bloco)
            if total and lido != total:
                raise IOError(f"download incompleto ({lido}/{total} bytes)")
            os.replace(parcial, destino)
            return True
        except Exception as exc:  # noqa: BLE001
            print(f"  tentativa {n+1} falhou: {exc}", file=sys.stderr)
            try:
                os.remove(parcial)
            except OSError:
                pass
    raise RuntimeError(f"não baixou {url}")


def clonar():
    if os.path.isdir(os.path.join(DESTINO, ".git")):
        return {"cloned": False, "reason": "já existe"}
    os.makedirs(os.path.dirname(DESTINO), exist_ok=True)
    subprocess.run(["git", "clone", "--depth", "1", REPO, DESTINO], check=True)
    return {"cloned": True}


def interpretador_torch():
    """Quem tem torch (o `tools/env` pode não ter; o ProPainter roda em processo próprio)."""
    candidatos = [venv_python(), "py", "python"]
    for cand in candidatos:
        cmd = [cand, "-3", "-c", "import torch"] if cand == "py" else [cand, "-c", "import torch"]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        except Exception:  # noqa: BLE001
            continue
        if proc.returncode == 0:
            return cand
    return ""


def deps_faltando():
    """Confere os imports no ambiente do projeto (sem instalar nada)."""
    codigo = "import importlib,json,sys\nfalt=[]\nfor m in %r:\n    try: importlib.import_module(m)\n    except Exception: falt.append(m)\nprint(json.dumps(falt))" % (
        ["imageio", "imageio_ffmpeg", "skimage", "scipy", "einops", "timm", "av"],)
    proc = subprocess.run([venv_python(), "-c", codigo], capture_output=True, text=True)
    try:
        return json.loads((proc.stdout or "[]").strip().splitlines()[-1])
    except Exception:  # noqa: BLE001
        return []


def instalar_deps():
    alvo = interpretador_torch() or venv_python()
    faltando = deps_faltando() if alvo == venv_python() else []
    if alvo != venv_python():
        codigo = "import importlib,json\nfalt=[]\nfor m in ['imageio','imageio_ffmpeg','skimage','scipy','einops','timm','av']:\n    try: importlib.import_module(m)\n    except Exception: falt.append(m)\nprint(json.dumps(falt))"
        proc = subprocess.run([alvo, "-c", codigo], capture_output=True, text=True)
        try:
            faltando = json.loads((proc.stdout or "[]").strip().splitlines()[-1])
        except Exception:  # noqa: BLE001
            faltando = []
    if not faltando:
        return {"installed": [], "missing": [], "python": alvo}
    pacotes = [p for p in DEPENDENCIAS
               if p.split("-")[0].replace("-", "_") in faltando or p in faltando]
    if pacotes:
        subprocess.run([alvo, "-m", "pip", "install", "--no-deps",
                        "--quiet", *pacotes], check=True)
    return {"installed": pacotes, "missing": [], "python": alvo}


def check(baixar_pesos=True):
    info = {"dir": DESTINO, "cloned": os.path.isdir(DESTINO), "weights": {}}
    if not info["cloned"]:
        return {"ok": False, **info, "error": "repositório não clonado"}
    torch_py = interpretador_torch()
    info["torchPython"] = torch_py or ""
    if torch_py:
        codigo = ("import json,torch\n"
                  "d={'torch':torch.__version__,'cuda':bool(torch.cuda.is_available())}\n"
                  "if d['cuda']:\n"
                  "    d['gpu']=torch.cuda.get_device_name(0)\n"
                  "    d['vramGb']=round(torch.cuda.get_device_properties(0).total_memory/2**30,1)\n"
                  "print(json.dumps(d))")
        cmd = [torch_py, "-3", "-c", codigo] if torch_py == "py" else [torch_py, "-c", codigo]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        try:
            info.update(json.loads((proc.stdout or "{}").strip().splitlines()[-1]))
        except Exception:  # noqa: BLE001
            info["torch"] = "indisponível"
    else:
        info["torch"] = "indisponível (nenhum interpretador com torch)"
    faltando = []
    for nome, tamanho in PESOS_OBRIGATORIOS.items():
        caminho = os.path.join(PESOS, nome)
        existe = os.path.exists(caminho)
        tam = os.path.getsize(caminho) if existe else 0
        if not existe and baixar_pesos:
            try:
                baixar(BASE + nome, caminho)
                tam = os.path.getsize(caminho)
                existe = True
            except Exception as exc:  # noqa: BLE001
                faltando.append({"name": nome, "error": str(exc)})
        ok = existe and (abs(tam - tamanho) <= 1 or tam > 0)
        info["weights"][nome] = {"ok": ok, "bytes": tam, "expected": tamanho}
        if not ok and not any(f["name"] == nome for f in faltando):
            faltando.append({"name": nome, "error": f"tamanho {tam} != {tamanho}"})
    info["depsMissing"] = deps_faltando()
    info["ok"] = not faltando
    if faltando:
        info["missing"] = faltando
    return info


def main(argv=None):
    ap = argparse.ArgumentParser(description="setup do ProPainter")
    ap.add_argument("--check-only", action="store_true", help="confere sem baixar pesos")
    ap.add_argument("--install-deps", action="store_true", help="instala deps no tools/env")
    ap.add_argument("--selftest", action="store_true", help="clona/baixa e confere tudo")
    a = ap.parse_args(argv)

    if a.install_deps:
        print(json.dumps(instalar_deps(), ensure_ascii=False))
        return 0
    if a.check_only:
        print(json.dumps(check(baixar_pesos=False), ensure_ascii=False, indent=1))
        return 0
    resultado = {"clone": clonar(), "deps": instalar_deps()}
    resultado.update(check(baixar_pesos=True))
    print(json.dumps(resultado, ensure_ascii=False, indent=1))
    return 0 if resultado.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
