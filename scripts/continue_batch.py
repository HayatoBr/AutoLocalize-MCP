#!/usr/bin/env python3
"""Inicia/retoma o lote de tradução de um projeto (alvo do continuar_traducao.bat).

Cada projeto descreve o próprio comando em `projects/<slug>/continue.json`:

    {
      "title": "MT hy-mt1.5 (todos os lotes)",
      "command": ["{python}", "-X", "utf8", "{root}/temp/gujian/run_mt_hy_all.py"]
    }

`command` pode ser lista (sem shell) ou string (shell). Tokens: `{python}`
(interpretador atual), `{root}` (raiz do AutoLocalize-MCP), `{slug}` e
`{project}` (pasta do projeto). `cwd` é opcional (default: raiz).

O `.bat` `projects/<slug>/continuar_traducao.bat` é criado automaticamente pelo
MCP (`createProject` / `ensure_continue_bat`). Este launcher:
- não deixa dois lotes no mesmo projeto: se o `progress.json` tem PID vivo
  (`running`/`paused`), só garante o HUD e sai;
- remove pedido de pausa/lock órfãos antes de começar;
- roda o comando no console atual (o .bat mostra o log) e devolve o exit code.

Uso: continue_batch.py <slug> [--dry] [--selftest]
"""
import argparse
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if os.path.join(ROOT, "scripts") not in sys.path:
    sys.path.insert(0, os.path.join(ROOT, "scripts"))
import progress_tracker as pt  # noqa: E402


def resolve_tokens(value, slug, project_dir, python=None):
    python = python or sys.executable
    if isinstance(value, list):
        return [resolve_tokens(v, slug, project_dir, python) for v in value]
    text = str(value)
    return (text.replace("{python}", python).replace("{root}", ROOT)
                .replace("{project}", project_dir).replace("{slug}", slug))


def load_config(slug, project_dir):
    path = os.path.join(project_dir, "continue.json")
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    return doc if isinstance(doc, dict) else None


def active_batch(progress_file):
    doc = pt.read_progress(progress_file)
    if not doc or str(doc.get("status") or "running") not in ("running", "paused"):
        return None
    pid = int(doc.get("pid") or 0)
    if pid and pt.pid_alive(pid):
        return doc
    return None


def prepare(slug, project_dir, progress_file):
    """Remove estado órfão (controle de pausa, lock do HUD morto)."""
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
        bat = pt.ensure_continue_bat(slug, base_dir=proj)
        content = open(bat, encoding="utf-8").read() if bat and os.path.exists(bat) else ""
        checks.append(("bat criado", bool(bat) and "continue_batch.py" in content
                       and slug in content and "%~dp0" in content))
        checks.append(("sem config", load_config(slug, proj) is None))
        with open(os.path.join(proj, "continue.json"), "w", encoding="utf-8") as fh:
            json.dump({"command": ["{python}", "-c", "print(1)"]}, fh)
        checks.append(("config lida", (load_config(slug, proj) or {}).get("command", [None])[0] == "{python}"))
        pf = os.path.join(proj, "logs", "progress.json")
        pt.atomic_write(pf, {"status": "running", "pid": os.getpid()})
        checks.append(("lote ativo detectado", bool(active_batch(pf))))
        pt.atomic_write(pf, {"status": "paused", "pid": 999999})
        checks.append(("pausado morto nao bloqueia", active_batch(pf) is None))
        pt.write_control(pf, "pause")
        pt.atomic_write(pf + ".hud.pid", {"pid": 999999})
        prepare(slug, proj, pf)
        checks.append(("prepare limpa orfaos",
                       not os.path.exists(pt.control_path(pf)) and not os.path.exists(pf + ".hud.pid")))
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
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    slug = str(a.slug or "").strip()
    if not slug:
        print("Uso: continue_batch.py <slug>")
        return 2
    project_dir = os.path.join(ROOT, "projects", slug)
    if not os.path.isdir(project_dir):
        print("Projeto nao encontrado: %s" % project_dir)
        return 2
    progress_file = os.path.join(project_dir, "logs", "progress.json")
    running = active_batch(progress_file)
    if running:
        print("Lote ja esta ativo neste projeto (PID %s, %s). Nada a iniciar."
              % (running.get("pid"), running.get("status")))
        if not a.dry:
            pt.ensure_hud(progress_file)
        return 0
    cfg = load_config(slug, project_dir)
    if not cfg or not cfg.get("command"):
        print("Sem comando de lote para '%s': crie %s com {\"command\": [...]}."
              % (slug, os.path.join(project_dir, "continue.json")))
        return 2
    use_shell = isinstance(cfg.get("command"), str)
    cmd = resolve_tokens(cfg["command"], slug, project_dir)
    cwd = resolve_tokens(cfg.get("cwd") or ROOT, slug, project_dir)
    if a.dry:
        print(json.dumps({"slug": slug, "cwd": cwd, "command": cmd,
                          "title": cfg.get("title") or ""}, ensure_ascii=False))
        return 0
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


if __name__ == "__main__":
    sys.exit(main())
