#!/usr/bin/env python3
"""Inicia/retoma o lote de tradução de um projeto (alvo do continuar_traducao.bat).

Cada projeto descreve o próprio comando em `projects/<slug>/continue.json`:

    {
      "title": "MT hy-mt1.5 (todos os lotes)",
      "command": ["{python}", "-X", "utf8", "{root}/projects/gujian-1/work/run_mt_hy_all.py"]
    }

`command` pode ser lista (sem shell) ou string (shell). Tokens: `{python}`
(interpretador atual), `{root}` (raiz do AutoLocalize-MCP), `{slug}` e
`{project}` (pasta do projeto). `cwd` é opcional (default: raiz).

O `.bat` `projects/<slug>/continuar_traducao.bat` é criado automaticamente pelo
MCP (`createProject` / `ensure_continue_bat`). Este launcher:
- não deixa dois lotes no mesmo projeto: lock exclusivo `logs/batch.lock` +
  confirmação de que o PID do `progress.json` é um executor plausível
  (python*/pypy*/node*);
- remove pedido de pausa/lock órfãos e marca `error` um progresso de PID morto;
- roda o comando no console atual (o .bat mostra o log) e devolve o exit code.

Uso: continue_batch.py <slug> [--dry] [--selftest]
"""
import argparse
import json
import os
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if os.path.join(ROOT, "scripts") not in sys.path:
    sys.path.insert(0, os.path.join(ROOT, "scripts"))
import progress_tracker as pt  # noqa: E402

def _shell_quote(value, text, token):
    """Coloca aspas no valor substituído se tiver espaço e ainda não as tiver."""
    if " " not in value and "\t" not in value:
        return text.replace(token, value)
    out = []
    start = 0
    while True:
        idx = text.find(token, start)
        if idx < 0:
            out.append(text[start:])
            break
        out.append(text[start:idx])
        before = text[idx - 1] if idx > 0 else ""
        after = text[idx + len(token)] if idx + len(token) < len(text) else ""
        if before == '"' or after == '"':
            out.append(value)
        else:
            out.append('"%s"' % value)
        start = idx + len(token)
    return "".join(out)


def resolve_tokens(value, slug, project_dir, python=None, shell=False):
    python = python or sys.executable
    if isinstance(value, list):
        return [resolve_tokens(v, slug, project_dir, python, shell=shell) for v in value]
    text = str(value)
    pairs = (("{python}", python), ("{root}", ROOT), ("{project}", project_dir), ("{slug}", slug))
    for token, repl in pairs:
        if shell:
            text = _shell_quote(repl, text, token)
        else:
            text = text.replace(token, repl)
    return text


def load_config(slug, project_dir):
    path = os.path.join(project_dir, "continue.json")
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    return doc if isinstance(doc, dict) else None


def validate_command(command):
    """Lista não vazia de strings ou string não vazia; outro tipo é recusado."""
    if isinstance(command, str):
        return command.strip() != ""
    if isinstance(command, list):
        return bool(command) and all(isinstance(x, str) for x in command)
    return False


def safe_project_dir(slug):
    """Rejeita slug com path traversal/separador e confirma que fica em projects/."""
    if not slug or slug in (".", "..") or ".." in slug:
        return None
    if any(ch in slug for ch in ("/", "\\", ":", "\x00")):
        return None
    base = os.path.realpath(pt.PROJECTS_ROOT)
    cand = os.path.realpath(os.path.join(base, slug))
    if os.path.normcase(os.path.dirname(cand)) != os.path.normcase(base):
        return None
    return cand if os.path.isdir(cand) else None


def _pid_int(value):
    try:
        pid = int(value or 0)
    except (TypeError, ValueError):
        return 0
    return pid if pid > 0 else 0


def active_batch(progress_file):
    doc = pt.read_progress(progress_file)
    if not isinstance(doc, dict):
        return None
    if str(doc.get("status") or "running") not in ("running", "paused"):
        return None
    pid = _pid_int(doc.get("pid"))
    if pid and pt.pid_alive(pid) and pt.pid_is_runner(pid):
        return doc
    return None


def lock_path(project_dir):
    return os.path.join(project_dir, "logs", "batch.lock")


def _pid_alive_runner(pid):
    return bool(pid) and pt.pid_alive(pid) and pt.pid_is_runner(pid)


def acquire_lock(project_dir):
    """Lock exclusivo atômico (`O_CREAT|O_EXCL`); devolve o caminho ou ''."""
    path = lock_path(project_dir)
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        doc = {"pid": os.getpid(), "createdAt": pt.now_iso()}
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            holder = pt.read_progress(path)
            if isinstance(holder, dict) and _pid_alive_runner(_pid_int(holder.get("pid"))):
                return ""
            try:
                os.remove(path)
            except OSError:
                return ""
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        try:
            os.write(fd, json.dumps(doc).encode("utf-8"))
        finally:
            os.close(fd)
        return path
    except OSError:
        return ""


def release_lock(path):
    if not path:
        return
    try:
        holder = pt.read_progress(path)
        if isinstance(holder, dict) and _pid_int(holder.get("pid")) not in (0, os.getpid()):
            return
        os.remove(path)
    except OSError:
        pass


def prepare(slug, project_dir, progress_file):
    """Remove estado órfão e marca error progresso cujo dono não está vivo."""
    for f in (pt.control_path(progress_file), progress_file + ".hud.pid"):
        try:
            if not os.path.exists(f):
                continue
            if f.endswith(".hud.pid"):
                lock = pt.read_progress(f)
                if lock and pt.pid_alive(lock.get("pid")) and pt.pid_is_python(lock.get("pid")):
                    continue
            os.remove(f)
        except OSError:
            pass
    doc = pt.read_progress(progress_file)
    if isinstance(doc, dict) and str(doc.get("status") or "running") in ("running", "paused"):
        pid = _pid_int(doc.get("pid"))
        if not (pid and pt.pid_alive(pid) and pt.pid_is_runner(pid)):
            doc.update({
                "status": "error",
                "active": False,
                "stage": "Erro: o processo anterior encerrou sem concluir o lote",
                "errors": int(doc.get("errors") or 0) + 1,
                "updatedAt": pt.now_iso(),
            })
            try:
                pt.atomic_write(progress_file, doc)
            except Exception:
                pass
    pt.ensure_continue_bat(slug, base_dir=project_dir)


def selftest():
    import shutil
    import tempfile
    checks = []
    tmp = tempfile.mkdtemp(prefix="continue-test-")
    try:
        slug = "demo"
        proj = os.path.join(tmp, slug)
        os.makedirs(os.path.join(proj, "logs"))
        cmd = resolve_tokens(["{python}", "{root}", "{slug}", "{project}"], slug, proj, python="PY")
        checks.append(("tokens", cmd == ["PY", ROOT, slug, proj]))
        sh = resolve_tokens('"{python}" "{root}"', slug, proj, python="C:/a b/python.exe", shell=True)
        checks.append(("shell quotes", '"C:/a b/python.exe"' in sh))
        bat = pt.ensure_continue_bat(slug, base_dir=proj)
        content = open(bat, encoding="utf-8").read() if bat and os.path.exists(bat) else ""
        checks.append(("bat criado", bool(bat) and "continue_batch.py" in content
                       and '"%s"' % slug in content and "%~dp0" in content))
        checks.append(("sem config", load_config(slug, proj) is None))
        with open(os.path.join(proj, "continue.json"), "w", encoding="utf-8") as fh:
            json.dump({"command": ["{python}", "-c", "print(1)"]}, fh)
        checks.append(("config lida", (load_config(slug, proj) or {}).get("command", [None])[0] == "{python}"))
        checks.append(("comando invalido", validate_command(123) is False and validate_command([]) is False
                       and validate_command(["a", 2]) is False and validate_command("x") is True))
        checks.append(("slug traversal", safe_project_dir("../x") is None and safe_project_dir("a/b") is None))
        pf = os.path.join(proj, "logs", "progress.json")
        pt.atomic_write(pf, {"status": "running", "pid": os.getpid()})
        checks.append(("lote ativo detectado", bool(active_batch(pf))))
        pt.atomic_write(pf, {"status": "paused", "pid": 999999})
        checks.append(("pausado morto nao bloqueia", active_batch(pf) is None))
        pt.atomic_write(pf, {"status": "running", "pid": "abc"})
        checks.append(("pid nao numerico", active_batch(pf) is None))
        pt.write_control(pf, "pause")
        pt.atomic_write(pf + ".hud.pid", {"pid": 999999})
        pt.atomic_write(pf, {"status": "paused", "pid": 999999})
        prepare(slug, proj, pf)
        checks.append(("prepare limpa orfaos",
                       not os.path.exists(pt.control_path(pf)) and not os.path.exists(pf + ".hud.pid")))
        checks.append(("prepare marca morto", (pt.read_progress(pf) or {}).get("status") == "error"))
        lp = acquire_lock(proj)
        checks.append(("lock adquirido", bool(lp) and os.path.exists(lp)))
        checks.append(("lock exclusivo", acquire_lock(proj) == ""))
        release_lock(lp)
        checks.append(("lock liberado", not os.path.exists(lp)))
        pt.atomic_write(lp, {"pid": 999999, "createdAt": pt.now_iso()})
        lp2 = acquire_lock(proj)
        checks.append(("lock orfao recuperado", bool(lp2)))
        release_lock(lp2)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    failed = [name for name, good in checks if not good]
    print(json.dumps({"ok": not failed, "checks": len(checks), "failed": failed}, ensure_ascii=False))
    return 0 if not failed else 1


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument("slug", nargs="?")
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--register", nargs=argparse.REMAINDER, default=None,
                    help="cria/atualiza continue.json: --register <script.py> [args...]")
    ap.add_argument("--title", default="", help="titulo do lote (com --register)")
    ap.add_argument("--cwd", default="", help="cwd do lote (com --register)")
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    slug = str(a.slug or "").strip()
    if not slug:
        print("Uso: continue_batch.py <slug> [--register <script.py> [args...]]")
        return 2
    project_dir = safe_project_dir(slug)
    if not project_dir:
        print("Slug invalido ou projeto nao encontrado: %s" % slug)
        return 2
    if a.register:
        parts = [str(x) for x in a.register]
        script = parts[0]
        if script.endswith(".py"):
            rel = script if script.startswith(("{root}", "{project}")) else "{root}/" + script.replace("\\", "/").lstrip("./")
            command = ["{python}", "-X", "utf8", rel] + parts[1:]
        else:
            command = parts
        if not validate_command(command):
            print("Comando invalido para --register.")
            return 2
        pt.init_batch(slug, title=a.title or script, command=command, cwd=a.cwd)
        print(json.dumps({"slug": slug, "registered": True, "command": command,
                          "continueJson": os.path.join(project_dir, "continue.json")}, ensure_ascii=False))
        if a.dry:
            return 0
    progress_file = os.path.join(project_dir, "logs", "progress.json")
    running = active_batch(progress_file)
    if running:
        msg = ("Lote ja esta ativo neste projeto (PID %s, %s). Nada a iniciar."
               % (running.get("pid"), running.get("status")))
        if a.dry:
            print(json.dumps({"slug": slug, "active": True, "pid": running.get("pid"),
                              "status": running.get("status"), "message": msg}, ensure_ascii=False))
            return 0
        print(msg)
        pt.ensure_hud(progress_file)
        return 0
    try:
        cfg = load_config(slug, project_dir)
    except (json.JSONDecodeError, ValueError, OSError) as exc:
        print("continue.json invalido ou ilegivel em '%s': %s" % (project_dir, exc))
        return 2
    if not cfg or not cfg.get("command"):
        print("Sem comando de lote para '%s': crie %s com {\"command\": [...]}."
              % (slug, os.path.join(project_dir, "continue.json")))
        return 2
    if not validate_command(cfg.get("command")):
        print("Comando invalido em continue.json: 'command' deve ser string nao vazia ou lista de strings.")
        return 2
    use_shell = isinstance(cfg.get("command"), str)
    cmd = resolve_tokens(cfg["command"], slug, project_dir, shell=use_shell)
    cwd = resolve_tokens(cfg.get("cwd") or ROOT, slug, project_dir)
    if a.dry:
        print(json.dumps({"slug": slug, "cwd": cwd, "command": cmd,
                          "title": cfg.get("title") or ""}, ensure_ascii=False))
        return 0
    lock = acquire_lock(project_dir)
    if not lock:
        print("Outro lote esta iniciando/rodando neste projeto (logs/batch.lock). Nada a iniciar.")
        return 0
    try:
        prepare(slug, project_dir, progress_file)
        env = dict(os.environ)
        env["PYTHONIOENCODING"] = "utf-8"
        env.setdefault("PYTHONUTF8", "1")
        print("== Continuar traducao: %s%s" % (
            slug, (" - " + str(cfg.get("title"))) if cfg.get("title") else ""))
        try:
            return subprocess.run(cmd, cwd=cwd, env=env, shell=use_shell).returncode
        except KeyboardInterrupt:
            print("Interrompido pelo usuario.")
            return 130
        except OSError as exc:
            print("Falha ao iniciar o lote: %s" % exc)
            return 1
    finally:
        release_lock(lock)


if __name__ == "__main__":
    sys.exit(main())
