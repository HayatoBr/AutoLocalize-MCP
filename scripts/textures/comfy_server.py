#!/usr/bin/env python3
"""Ciclo de vida do ComfyUI POR CHAMADA: sobe com foco em GPU e desliga no fim.

Regras:
- Se a API ja responde em COMFYUI_URL, NAO sobe outra instancia: reusa. Nesse
  caso o processo do usuario NAO e derrubado (COMFYUI_SHUTDOWN=force derruba).
- Se nao responde, inicia `main.py` com o python do proprio ComfyUI (venv,
  python_embeded ou PATH) e flags de GPU, espera /system_stats ficar pronto.
- `comfy_session()` e um context manager: abre no inicio da chamada, fecha
  (taskkill /T no Windows) no fim e libera VRAM via POST /free.

CLI de diagnostico:
  comfy_server.py --status | --start | --stop | --ensure
Saida JSON no stdout. Sem GPU ativa, --status funciona (so descreve o ambiente).
"""
import contextlib
import json
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.request

_HERE = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.abspath(os.path.join(_HERE, "..", ".."))

COMFY_DIR = os.environ.get("COMFYUI_DIR", r"C:\ComfyUI")
COMFY_URL = os.environ.get("COMFYUI_URL", "http://127.0.0.1:8188").rstrip("/")
COMFY_PYTHON = os.environ.get("COMFYUI_PYTHON", "")
COMFY_ARGS = os.environ.get("COMFYUI_ARGS", "")
COMFY_TIMEOUT = int(os.environ.get("COMFYUI_TIMEOUT_SEC", "300"))
COMFY_GPU = os.environ.get("COMFYUI_GPU", "1") != "0"
COMFY_SHUTDOWN = os.environ.get("COMFYUI_SHUTDOWN", "auto")  # auto|force|keep
LOG_PATH = os.environ.get(
    "COMFYUI_LOG",
    os.path.join(_ROOT, "temp", "workspace", "comfyui-server.log"),
)


def log(msg):
    print(msg, flush=True, file=sys.stderr)


# ---------------- ambiente / GPU ----------------

def gpu_info():
    """Detecta GPU sem depender de torch (nvidia-smi) — usado no relatorio."""
    info = {"available": False}
    try:
        r = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.total,driver_version",
             "--format=csv,noheader"],
            capture_output=True, text=True, timeout=8,
        )
        if r.returncode == 0 and r.stdout.strip():
            first = r.stdout.strip().split("\n")[0]
            parts = [p.strip() for p in first.split(",")]
            info.update({"available": True, "name": parts[0],
                         "vram": parts[1] if len(parts) > 1 else None,
                         "driver": parts[2] if len(parts) > 2 else None})
            return info
    except Exception:
        pass
    try:
        import torch  # type: ignore
        if torch.cuda.is_available():
            info.update({"available": True, "name": torch.cuda.get_device_name(0),
                         "vram": f"{torch.cuda.get_device_properties(0).total_memory // 1024**2} MiB"})
            return info
    except Exception:
        pass
    info["hint"] = "GPU nao detectada por nvidia-smi/torch. O ComfyUI ainda pode subir em CPU (lento)."
    return info


def find_python(comfy_dir=COMFY_DIR):
    cands = [
        COMFY_PYTHON,
        os.path.join(comfy_dir, ".venv", "Scripts", "python.exe"),
        os.path.join(comfy_dir, "venv", "Scripts", "python.exe"),
        os.path.join(comfy_dir, "python_embeded", "python.exe"),
        os.path.join(os.path.dirname(comfy_dir), "python_embeded", "python.exe"),
        os.path.join(comfy_dir, ".venv", "bin", "python"),
        os.path.join(comfy_dir, "venv", "bin", "python"),
    ]
    for c in cands:
        if c and os.path.exists(c):
            return c
    return shutil.which("python") or sys.executable


def find_entry(comfy_dir=COMFY_DIR):
    for c in (os.path.join(comfy_dir, "main.py"),
              os.path.join(comfy_dir, "ComfyUI", "main.py")):
        if os.path.exists(c):
            return c
    return None


def _port(url=COMFY_URL):
    try:
        return int(url.rsplit(":", 1)[1].split("/")[0])
    except Exception:
        return 8188


def build_launch_cmd(comfy_dir=COMFY_DIR, url=COMFY_URL, gpu=COMFY_GPU, extra=COMFY_ARGS):
    """Comando de lancamento com foco em GPU (economico p/ 8GB VRAM).

    Flags fixas: --listen 127.0.0.1 --port <p> --disable-auto-launch
                 --preview-method none (nao gasta VRAM/tempo em preview)
    GPU: --gpu-only (nunca cai p/ CPU por falta de RAM) e, se COMFYUI_ARGS
    pedir, --cuda-malloc / --highvram / --lowvram (o usuario controla).
    """
    entry = find_entry(comfy_dir) or os.path.join(comfy_dir, "main.py")
    args = [find_python(comfy_dir), entry,
            "--listen", "127.0.0.1", "--port", str(_port(url)),
            "--disable-auto-launch", "--preview-method", "none"]
    if gpu:
        args.append("--gpu-only")
    if extra:
        args.extend(extra.split())
    return args


# ---------------- API ----------------

def probe(url=COMFY_URL, timeout=2.0):
    for endpoint in ("/system_stats", "/queue"):
        try:
            with urllib.request.urlopen(url + endpoint, timeout=timeout) as r:
                if r.status == 200:
                    body = r.read().decode("utf-8", "replace")
                    devices = []
                    try:
                        devices = json.loads(body).get("devices", []) or []
                    except Exception:
                        pass
                    return {"reachable": True, "endpoint": endpoint, "devices": devices}
        except Exception as e:
            last = str(e)[:160]
            continue
    return {"reachable": False, "error": last if "last" in dir() else "sem resposta",
            "hint": f"ComfyUI nao respondeu em {url}. Rode com COMFYUI_AUTOSTART ou inicie "
                    f"{os.path.join(COMFY_DIR, 'run_nvidia_gpu.bat')}."}


def free_vram(url=COMFY_URL, unload=True):
    """Libera VRAM (POST /free). Best-effort: nunca falha o pipeline."""
    try:
        payload = json.dumps({"unload_models": bool(unload), "free_memory": True}).encode()
        req = urllib.request.Request(url + "/free", data=payload,
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as r:
            return {"ok": r.status == 200}
    except Exception as e:
        return {"ok": False, "error": str(e)[:120]}


def wait_ready(url=COMFY_URL, timeout=COMFY_TIMEOUT, proc=None):
    t0 = time.time()
    while time.time() - t0 < timeout:
        p = probe(url, timeout=2.0)
        if p.get("reachable"):
            return p
        if proc is not None and proc.poll() is not None:
            return {"reachable": False, "error": f"ComfyUI encerrou (exit {proc.returncode}). Veja {LOG_PATH}."}
        time.sleep(0.7)
    return {"reachable": False, "error": f"Timeout de {timeout}s esperando o ComfyUI."}


# ---------------- processo ----------------

def start_server(comfy_dir=COMFY_DIR, url=COMFY_URL, gpu=COMFY_GPU,
                 extra=COMFY_ARGS, timeout=COMFY_TIMEOUT):
    """Sobe o ComfyUI se necessario. Retorna {ok, started_by_us, pid, ...}."""
    existing = probe(url)
    if existing.get("reachable"):
        return {"ok": True, "started_by_us": False, "pid": None, "url": url,
                "reused": True, "gpu": gpu_info()}
    entry = find_entry(comfy_dir)
    if not entry:
        return {"ok": False, "started_by_us": False,
                "error": f"ComfyUI nao encontrado em {comfy_dir} (main.py ausente).",
                "hint": "Defina COMFYUI_DIR para a pasta que contem main.py."}
    cmd = build_launch_cmd(comfy_dir, url, gpu, extra)
    os.makedirs(os.path.dirname(LOG_PATH), exist_ok=True)
    logf = open(LOG_PATH, "ab")
    kwargs = {"stdout": logf, "stderr": subprocess.STDOUT, "stdin": subprocess.DEVNULL}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    log(f"Subindo ComfyUI (GPU={gpu}): {' '.join(cmd)} -> log {LOG_PATH}")
    try:
        proc = subprocess.Popen(cmd, **kwargs)
    except Exception as e:
        return {"ok": False, "started_by_us": False, "error": f"Falha ao iniciar: {e}", "cmd": cmd}
    ready = wait_ready(url, timeout, proc)
    if not ready.get("reachable"):
        stop_server(proc.pid, force=True)
        tail = ""
        try:
            with open(LOG_PATH, "r", encoding="utf-8", errors="replace") as f:
                tail = "".join(f.readlines()[-15:])
        except Exception:
            pass
        return {"ok": False, "started_by_us": False, "error": ready.get("error"),
                "cmd": cmd, "logTail": tail[-1500:]}
    return {"ok": True, "started_by_us": True, "pid": proc.pid, "url": url,
            "cmd": cmd, "gpu": gpu_info(), "devices": ready.get("devices", [])}


def stop_server(pid=None, force=True):
    """Encerra a arvore de processos do ComfyUI (nunca por nome)."""
    if not pid:
        return {"ok": True, "stopped": False}
    try:
        if os.name == "nt":
            r = subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"],
                               capture_output=True, text=True, timeout=30)
            return {"ok": r.returncode == 0, "pid": pid, "stopped": True,
                    "detail": (r.stdout + r.stderr).strip()[:300]}
        os.killpg(os.getpgid(pid), signal.SIGTERM if not force else signal.SIGKILL)
        return {"ok": True, "pid": pid, "stopped": True}
    except ProcessLookupError:
        return {"ok": True, "pid": pid, "stopped": False, "note": "processo ja encerrado"}
    except Exception as e:
        return {"ok": False, "pid": pid, "stopped": False, "error": str(e)[:200]}


@contextlib.contextmanager
def comfy_session(comfy_dir=COMFY_DIR, url=COMFY_URL, manage=True, gpu=COMFY_GPU,
                  extra=COMFY_ARGS, timeout=COMFY_TIMEOUT, shutdown=COMFY_SHUTDOWN):
    """Context manager: garante ComfyUI no inicio e desliga no fim da chamada.

    manage=False: apenas descreve o ambiente (testes/CI, sem spawn).
    shutdown=auto: mata so o processo que NOS subimos (respeita o do usuario).
    shutdown=force: sempre tenta encerrar; shutdown=keep: nunca encerra.
    Yields dict com {ok, url, gpu, started_by_us, ...}.
    """
    if not manage:
        p = probe(url, timeout=1.0)
        yield {"ok": bool(p.get("reachable")), "url": url, "managed": False,
               "started_by_us": False, "probe": p, "gpu": gpu_info()}
        return
    srv = start_server(comfy_dir, url, gpu, extra, timeout)
    try:
        yield srv
    finally:
        if srv.get("ok"):
            free_vram(url)
        if srv.get("started_by_us") or shutdown == "force":
            stop = stop_server(srv.get("pid"), force=True) if shutdown != "keep" else {"ok": True, "skipped": True}
            log(f"ComfyUI encerrado no fim da chamada: {json.dumps(stop)[:200]}")


# ---------------- CLI ----------------

def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", nargs="?", default="status",
                    choices=["status", "start", "stop", "ensure"])
    ap.add_argument("--comfy-dir", default=COMFY_DIR)
    ap.add_argument("--url", default=COMFY_URL)
    ap.add_argument("--pid", type=int, default=0)
    ap.add_argument("--no-gpu", action="store_true")
    # Aceita tanto `comfy_server.py status` quanto `comfy_server.py --status`.
    for flag in ("status", "start", "stop", "ensure"):
        ap.add_argument(f"--{flag}", action="store_true", dest=f"flag_{flag}")
    a = ap.parse_args()
    cmd = next((f for f in ("status", "start", "stop", "ensure")
                if getattr(a, f"flag_{f}")), a.cmd)
    out = {"cmd": cmd, "comfyDir": a.comfy_dir, "url": a.url}
    if cmd == "status":
        out.update({"probe": probe(a.url), "gpu": gpu_info(),
                    "entry": find_entry(a.comfy_dir), "python": find_python(a.comfy_dir),
                    "launch": build_launch_cmd(a.comfy_dir, a.url, not a.no_gpu)})
    elif cmd == "start":
        out.update(start_server(a.comfy_dir, a.url, not a.no_gpu))
    elif cmd == "ensure":
        with comfy_session(a.comfy_dir, a.url) as srv:
            out.update(srv)
            srv.clear()  # nao derruba aqui: ensure so garante que sobe
    elif cmd == "stop":
        out.update(stop_server(a.pid or None))
    print(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
