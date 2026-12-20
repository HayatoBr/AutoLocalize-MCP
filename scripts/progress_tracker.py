#!/usr/bin/env python3
"""Espelho Python de `src/progress-tracker.js` (mesmo arquivo e mesmo schema).

Os scripts de textura rodam em outro processo, então escrevem o mesmo
`projects/<slug>/logs/progress.json` (ou `temp/workspace/progress.json` no modo
legado) que o HUD lê a cada 300 ms. A escrita é atômica (`.tmp` + `os.replace`):
o HUD nunca lê JSON pela metade.

Etapas de textura usam `preview_image_path` (a última `*_clean.png` ou
`*_pt.png`); texto usa `preview_source`/`preview_target`.

Uso direto (diagnóstico):
    python scripts/progress_tracker.py --selftest
"""
import atexit
import json
import math
import os
import subprocess
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LEGACY_FILE = os.path.join(ROOT, "temp", "workspace", "progress.json")
HUD_SCRIPT = os.path.join(ROOT, "scripts", "progress_hud.py")


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def progress_path(slug=None):
    """Arquivo de progresso do projeto (legado: `temp/workspace/progress.json`)."""
    if slug:
        return os.path.join(ROOT, "projects", str(slug), "logs", "progress.json")
    return LEGACY_FILE


def hud_disabled():
    return str(os.environ.get("AUTOLOCALIZE_NO_HUD", "")).strip() == "1"


def pid_alive(pid):
    """O PID existe? (Windows: OpenProcess + GetExitCodeProcess; POSIX: sinal 0)."""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if pid <= 0:
        return False
    if os.name == "nt":
        try:
            import ctypes
            k32 = ctypes.windll.kernel32
            handle = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
            if not handle:
                return False
            try:
                code = ctypes.c_ulong(0)
                ok = k32.GetExitCodeProcess(handle, ctypes.byref(code))
                return bool(ok) and code.value == 259  # STILL_ACTIVE
            finally:
                k32.CloseHandle(handle)
        except Exception:
            return False
    try:
        os.kill(pid, 0)
        return True
    except Exception:
        return False


def hud_python():
    """Mesmo fallback do JS: pythonw do venv, depois python, depois PATH."""
    candidates = ([os.path.join(ROOT, "tools", "env", "Scripts", "pythonw.exe"),
                   os.path.join(ROOT, "tools", "env", "Scripts", "python.exe")]
                  if os.name == "nt" else
                  [os.path.join(ROOT, "tools", "env", "bin", "python3"),
                   os.path.join(ROOT, "tools", "env", "bin", "python")])
    for candidate in candidates:
        if os.path.exists(candidate):
            return candidate
    return "pythonw" if os.name == "nt" else "python3"


def _hud_log(progress_path, message):
    """Falha do spawn/da janela não pode ser silenciosa: grava ao lado do arquivo."""
    try:
        with open(progress_path + ".hud.log", "a", encoding="utf-8") as fh:
            fh.write("[%s] %s\n" % (now_iso(), message))
    except Exception:
        pass


def ensure_hud(progress_path, spawn=None):
    """Abre a janela do HUD se ainda não houver uma viva para este arquivo.

    Espelho do `ensureHud` do JS: lock `<progress>.hud.pid`; lock com PID morto
    é órfão e sai do caminho; o processo sobe destacado com stdio fechado.
    `spawn` é injetável no selftest (não abre janela).
    """
    if hud_disabled():
        return {"started": False, "reason": "disabled"}
    if not progress_path:
        return {"started": False, "reason": "sem-arquivo-de-progresso"}
    lock_file = progress_path + ".hud.pid"
    lock = read_progress(lock_file)
    if lock and pid_alive(lock.get("pid")):
        return {"started": False, "reason": "running", "pid": int(lock.get("pid"))}
    if lock:
        try:
            os.remove(lock_file)
        except OSError:
            pass
    python = hud_python()
    cmd = [python, HUD_SCRIPT, "--progress-file", progress_path, "--lock-file", lock_file]
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    try:
        if spawn is not None:
            proc = spawn(cmd)
        else:
            os.makedirs(os.path.dirname(os.path.abspath(progress_path)), exist_ok=True)
            log_fh = open(progress_path + ".hud.log", "a", encoding="utf-8")
            kwargs = dict(cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                          stderr=log_fh, close_fds=True)
            if os.name == "nt":
                kwargs["creationflags"] = (getattr(subprocess, "DETACHED_PROCESS", 0)
                                           | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
            else:
                kwargs["start_new_session"] = True
            proc = subprocess.Popen(cmd, **kwargs)
            log_fh.close()
    except Exception as exc:
        _hud_log(progress_path, "spawn falhou: %s" % exc)
        return {"started": False, "reason": str(exc)}
    pid = int(getattr(proc, "pid", 0) or 0)
    if not pid:
        _hud_log(progress_path, "spawn sem pid")
        return {"started": False, "reason": "spawn-sem-pid"}
    try:
        os.makedirs(os.path.dirname(os.path.abspath(lock_file)), exist_ok=True)
        with open(lock_file, "w", encoding="utf-8") as fh:
            json.dump({"pid": pid, "startedAt": now_iso()}, fh)
    except Exception as exc:
        _hud_log(progress_path, "lock nao gravado: %s" % exc)
    return {"started": True, "pid": pid, "python": python}


def release_hud_lock(progress_path):
    """Remove o lock quando a janela não chegou a subir."""
    if not progress_path:
        return
    try:
        os.remove(progress_path + ".hud.pid")
    except OSError:
        pass


def atomic_write(path, doc):
    """Grava o JSON num `.tmp` e troca por rename (leitor nunca vê parcial)."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, path)
    return path


def read_progress(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return None


def percent(current, total):
    try:
        c = max(0.0, float(current or 0))
        t = max(0.0, float(total or 0))
    except (TypeError, ValueError):
        return 0.0
    if t <= 0:
        return 0.0
    return round(min(100.0, c / t * 100.0), 1)


def items_per_min(current, elapsed_seconds):
    try:
        c = max(0.0, float(current or 0))
        s = max(0.0, float(elapsed_seconds or 0))
    except (TypeError, ValueError):
        return 0.0
    if c <= 0 or s <= 0:
        return 0.0
    return round(c / (s / 60.0), 1)


def eta_seconds(current, total, elapsed_seconds):
    try:
        left = max(0.0, float(total or 0) - float(current or 0))
    except (TypeError, ValueError):
        return 0
    rate = items_per_min(current, elapsed_seconds)
    if not left or not rate:
        return 0
    return int(round(left / rate * 60.0))


class Progress:
    """Estado de um lote de textura; no-op quando `path` é vazio."""

    def __init__(self, path=None, task_type="texture_batch", slug="", title="",
                 stage="", model="ComfyUI / LaMa", total=0):
        self.path = path or ""
        self.started = datetime.now(timezone.utc).timestamp()
        self.state = {
            "active": True,
            "pid": os.getpid(),
            "taskType": task_type,
            "projectSlug": slug or "",
            "title": title or "",
            "stage": stage or "",
            "activeModel": model or "",
            "current": 0,
            "total": max(0, int(total or 0)),
            "percent": 0.0,
            "itemsPerMin": 0.0,
            "etaSeconds": 0,
            "previewSource": "",
            "previewTarget": "",
            "previewImagePath": "",
            "warnings": 0,
            "errors": 0,
            "startedAt": now_iso(),
            "updatedAt": now_iso(),
            "status": "running",
        }
        self._flush()
        self.hud = ensure_hud(self.path) if self.path else {"started": False, "reason": "sem-arquivo-de-progresso"}
        if self.path:
            atexit.register(self._finalize_on_exit)

    def _finalize_on_exit(self):
        """Processo morre no meio: o arquivo não pode ficar "running" para sempre."""
        try:
            if self.state.get("status") != "running":
                return
            self.state.update({
                "status": "error",
                "active": False,
                "stage": "Erro: o processo encerrou sem concluir o lote",
                "errors": int(self.state.get("errors") or 0) + 1,
            })
            atomic_write(self.path, self.state)
        except Exception:
            pass

    @property
    def enabled(self):
        return bool(self.path)

    def _flush(self, **changes):
        self.state.update(changes)
        elapsed = max(0.0, datetime.now(timezone.utc).timestamp() - self.started)
        completed = self.state.get("status") == "completed"
        self.state["percent"] = 100.0 if completed else percent(self.state.get("current"), self.state.get("total"))
        self.state["itemsPerMin"] = items_per_min(self.state.get("current"), elapsed)
        self.state["etaSeconds"] = 0 if completed else eta_seconds(
            self.state.get("current"), self.state.get("total"), elapsed)
        self.state["updatedAt"] = now_iso()
        if self.path:
            try:
                atomic_write(self.path, self.state)
            except Exception:
                pass  # progresso é acessório: nunca derruba o lote
        return dict(self.state)

    def stage(self, stage, model=None, **extra):
        changes = {"stage": stage}
        if model is not None:
            changes["activeModel"] = model
        changes.update(extra)
        return self._flush(**changes)

    def tick(self, current=None, preview_source=None, preview_target=None,
             preview_image_path=None, **extra):
        changes = {}
        if current is not None:
            changes["current"] = max(0, int(current))
        if preview_source is not None:
            changes["previewSource"] = str(preview_source)[:400]
        if preview_target is not None:
            changes["previewTarget"] = str(preview_target)[:400]
        if preview_image_path is not None:
            changes["previewImagePath"] = str(preview_image_path or "")
        changes.update(extra)
        return self._flush(**changes)

    def complete(self, stage="Concluído", **extra):
        changes = {"status": "completed", "active": False,
                   "current": self.state.get("total") or self.state.get("current"), "stage": stage}
        changes.update(extra)
        return self._flush(**changes)

    def fail(self, message="", **extra):
        changes = {"status": "error", "active": False,
                   "stage": "Erro: " + str(message or "desconhecido")[:180],
                   "errors": int(self.state.get("errors") or 0) + 1}
        changes.update(extra)
        return self._flush(**changes)


def selftest():
    """Prova percentual/ETA/escrita atômica de um arquivo temporário."""
    import tempfile
    saved_hud = os.environ.get("AUTOLOCALIZE_NO_HUD")
    os.environ["AUTOLOCALIZE_NO_HUD"] = "1"  # o Progress(tmp) do teste nunca abre janela
    checks = []
    checks.append(("percent 145/1200", percent(145, 1200) == 12.1))
    checks.append(("percent total zero", percent(5, 0) == 0.0))
    checks.append(("percent cap 100", percent(2000, 100) == 100.0))
    checks.append(("itens/min", items_per_min(38, 59.375) == 38.4))
    checks.append(("eta", 1600 <= eta_seconds(145, 1200, 230.5) <= 1700))
    fd, tmp = tempfile.mkstemp(suffix=".json")
    os.close(fd)
    try:
        os.remove(tmp)
        p = Progress(tmp, task_type="texture_batch", total=10, title="teste")
        p.tick(current=5, preview_image_path="x_pt.png")
        doc = read_progress(tmp)
        checks.append(("arquivo escrito", doc and doc["current"] == 5 and doc["total"] == 10))
        checks.append(("percent 50", doc and doc["percent"] == 50.0))
        checks.append(("sem .tmp", not os.path.exists(tmp + ".tmp")))
        p.complete()
        doc = read_progress(tmp)
        checks.append(("complete 100", doc and doc["percent"] == 100.0 and doc["active"] is False))
        # ensure_hud com spawn falso: abre uma vez, grava o lock, respeita lock vivo
        # e remove lock de PID morto. Sem janela de verdade.
        class _Fake:
            def __init__(self, pid):
                self.pid = pid
        saved_env = os.environ.get("AUTOLOCALIZE_NO_HUD")
        os.environ.pop("AUTOLOCALIZE_NO_HUD", None)
        try:
            calls = []
            def fake_spawn(cmd):
                calls.append(cmd)
                return _Fake(os.getpid())
            first = ensure_hud(tmp, spawn=fake_spawn)
            checks.append(("ensure_hud abre", first.get("started") is True and len(calls) == 1))
            lock_doc = read_progress(tmp + ".hud.pid")
            checks.append(("ensure_hud grava lock", bool(lock_doc and lock_doc.get("pid") == os.getpid())))
            again = ensure_hud(tmp, spawn=fake_spawn)
            checks.append(("ensure_hud respeita lock vivo", again.get("reason") == "running" and len(calls) == 1))
            atomic_write(tmp + ".hud.pid", {"pid": 999999, "startedAt": now_iso()})
            orphan = ensure_hud(tmp, spawn=fake_spawn)
            checks.append(("ensure_hud troca lock orfao", orphan.get("started") is True and len(calls) == 2))
            os.environ["AUTOLOCALIZE_NO_HUD"] = "1"
            off = ensure_hud(tmp, spawn=fake_spawn)
            checks.append(("ensure_hud respeita AUTOLOCALIZE_NO_HUD", off.get("reason") == "disabled" and len(calls) == 2))
        finally:
            if saved_env is None:
                os.environ.pop("AUTOLOCALIZE_NO_HUD", None)
            else:
                os.environ["AUTOLOCALIZE_NO_HUD"] = saved_env
            for f in (tmp + ".hud.pid",):
                if os.path.exists(f):
                    os.remove(f)
    finally:
        for f in (tmp, tmp + ".tmp"):
            if os.path.exists(f):
                os.remove(f)
        if saved_hud is None:
            os.environ.pop("AUTOLOCALIZE_NO_HUD", None)
        else:
            os.environ["AUTOLOCALIZE_NO_HUD"] = saved_hud
    failed = [name for name, good in checks if not good]
    print(json.dumps({"ok": not failed, "checks": len(checks), "failed": failed,
                      "hudDisabled": hud_disabled()}, ensure_ascii=False))
    return 0 if not failed else 1


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    if "--selftest" in sys.argv:
        sys.exit(selftest())
    print(json.dumps({"path": progress_path(os.environ.get("AUTOLOCALIZE_PROJECT", "")),
                      "hudDisabled": hud_disabled()}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
