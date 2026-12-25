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
import time
import weakref
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Raiz única de projetos (espelho de PROJECTS_ROOT do JS).
PROJECTS_ROOT = os.environ.get("AUTOLOCALIZE_PROJECTS") or os.path.join(ROOT, "projects")
LEGACY_FILE = os.path.join(ROOT, "temp", "workspace", "progress.json")
HUD_SCRIPT = os.path.join(ROOT, "scripts", "progress_hud.py")


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def progress_path(slug=None):
    """Arquivo de progresso do projeto (legado: `temp/workspace/progress.json`)."""
    if slug:
        return os.path.join(PROJECTS_ROOT, str(slug), "logs", "progress.json")
    return LEGACY_FILE


CONTINUE_BAT_NAME = "continuar_traducao.bat"


def continue_bat_path(slug, base_dir=None):
    base = base_dir or os.path.join(PROJECTS_ROOT, str(slug))
    return os.path.join(base, CONTINUE_BAT_NAME)


def continue_bat_content(slug):
    """Conteúdo do .bat que abre o lote do projeto (launcher Python, sem bash)."""
    return (
        "@echo off\r\n"
        "setlocal\r\n"
        "chcp 65001 >nul\r\n"
        "rem AutoLocalize-MCP: gerado automaticamente. Inicia/retoma o lote do projeto.\r\n"
        "title Continuar traducao - %s\r\n"
        "cd /d \"%%~dp0..\\..\"\r\n"
        "set \"PY=%%~dp0..\\..\\tools\\env\\Scripts\\python.exe\"\r\n"
        "if not exist \"%%PY%%\" set \"PY=python\"\r\n"
        "\"%%PY%%\" -X utf8 \"%%~dp0..\\..\\scripts\\continue_batch.py\" \"%s\"\r\n"
        "echo.\r\n"
        "echo Lote encerrado. Feche esta janela ou execute de novo para continuar.\r\n"
        "pause\r\n" % (slug, slug)
    )


def ensure_continue_bat(slug, base_dir=None):
    """Cria `<projeto>/continuar_traducao.bat` (idempotente); devolve o caminho."""
    slug = str(slug or "").strip()
    if not slug:
        return ""
    base = base_dir or os.path.join(PROJECTS_ROOT, slug)
    if base_dir is None and not os.path.isdir(base):
        return ""
    try:
        os.makedirs(base, exist_ok=True)
        path = continue_bat_path(slug, base)
        content = continue_bat_content(slug)
        if not os.path.exists(path):
            with open(path, "w", encoding="utf-8", newline="") as fh:
                fh.write(content)
        else:
            try:
                with open(path, encoding="utf-8") as fh:
                    cur = fh.read()
                # Só o .bat com o marcador é gerenciado; customizado nunca é sobrescrito.
                if cur.lstrip().lower().startswith("rem autolocalize-mcp") and cur != content:
                    with open(path, "w", encoding="utf-8", newline="") as fh:
                        fh.write(content)
            except Exception:
                pass
        return path
    except Exception:
        return ""


def init_batch(slug, title="", command=None, cwd=""):
    """Cria/atualiza `projects/<slug>/continue.json` e o `.bat` do projeto.

    Usado pelo launcher (`continue_batch.py --register`) e por lotes diretos:
    o comando usa tokens `{python}`, `{root}`, `{slug}`, `{project}`.
    """
    slug = str(slug or "").strip()
    if not slug or ".." in slug or any(ch in slug for ch in ("/", "\\", ":", "\x00")):
        raise ValueError("slug invalido: use letras/numeros; sem separador, drive ou '..'")
    if not command or (isinstance(command, list) and not all(isinstance(x, str) and x for x in command)):
        raise ValueError("command invalido: string nao vazia ou lista de strings")
    base = os.path.join(PROJECTS_ROOT, slug)
    os.makedirs(os.path.join(base, "logs"), exist_ok=True)
    doc = {"title": str(title or ""), "command": command}
    if cwd:
        doc["cwd"] = str(cwd)
    path = os.path.join(base, "continue.json")
    atomic_write(path, doc)
    ensure_continue_bat(slug, base_dir=base)
    return path


def control_path(progress_path):
    """Arquivo HUD -> lote (`{"action": "pause"|"resume"}`)."""
    return (str(progress_path) + ".control.json") if progress_path else ""


def read_control(progress_path):
    try:
        with open(control_path(progress_path), encoding="utf-8") as fh:
            doc = json.load(fh)
        return doc if isinstance(doc, dict) else None
    except Exception:
        return None


def write_control(progress_path, action):
    if not progress_path:
        return False
    try:
        atomic_write(control_path(progress_path), {"action": str(action or ""), "at": now_iso()})
        return True
    except Exception:
        return False


def hud_disabled():
    if str(os.environ.get("AUTOLOCALIZE_NO_HUD", "")).strip() == "1":
        return True
    if str(os.environ.get("npm_lifecycle_event", "")) == "test":
        return True
    return False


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


def _process_image(pid):
    """Nome (minúsculo) do executável do PID, ou "" se não der para ler."""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return ""
    if pid <= 0:
        return ""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            k32 = ctypes.windll.kernel32
            handle = k32.OpenProcess(0x1000, False, pid)
            if not handle:
                return ""
            try:
                buf = ctypes.create_unicode_buffer(260)
                size = wintypes.DWORD(260)
                if not k32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
                    return ""
                return os.path.basename(buf.value).lower()
            finally:
                k32.CloseHandle(handle)
        except Exception:
            return ""
    try:
        with open("/proc/%d/cmdline" % pid, "rb") as fh:
            raw = fh.read().decode("utf-8", "replace").split("\0")
        return os.path.basename(raw[0]).lower() if raw and raw[0] else ""
    except Exception:
        return ""


def pid_is_python(pid):
    """O PID é um interpretador Python? Lock de HUD cujo PID o Windows reciclou
    (ex.: 9664 ontem era pythonw, hoje é conhost) é órfão, senão o HUD nunca abre."""
    name = _process_image(pid)
    if not name:
        return False
    stem = name[:-4] if name.endswith(".exe") else name
    return stem.startswith("python") or stem.startswith("pypy")


def pid_is_runner(pid):
    """Executor plausivel de lote: python*, pypy* ou node* (PID reciclado por
    outro executavel nao mantem um lote 'ativo')."""
    name = _process_image(pid)
    if not name:
        return False
    stem = name[:-4] if name.endswith(".exe") else name
    return stem.startswith(("python", "pypy", "node"))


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
    if lock and pid_alive(lock.get("pid")) and pid_is_python(lock.get("pid")):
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
        release_hud_lock(progress_path)
        _hud_log(progress_path, "spawn falhou: %s" % exc)
        return {"started": False, "reason": str(exc)}
    pid = int(getattr(proc, "pid", 0) or 0)
    if not pid:
        release_hud_lock(progress_path)
        _hud_log(progress_path, "spawn sem pid")
        return {"started": False, "reason": "spawn-sem-pid"}
    try:
        os.makedirs(os.path.dirname(os.path.abspath(lock_file)), exist_ok=True)
        tmp_lock = "%s.%d.tmp" % (lock_file, os.getpid())
        with open(tmp_lock, "w", encoding="utf-8") as fh:
            json.dump({"pid": pid, "startedAt": now_iso()}, fh)
        os.replace(tmp_lock, lock_file)
    except Exception as exc:
        release_hud_lock(progress_path)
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
    """Grava o JSON num `.tmp` unico por processo e troca por rename."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = "%s.%d.tmp" % (path, os.getpid())
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(doc, fh, ensure_ascii=False, indent=1)
        # Windows: os.replace falha se o HUD estiver lendo o destino; tenta de novo.
        for attempt in range(10):
            try:
                os.replace(tmp, path)
                break
            except PermissionError:
                if attempt == 9:
                    raise
                time.sleep(0.02)
    except Exception:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise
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
                 stage="", model="ComfyUI / LaMa", total=0, current=0):
        self.path = path or ""
        self.slug = str(slug or "")
        self.paused_seconds = 0.0
        self._pause_started = None
        self._atexit_cb = None
        self.started = datetime.now(timezone.utc).timestamp()
        start_current = max(0, int(current or 0))
        self.state = {
            "active": True,
            "canPause": True,
            "pid": os.getpid(),
            "taskType": task_type,
            "projectSlug": slug or "",
            "title": title or "",
            "stage": stage or "",
            "activeModel": model or "",
            "current": start_current,
            "startCurrent": start_current,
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
        self._clear_control()  # pausa velha de um lote anterior não vale para este
        self._write_state()
        self.hud = ensure_hud(self.path) if self.path else {"started": False, "reason": "sem-arquivo-de-progresso"}
        if self.slug:
            ensure_continue_bat(self.slug)
        if self.path:
            ref = weakref.ref(self)
            def _on_exit():
                obj = ref()
                if obj is not None:
                    obj._finalize_on_exit()
            self._atexit_cb = _on_exit
            atexit.register(_on_exit)

    def _release_atexit(self):
        cb = getattr(self, "_atexit_cb", None)
        if cb is not None:
            try:
                atexit.unregister(cb)
            except Exception:
                pass
            self._atexit_cb = None

    def _elapsed(self):
        now = datetime.now(timezone.utc).timestamp()
        paused_now = (now - self._pause_started) if self._pause_started else 0.0
        return max(0.0, now - self.started - self.paused_seconds - paused_now)

    def _write_state(self):
        if self.path:
            try:
                atomic_write(self.path, self.state)
            except Exception:
                pass  # progresso é acessório: nunca derruba o lote

    def _clear_control(self):
        if not self.path:
            return
        try:
            os.remove(control_path(self.path))
        except OSError:
            pass

    def _wait_if_paused(self):
        """Segura o lote em `paused` até o HUD gravar `resume` no controle."""
        if not self.path or self.state.get("status") != "running":
            return False
        ctl = read_control(self.path)
        if not ctl or ctl.get("action") != "pause":
            return False
        prev_stage = self.state.get("stage") or ""
        t0 = datetime.now(timezone.utc).timestamp()
        self._pause_started = t0
        self.state.update({"status": "paused", "stage": "Pausado — aguarde Continuar no HUD"})
        self.state["updatedAt"] = now_iso()
        self._write_state()
        last_write = t0
        while True:
            time.sleep(0.25)
            ctl = read_control(self.path)
            if not ctl or ctl.get("action") in ("resume", "run"):
                break
            # Heartbeat ~30 s: pausado nao reescreve o arquivo 4x/s.
            now = datetime.now(timezone.utc).timestamp()
            if now - last_write >= 30.0:
                last_write = now
                self.state["updatedAt"] = now_iso()
                self._write_state()
        self.paused_seconds += max(0.0, datetime.now(timezone.utc).timestamp() - t0)
        self._pause_started = None
        self._clear_control()
        self.state.update({"status": "running", "stage": prev_stage})
        self.state["updatedAt"] = now_iso()
        self._write_state()
        return True

    def _finalize_on_exit(self):
        """Processo morre no meio: o arquivo não pode ficar "running" para sempre."""
        try:
            if self.state.get("status") not in ("running", "paused"):
                return
            self.state.update({
                "status": "error",
                "active": False,
                "stage": "Erro: o processo encerrou sem concluir o lote",
                "errors": int(self.state.get("errors") or 0) + 1,
            })
            self._write_state()
            self._clear_control()
        except Exception:
            pass

    @property
    def enabled(self):
        return bool(self.path)

    def _flush(self, **changes):
        self.state.update(changes)
        elapsed = self._elapsed()
        completed = self.state.get("status") == "completed"
        self.state["percent"] = 100.0 if completed else percent(self.state.get("current"), self.state.get("total"))
        # Taxa/ETA so com o avancado nesta sessao (lote retomado nao herda o passado).
        start_current = max(0, int(self.state.get("startCurrent") or 0))
        done = max(0, (self.state.get("current") or 0) - start_current)
        left_total = max(0, (self.state.get("total") or 0) - start_current)
        self.state["itemsPerMin"] = items_per_min(done, elapsed)
        self.state["etaSeconds"] = 0 if completed else eta_seconds(done, left_total, elapsed)
        self.state["updatedAt"] = now_iso()
        self._write_state()
        self._wait_if_paused()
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
        self._release_atexit()
        changes = {"status": "completed", "active": False,
                   "current": self.state.get("total") or self.state.get("current"), "stage": stage}
        changes.update(extra)
        return self._flush(**changes)

    def fail(self, message="", **extra):
        self._release_atexit()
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
        # pausa/continua pelo arquivo de controle (HUD -> lote), com thread.
        import threading
        p2 = Progress(tmp, task_type="text_batch", total=5, title="pausa")
        p2.tick(current=1)
        write_control(tmp, "pause")
        th = threading.Thread(target=lambda: p2.tick(current=2))
        th.start()
        paused_doc = None
        deadline = time.time() + 5
        while time.time() < deadline:
            d = read_progress(tmp)
            if d and d.get("status") == "paused":
                paused_doc = d
                break
            time.sleep(0.05)
        checks.append(("pausa reconhecida", bool(paused_doc and paused_doc.get("canPause") is True
                                                  and paused_doc.get("current") == 2)))
        write_control(tmp, "resume")
        th.join(timeout=5)
        after = read_progress(tmp)
        checks.append(("retoma apos continuar", bool(after and after.get("status") == "running"
                                                      and after.get("current") == 2)))
        checks.append(("controle removido ao retomar", not os.path.exists(control_path(tmp))))
        p2.complete()
        # .bat do projeto criado/atualizado (em pasta temporaria).
        import tempfile as _tf
        bat_dir = _tf.mkdtemp(prefix="bat-test-")
        try:
            bat = ensure_continue_bat("demo", base_dir=bat_dir)
            txt = open(bat, encoding="utf-8").read() if bat and os.path.exists(bat) else ""
            checks.append(("continuar_traducao.bat criado", bool(bat) and "continue_batch.py" in txt
                           and "%~dp0" in txt and "demo" in txt))
            checks.append(("bat idempotente", ensure_continue_bat("demo", base_dir=bat_dir) == bat))
        finally:
            import shutil
            shutil.rmtree(bat_dir, ignore_errors=True)
        # ensure_hud com spawn falso: abre uma vez, grava o lock, respeita lock vivo
        # e remove lock de PID morto. Sem janela de verdade.
        class _Fake:
            def __init__(self, pid):
                self.pid = pid
        saved_env = os.environ.get("AUTOLOCALIZE_NO_HUD")
        saved_lifecycle = os.environ.pop("npm_lifecycle_event", None)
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
            checks.append(("pid_is_python self", pid_is_python(os.getpid()) is True))
            checks.append(("pid_is_python morto", pid_is_python(999999) is False))
            ppid = os.getppid()
            if pid_alive(ppid) and not pid_is_python(ppid):
                atomic_write(tmp + ".hud.pid", {"pid": ppid, "startedAt": now_iso()})
                recycled = ensure_hud(tmp, spawn=fake_spawn)
                checks.append(("ensure_hud ignora PID reciclado", recycled.get("started") is True and len(calls) == 2))
            before = len(calls)
            atomic_write(tmp + ".hud.pid", {"pid": 999999, "startedAt": now_iso()})
            orphan = ensure_hud(tmp, spawn=fake_spawn)
            checks.append(("ensure_hud troca lock orfao", orphan.get("started") is True and len(calls) == before + 1))
            os.environ["AUTOLOCALIZE_NO_HUD"] = "1"
            off = ensure_hud(tmp, spawn=fake_spawn)
            checks.append(("ensure_hud respeita AUTOLOCALIZE_NO_HUD", off.get("reason") == "disabled" and len(calls) == before + 1))
        finally:
            if saved_env is None:
                os.environ.pop("AUTOLOCALIZE_NO_HUD", None)
            else:
                os.environ["AUTOLOCALIZE_NO_HUD"] = saved_env
            if saved_lifecycle is not None:
                os.environ["npm_lifecycle_event"] = saved_lifecycle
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
