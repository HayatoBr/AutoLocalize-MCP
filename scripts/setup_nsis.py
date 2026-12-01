#!/usr/bin/env python3
"""Localiza (e instala, se preciso) o NSIS 3.x (`makensis`) para o instalador.

Ordem de busca, igual para Python e para o Node (`src/installer.js` consulta este
script em vez de repetir a lógica):

1. `MAKENSIS_PATH` (caminho do executável) ou `NSIS_DIR` (pasta da instalação);
2. `shutil.which("makensis")`;
3. instalações padrão do Windows (`Program Files (x86)\\NSIS`, `Program Files\\NSIS`);
4. instalação portátil dentro do repo em `tools/nsis/` (ignorada pelo git).

Se nada for encontrado e a instalação estiver liberada, tenta `winget install
--id NSIS.NSIS`; sem winget, baixa o pacote portátil oficial do SourceForge e
extrai em `tools/nsis/`.

Uso:
    py -3 scripts/setup_nsis.py                 # procura; instala se faltar
    py -3 scripts/setup_nsis.py --no-install    # só procura (exit 1 se faltar)
    py -3 scripts/setup_nsis.py --json          # relatório estruturado
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORTABLE_DIR = os.path.join(ROOT, "tools", "nsis")
PORTABLE_ZIP_URLS = [
    "https://sourceforge.net/projects/nsis/files/NSIS%203/3.10/nsis-3.10.zip/download",
    "https://downloads.sourceforge.net/project/nsis/NSIS%203/3.10/nsis-3.10.zip",
]
EXE_NAME = "makensis.exe" if os.name == "nt" else "makensis"

try:  # console do Windows em cp1252 estoura com acento no relatório
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # pragma: no cover
    pass


def _is_exe(path: str) -> bool:
    return bool(path) and os.path.isfile(path)


def _portable_candidates() -> list[str]:
    out = []
    if not os.path.isdir(PORTABLE_DIR):
        return out
    for dirpath, _dirnames, filenames in os.walk(PORTABLE_DIR):
        for name in filenames:
            if name.lower() == EXE_NAME.lower():
                out.append(os.path.join(dirpath, name))
    return out


def _env_candidates() -> list[str]:
    out = []
    direct = os.environ.get("MAKENSIS_PATH", "").strip('" ')
    if direct:
        out.append(direct)
        if os.path.isdir(direct):
            out.append(os.path.join(direct, EXE_NAME))
    nsdir = os.environ.get("NSIS_DIR", "").strip('" ')
    if nsdir:
        out.append(os.path.join(nsdir, EXE_NAME))
    return out


def _default_candidates() -> list[str]:
    out = []
    for base in (
        os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
        os.environ.get("ProgramFiles", r"C:\Program Files"),
        r"C:\Program Files (x86)",
        r"C:\Program Files",
    ):
        if base:
            out.append(os.path.join(base, "NSIS", EXE_NAME))
            out.append(os.path.join(base, "NSIS", "Bin", EXE_NAME))
    return out


def find_makensis() -> str:
    """Primeiro caminho válido, na ordem documentada; "" se não houver."""
    which = shutil.which("makensis") or shutil.which(EXE_NAME)
    for cand in [*_env_candidates(), which or "", *_default_candidates(), *_portable_candidates()]:
        if _is_exe(cand):
            return os.path.abspath(cand)
    return ""


def version_of(exe: str) -> str:
    if not exe:
        return ""
    try:
        r = subprocess.run([exe, "/VERSION"], capture_output=True, text=True, timeout=60)
    except Exception:
        return ""
    texto = (r.stdout or r.stderr or "").strip().splitlines()
    return texto[-1].strip() if texto else ""


def _winget_install(log) -> bool:
    winget = shutil.which("winget")
    if not winget:
        log.append("winget ausente")
        return False
    cmd = [winget, "install", "--id", "NSIS.NSIS", "-e", "--silent",
           "--accept-package-agreements", "--accept-source-agreements",
           "--disable-interactivity"]
    log.append("winget " + " ".join(cmd[1:]))
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=30 * 60)
    except Exception as exc:
        log.append(f"winget falhou: {exc}")
        return False
    if r.returncode != 0:
        log.append(f"winget exit {r.returncode}: {((r.stdout or '') + (r.stderr or '')).strip()[:300]}")
        return False
    return bool(find_makensis())


def _portable_install(log) -> bool:
    os.makedirs(PORTABLE_DIR, exist_ok=True)
    zip_path = os.path.join(PORTABLE_DIR, "nsis-portable.zip")
    for url in PORTABLE_ZIP_URLS:
        log.append(f"baixando {url}")
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "AutoLocalize-MCP"})
            with urllib.request.urlopen(req, timeout=600) as resp, open(zip_path, "wb") as fh:
                shutil.copyfileobj(resp, fh)
        except Exception as exc:
            log.append(f"download falhou: {exc}")
            continue
        if os.path.getsize(zip_path) < 1_000_000:
            log.append("pacote baixado é pequeno demais (provável página de erro)")
            continue
        try:
            with zipfile.ZipFile(zip_path) as zf:
                zf.extractall(PORTABLE_DIR)
        except Exception as exc:
            log.append(f"extração falhou: {exc}")
            continue
        finally:
            try:
                os.remove(zip_path)
            except OSError:
                pass
        if find_makensis():
            return True
    return False


def ensure_nsis(install: bool = True) -> dict:
    """Garante o `makensis`; devolve {ok, path, version, source, installed, log}."""
    log: list[str] = []
    exe = find_makensis()
    if exe:
        return {"ok": True, "path": exe, "version": version_of(exe),
                "source": "existente", "installed": False, "log": log}
    if not install:
        return {"ok": False, "path": "", "version": "", "source": "",
                "installed": False, "log": ["makensis não encontrado (instalação desativada)"]}
    instalado = _winget_install(log)
    fonte = "winget"
    if not instalado:
        instalado = _portable_install(log)
        fonte = "portatil (tools/nsis)"
    exe = find_makensis()
    return {"ok": bool(exe), "path": exe, "version": version_of(exe),
            "source": fonte if instalado else "",
            "installed": bool(exe), "log": log}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Localiza/instala o NSIS (makensis) para o instalador PT-BR.")
    ap.add_argument("--no-install", action="store_true", help="só procura, nunca instala")
    ap.add_argument("--json", action="store_true", help="imprime relatório JSON")
    args = ap.parse_args(argv)
    rep = ensure_nsis(install=not args.no_install)
    if args.json:
        print(json.dumps(rep, ensure_ascii=False))
    else:
        for linha in rep["log"]:
            print(f"- {linha}")
        print(f"makensis: {rep['path'] or '(não encontrado)'} v{rep['version']} [{rep['source'] or '-'}]")
    return 0 if rep["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
