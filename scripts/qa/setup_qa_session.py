#!/usr/bin/env python3
"""Setup reproduzivel da sessao RDP paralela de QA (usuario local qa + tarefa
AutoLocalizeQA + runner scripts/qa/rdp_runner.py).

O modo `rdp` de `visual_qa_capture` conversa com o runner em 127.0.0.1:<port>
(padrao 47731), que roda dentro de uma sessao RDP do usuario local `qa` (tarefa
interativa AutoLocalizeQA, disparada no logon do qa). Este script deixa esse
setup reproduzivel em qualquer maquina/projeto:

  status   mostra usuario qa, sessao RDP, tarefa, ping do runner e processos
  up       verifica/cria o usuario `qa` (senha em temp/qa/qa_pass.txt), registra
           a tarefa AutoLocalizeQA apontando para scripts/qa/rdp_runner.py,
           fecha o Steam da sessao primaria (nao pode haver duas sessoes Steam
           ao mesmo tempo), abre o mstsc minimizado e espera o runner responder
  down     encerra o teste: fecha o jogo, faz logoff da sessao do `qa`, fecha o
           mstsc e reabre o Steam no usuario primario

Uso (Python do MCP):
  tools/env/Scripts/python.exe -X utf8 scripts/qa/setup_qa_session.py up
  tools/env/Scripts/python.exe -X utf8 scripts/qa/setup_qa_session.py down
  tools/env/Scripts/python.exe -X utf8 scripts/qa/setup_qa_session.py status

`up`/`down` precisam de administrador (criar usuario, registrar tarefa, logoff,
matar Steam); sem elevacao o script se reexecuta com UAC (--no-elevate desliga).
Parametros de outro projeto/jogo: --exe, --appid, --steam, --port, --user,
--task, --workdir (default <repo>/temp/qa).
"""
import argparse
import base64
import ctypes
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
RUNNER = os.path.join(HERE, "rdp_runner.py")
DEFAULT_STEAM = r"C:\Program Files (x86)\Steam\steam.exe"
RDP_GROUP_SID = "S-1-5-32-555"  # Usuarios da Area de Trabalho Remota
RDP_ADDRESS = "127.0.0.2"       # loopback alternativo que o RDP Wrapper aceita
STEAM_KILL_WAIT = 20.0

_LOGFILE = None


def say(msg):
    text = str(msg)
    print(text, flush=True)
    if _LOGFILE:
        try:
            with open(_LOGFILE, "a", encoding="utf-8") as f:
                f.write(text + "\n")
        except OSError:
            pass


class _Res:
    def __init__(self, rc=-1, out="", err=""):
        self.returncode, self.stdout, self.stderr = rc, out, err


def run(cmd, timeout=60):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=timeout)
    except Exception as exc:  # noqa: BLE001
        return _Res(-1, "", str(exc))


def ps(code, timeout=90):
    """Roda um script PowerShell por -EncodedCommand (sem problema de aspas)."""
    code = "$ProgressPreference='SilentlyContinue';" + code
    enc = base64.b64encode(code.encode("utf-16-le")).decode("ascii")
    return run(["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", enc], timeout=timeout)


def psq(s):
    return "'" + str(s).replace("'", "''") + "'"


def is_admin():
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:  # noqa: BLE001
        return False


def computer_name():
    return os.environ.get("COMPUTERNAME") or socket.gethostname()


def current_session():
    r = ps("(Get-Process -Id $PID).SessionId")
    try:
        return int(r.stdout.strip())
    except Exception:  # noqa: BLE001
        return None


# --------------------------------------------------------------------------- #
# sessao RDP / ping do runner
# --------------------------------------------------------------------------- #
def parse_sessions(text):
    out = []
    for line in text.splitlines():
        if "SESSIONNAME" in line.upper():
            continue
        parts = line.split()
        if len(parts) < 4:
            continue
        name = parts[0].lstrip(">")
        try:
            if parts[1].isdigit():
                user, sid, state = "", int(parts[1]), parts[2]
            else:
                user, sid, state = parts[1], int(parts[2]), parts[3]
        except (ValueError, IndexError):
            continue
        out.append({"name": name, "user": user, "id": sid, "state": state})
    return out


def sessions():
    return parse_sessions(run(["qwinsta"]).stdout)


def user_session(sess, user):
    for s in sess:
        if s["user"].lower() == user.lower():
            return s
    return None


def console_session(sess):
    for s in sess:
        if s["name"].lower() == "console":
            return s
    return None


def send_req(port, req, timeout=10.0):
    with socket.create_connection(("127.0.0.1", int(port)), timeout=float(timeout)) as s:
        s.settimeout(float(timeout))
        s.sendall((json.dumps(req) + "\n").encode("utf-8"))
        buf = b""
        while not buf.endswith(b"\n"):
            ch = s.recv(65536)
            if not ch:
                break
            buf += ch
    return json.loads(buf.decode("utf-8", "replace")) if buf else None


def ping(port, timeout=3.0):
    try:
        return send_req(port, {"cmd": "ping"}, timeout=timeout)
    except Exception:  # noqa: BLE001
        return None


def wait_ping(port, timeout, want_script=None):
    """Espera o runner responder; com want_script, exige que seja o runner deste repo."""
    end = time.time() + float(timeout)
    want = os.path.normcase(os.path.abspath(want_script)) if want_script else None
    while time.time() < end:
        p = ping(port)
        if p and p.get("ok"):
            if not want:
                return p
            if os.path.normcase(str(p.get("script") or "")) == want:
                return p
        time.sleep(2.0)
    return None


# --------------------------------------------------------------------------- #
# usuario qa
# --------------------------------------------------------------------------- #
def user_exists(user):
    return run(["net", "user", user]).returncode == 0


def read_password(c, create):
    legacy = os.path.join(c.root, "temp", "gujian", "qa_pass.txt")
    for p in (c.passfile, legacy):
        if os.path.isfile(p):
            pw = open(p, encoding="utf-8", errors="replace").read().strip()
            if pw:
                if p != c.passfile:
                    os.makedirs(os.path.dirname(c.passfile), exist_ok=True)
                    open(c.passfile, "w", encoding="utf-8", newline="").write(pw)
                    say("senha do qa: copiada de %s para %s" % (legacy, c.passfile))
                return pw
    if not create:
        return ""
    alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    pw = "".join(secrets.choice(alphabet) for _ in range(18))
    os.makedirs(os.path.dirname(c.passfile), exist_ok=True)
    open(c.passfile, "w", encoding="utf-8", newline="").write(pw)
    return pw


def ensure_user(c):
    comp = computer_name()
    member = comp + "\\" + c.user
    pw = ""
    if user_exists(c.user):
        say("usuario %s: OK (existe)" % c.user)
        pw = read_password(c, create=False)
    else:
        pw = read_password(c, create=True)
        code = (
            "$ErrorActionPreference='Stop';"
            "$pw = ConvertTo-SecureString %s -AsPlainText -Force;" % psq(pw)
            + "New-LocalUser -Name %s -Password $pw -FullName 'QA Session' "
              "-Description 'Sessao RDP de QA (AutoLocalize-MCP)' -PasswordNeverExpires -AccountNeverExpires | Out-Null;"
              % psq(c.user)
            + "Add-LocalGroupMember -SID %s -Member %s -ErrorAction SilentlyContinue;" % (psq(RDP_GROUP_SID), psq(member))
        )
        r = ps(code)
        if not user_exists(c.user):
            raise RuntimeError("falha ao criar o usuario %s: %s" % (c.user, (r.stdout + r.stderr).strip()[:400]))
        say("usuario %s: CRIADO (senha em %s)" % (c.user, c.passfile))
    # garante o grupo "Usuarios da Area de Trabalho Remota" (SID, independe do idioma)
    r = ps(
        "$m = Get-LocalGroupMember -SID %s -ErrorAction SilentlyContinue | Where-Object { $_.Name -like '*\\%s' };"
        "if (-not $m) { Add-LocalGroupMember -SID %s -Member %s; 'added' } else { 'present' }"
        % (psq(RDP_GROUP_SID), c.user, psq(RDP_GROUP_SID), psq(member))
    )
    say("grupo Remote Desktop Users (SID %s): %s" % (RDP_GROUP_SID, (r.stdout or r.stderr).strip()[:80]))
    return pw


# --------------------------------------------------------------------------- #
# tarefa AutoLocalizeQA
# --------------------------------------------------------------------------- #
def pythonw_path(c):
    p = os.path.join(c.workdir, "python", "pythonw.exe")
    if os.path.isfile(p):
        return p
    p2 = os.path.join(c.root, "tools", "env", "Scripts", "pythonw.exe")
    return p2 if os.path.isfile(p2) else sys.executable


def ensure_python(c):
    """O venv (`tools/env`) depende do Python base no perfil do usuario primario
    (C:\\Users\\<primario>), que o usuario `qa` nao le. O runner roda com uma copia
    do Python em <workdir>/python (acessivel ao qa; PIL/psutil vem do
    tools/env/Lib/site-packages pelo sys.path do runner)."""
    dst = os.path.join(c.workdir, "python")
    if os.path.isfile(os.path.join(dst, "pythonw.exe")):
        say("python do qa: OK (%s)" % os.path.join(dst, "pythonw.exe"))
        return dst
    src = c.qa_python or ""
    if not src:
        leg = os.path.join(c.root, "projects", "gujian-1", "work", "qa_python")
        if os.path.isfile(os.path.join(leg, "pythonw.exe")):
            src = leg
    if not src:
        home = ""
        cfgp = os.path.join(c.root, "tools", "env", "pyvenv.cfg")
        if os.path.isfile(cfgp):
            for line in open(cfgp, encoding="utf-8", errors="replace"):
                if line.lower().replace(" ", "").startswith("home="):
                    home = line.split("=", 1)[1].strip()
        if home and os.path.isfile(os.path.join(home, "pythonw.exe")):
            src = home
    if not src or not os.path.isfile(os.path.join(src, "pythonw.exe")):
        raise RuntimeError(
            "python acessivel ao usuario %s nao encontrado; copie um Python 3.x para %s "
            "(ou passe --qa-python <pasta>)" % (c.user, dst))
    os.makedirs(c.workdir, exist_ok=True)
    say("python do qa: copiando %s -> %s (uma vez)..." % (src, dst))
    r = run(["robocopy", src, dst, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP",
             "/XD", "__pycache__", "site-packages"], timeout=600)
    if r.returncode >= 8 or not os.path.isfile(os.path.join(dst, "pythonw.exe")):
        raise RuntimeError("falha ao copiar o python do qa: " + (r.stdout + r.stderr).strip()[:300])
    say("python do qa: OK (%s)" % dst)
    return dst


def runner_args(c):
    return '-X utf8 "%s" --root "%s" --port %d --exe "%s" --appid "%s" --steam "%s" --log "%s"' % (
        RUNNER, c.root, c.port, c.exe, c.appid, c.steam, os.path.join(c.workdir, "rdp_runner.log"))


def norm(s):
    return str(s or "").replace('"', "").replace("/", "\\").lower()


def task_info(c):
    code = (
        "$t = Get-ScheduledTask -TaskName %s -ErrorAction SilentlyContinue;"
        "if (-not $t) { 'null' } else { $a = $t.Actions | Select-Object -First 1;"
        " @{ task=$t.TaskName; state=[string]$t.State; exe=$a.Execute; args=$a.Arguments; wd=$a.WorkingDirectory;"
        "    user=$t.Principal.UserId; logon=[string]$t.Principal.LogonType; runlevel=[string]$t.Principal.RunLevel;"
        "    trigger=[string]$t.Triggers[0].CimClass.CimClassName } | ConvertTo-Json -Compress }" % psq(c.task)
    )
    out = ps(code).stdout.strip()
    if not out or out == "null":
        return None
    try:
        return json.loads(out)
    except ValueError:
        return None


def task_matches(info, c):
    if not info:
        return False
    if norm(info.get("exe")) != norm(pythonw_path(c)):
        return False
    if norm(info.get("args")) != norm(runner_args(c)):
        return False
    u = str(info.get("user") or "").lower()
    if not (u == c.user.lower() or u.endswith("\\" + c.user.lower())):
        return False
    if str(info.get("logon") or "").lower() != "interactive":
        return False
    return True


def ensure_task(c):
    cur = task_info(c)
    if task_matches(cur, c):
        say("tarefa %s: OK (AtLogOn %s, Interactive, runner em %s)" % (c.task, c.user, os.path.relpath(RUNNER, c.root)))
        return False
    member = computer_name() + "\\" + c.user
    code = (
        "$ErrorActionPreference='Stop';"
        "$action = New-ScheduledTaskAction -Execute %s -Argument %s -WorkingDirectory %s;"
        "$trigger = New-ScheduledTaskTrigger -AtLogOn -User %s;"
        "$princ = New-ScheduledTaskPrincipal -UserId %s -LogonType Interactive -RunLevel Limited;"
        "Register-ScheduledTask -TaskName %s -Action $action -Trigger $trigger -Principal $princ -Force | Out-Null;"
        "'registered'"
        % (psq(pythonw_path(c)), psq(runner_args(c)), psq(c.root), psq(member), psq(member), psq(c.task))
    )
    r = ps(code)
    if "registered" not in r.stdout:
        raise RuntimeError("falha ao registrar a tarefa %s: %s" % (c.task, (r.stdout + r.stderr).strip()[:400]))
    say("tarefa %s: CRIADA/ATUALIZADA (AtLogOn %s, Interactive)" % (c.task, member))
    return True


def start_task(c):
    ps("Start-ScheduledTask -TaskName %s" % psq(c.task))


def stop_runner(c):
    ps("Get-CimInstance Win32_Process -Filter \"Name='pythonw.exe' OR Name='python.exe'\" | "
       "Where-Object { $_.CommandLine -like '*rdp_runner.py*' } | "
       "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }")


# --------------------------------------------------------------------------- #
# mstsc
# --------------------------------------------------------------------------- #
RDP_TEMPLATE = """screen mode id:i:1
desktopwidth:i:1440
desktopheight:i:900
session bpp:i:32
full address:s:{addr}
username:s:{user}
prompt for credentials:i:0
promptcredentialonce:i:0
authentication level:i:0
enablecredsspsupport:i:1
audiomode:i:2
redirectclipboard:i:0
redirectprinters:i:0
redirectcomports:i:0
redirectsmartcards:i:0
redirectposdevices:i:0
drivestoredirect:s:
negotiate security layer:i:1
"""


def write_rdp(c):
    path = os.path.join(c.workdir, "qa_session.rdp")
    os.makedirs(c.workdir, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\r\n") as f:
        f.write(RDP_TEMPLATE.format(addr=RDP_ADDRESS, user=computer_name() + "\\" + c.user))
    return path


def mstsc_open(c):
    r = ps("Get-CimInstance Win32_Process -Filter \"Name='mstsc.exe'\" | "
           "Where-Object { $_.CommandLine -like '*qa_session.rdp*' } | "
           "ForEach-Object { $_.ProcessId }")
    return bool(r.stdout.strip())


def open_mstsc(c, password):
    path = write_rdp(c)
    if not password:
        raise RuntimeError("senha do usuario %s desconhecida: rode `up` (cria/le %s)" % (c.user, c.passfile))
    r = run(["cmdkey.exe", "/generic:TERMSRV/" + RDP_ADDRESS,
             "/user:" + computer_name() + "\\" + c.user, "/pass:" + password])
    if r.returncode != 0:
        say("aviso: cmdkey falhou: " + (r.stdout + r.stderr).strip()[:200])
    if mstsc_open(c):
        say("mstsc: ja esta aberto (%s)" % path)
        return
    r = ps("Start-Process -FilePath 'mstsc.exe' -ArgumentList %s -WindowStyle Minimized" % psq('"%s"' % path))
    msg = (r.stdout + r.stderr).strip()
    if msg and "CLIXML" not in msg:
        say("mstsc: " + msg[:200])
    say("mstsc: aberto minimizado (%s)" % path)


def close_mstsc(c):
    ps("Get-CimInstance Win32_Process -Filter \"Name='mstsc.exe'\" | "
       "Where-Object { $_.CommandLine -like '*qa_session.rdp*' } | "
       "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }")


# --------------------------------------------------------------------------- #
# Steam (so pode haver uma sessao Steam por vez)
# --------------------------------------------------------------------------- #
def steam_sessions():
    r = ps("Get-Process steam -ErrorAction SilentlyContinue | ForEach-Object { $_.SessionId }")
    return sorted({int(x) for x in r.stdout.split() if x.strip().isdigit()})


def kill_steam():
    run(["taskkill", "/F", "/IM", "steam.exe"], timeout=30)


def start_steam(c):
    if not os.path.isfile(c.steam):
        say("aviso: steam.exe nao encontrado em %s (use --steam)" % c.steam)
        return False
    if is_admin():
        # elevado -> explorer.exe inicia o Steam com o token normal do usuario primario
        subprocess.Popen(["explorer.exe", c.steam])
    else:
        subprocess.Popen([c.steam], cwd=os.path.dirname(c.steam))
    return True


def wait_steam(session_id, timeout=25.0):
    end = time.time() + timeout
    while time.time() < end:
        if session_id in steam_sessions():
            return True
        time.sleep(1.5)
    return False


# --------------------------------------------------------------------------- #
# comandos
# --------------------------------------------------------------------------- #
class Cfg:
    pass


def cfg_of(a):
    c = Cfg()
    c.root = os.path.abspath(a.root or ROOT)
    c.workdir = os.path.abspath(a.workdir or os.path.join(c.root, "temp", "qa"))
    c.passfile = os.path.abspath(a.pass_file or os.path.join(c.workdir, "qa_pass.txt"))
    c.user = a.user
    c.task = a.task
    c.port = int(a.port)
    c.exe = a.exe
    c.appid = str(a.appid or "")
    c.steam = a.steam or DEFAULT_STEAM
    c.qa_python = a.qa_python or ""
    return c


def cmd_status(c):
    say("== sessao RDP de QA ==")
    say("raiz: %s" % c.root)
    say("admin: %s" % ("sim" if is_admin() else "nao (up/down elevam via UAC)"))
    say("usuario %s: %s" % (c.user, "existe" if user_exists(c.user) else "NAO EXISTE"))
    if os.path.isfile(c.passfile):
        say("senha: %s" % c.passfile)
    else:
        say("senha: sem arquivo em %s" % c.passfile)
    sess = sessions()
    u = user_session(sess, c.user)
    co = console_session(sess)
    say("sessao %s: %s" % (c.user, ("id %d (%s)" % (u["id"], u["state"])) if u else "nao aberta"))
    say("sessao console: %s" % (("id %d (%s) usuario %s" % (co["id"], co["state"], co["user"] or "?")) if co else "nao encontrada"))
    say("mstsc (qa_session.rdp): %s" % ("aberto" if mstsc_open(c) else "fechado"))
    info = task_info(c)
    if info:
        say("tarefa %s: %s | %s %s" % (c.task, info.get("state"), info.get("exe"), info.get("args")))
        say("  principal: %s logon=%s runlevel=%s | trigger=%s" % (
            info.get("user"), info.get("logon"), info.get("runlevel"), info.get("trigger")))
    else:
        say("tarefa %s: nao encontrada ou sem permissao de leitura (rode elevado)" % c.task)
    p = ping(c.port)
    say("runner 127.0.0.1:%d: %s" % (c.port, json.dumps(p, ensure_ascii=False) if p else "SEM RESPOSTA"))
    say("python do qa: %s" % (os.path.join(c.workdir, "python", "pythonw.exe")
                                if os.path.isfile(os.path.join(c.workdir, "python", "pythonw.exe"))
                                else "nao copiado (up copia de projects/gujian-1/work/qa_python ou do Python base)"))
    ss = steam_sessions()
    say("steam: %s" % (("sessoes %s" % ss) if ss else "nao esta rodando"))
    return 0


def cmd_up(c):
    pw = ensure_user(c)
    if not pw and not user_exists(c.user):
        raise RuntimeError("senha do usuario %s desconhecida" % c.user)
    ensure_python(c)
    ensure_task(c)
    sess = sessions()
    u = user_session(sess, c.user)
    p = ping(c.port)

    if u is None:
        # vai abrir a sessao RDP: o Steam da sessao primaria precisa ser fechado antes
        co = console_session(sess)
        if co and co["id"] in steam_sessions():
            say("Steam rodando na sessao primaria (id %d): fechando (so pode haver uma sessao Steam)" % co["id"])
            kill_steam()
            time.sleep(2.0)
        open_mstsc(c, pw)
        say("aguardando a sessao RDP e o runner (ate 120 s)...")
        p = wait_ping(c.port, timeout=120, want_script=RUNNER)
        if not p:
            raise RuntimeError(
                "o runner nao respondeu em 127.0.0.1:%d. Veja o log %s; se a sessao %s existe, "
                "rode `up` de novo (ele inicia a tarefa)." % (c.port, os.path.join(c.workdir, "rdp_runner.log"), c.user))
    else:
        need = p is None or os.path.normcase(str(p.get("script") or "")) != os.path.normcase(RUNNER)
        if need:
            say("runner antigo/ausente na sessao %d: reiniciando pela tarefa %s" % (u["id"], c.task))
            stop_runner(c)
            time.sleep(1.0)
            start_task(c)
            p = wait_ping(c.port, timeout=40, want_script=RUNNER)
            if not p:
                raise RuntimeError("a tarefa %s nao subiu o runner (log: %s)" % (
                    c.task, os.path.join(c.workdir, "rdp_runner.log")))
    say("runner: OK -> " + json.dumps(p, ensure_ascii=False))
    say("sessao %s: id %d" % (c.user, (user_session(sessions(), c.user) or {}).get("id", "?")))
    return 0


def cmd_down(c):
    p = ping(c.port)
    if p and p.get("ok"):
        try:
            send_req(c.port, {"cmd": "close_game"}, timeout=30)
            say("jogo fechado via runner")
        except Exception as exc:  # noqa: BLE001
            say("aviso: close_game via runner falhou: %s" % exc)
    run(["taskkill", "/F", "/IM", c.exe], timeout=30)
    sess = sessions()
    u = user_session(sess, c.user)
    if u:
        say("encerrando a sessao %s (id %d)..." % (c.user, u["id"]))
        run(["logoff", str(u["id"])], timeout=30)
        end = time.time() + 30
        while time.time() < end and user_session(sessions(), c.user):
            time.sleep(1.5)
        if user_session(sessions(), c.user):
            say("aviso: a sessao %s ainda aparece em qwinsta" % c.user)
        else:
            say("sessao %s encerrada" % c.user)
    else:
        say("sessao %s: ja estava fechada" % c.user)
    close_mstsc(c)
    # espera o steam da sessao encerrada sumir
    end = time.time() + 20
    while time.time() < end and steam_sessions():
        time.sleep(1.5)
    cur = current_session()
    co = console_session(sessions())
    if co and cur is not None and co["id"] == cur:
        if co["id"] in steam_sessions():
            say("Steam: ja esta rodando na sessao primaria (id %d)" % co["id"])
        else:
            started = start_steam(c)
            if started:
                ok = wait_steam(co["id"], timeout=25)
                say("Steam: %s na sessao primaria (id %d)" % ("reaberto" if ok else "iniciando (nao apareceu em 25 s)", co["id"]))
    else:
        say("aviso: rode `down` na sessao primaria (console) para reabrir o Steam no usuario primario")
    return 0


def elevate(argv, c):
    """Reexecuta o script elevado (UAC) e espera; imprime o log ao final."""
    log = os.path.join(c.workdir, "setup.log")
    os.makedirs(c.workdir, exist_ok=True)
    open(log, "w", encoding="utf-8").close()
    pargs = subprocess.list2cmdline([os.path.abspath(__file__)] + argv + ["--no-elevate", "--log-file", log])
    code = "Start-Process -FilePath %s -ArgumentList %s -Verb RunAs -Wait" % (psq(sys.executable), psq(pargs))
    r = run(["powershell.exe", "-NoProfile", "-Command", code], timeout=600)
    if (r.stderr or "").strip():
        print("elevacao: " + r.stderr.strip()[:300], flush=True)
    try:
        with open(log, encoding="utf-8", errors="replace") as f:
            text = f.read().strip()
        if text:
            print(text, flush=True)
    except OSError:
        pass
    return 0 if os.path.getsize(log) > 0 and "ERRO" not in text else 1


def main(argv=None):
    global _LOGFILE
    ap = argparse.ArgumentParser(description="Setup da sessao RDP de QA (usuario qa + tarefa AutoLocalizeQA + runner)")
    ap.add_argument("cmd", nargs="?", default="status", choices=["status", "up", "down"])
    ap.add_argument("--user", default="qa")
    ap.add_argument("--task", default="AutoLocalizeQA")
    ap.add_argument("--port", type=int, default=47731)
    ap.add_argument("--exe", default="GuJian.exe", help="executavel do jogo na sessao de QA")
    ap.add_argument("--appid", default="570780", help="AppID do Steam (vazio = nao usa -applaunch)")
    ap.add_argument("--steam", default=DEFAULT_STEAM)
    ap.add_argument("--root", default="")
    ap.add_argument("--workdir", default="", help="pasta de trabalho (default <repo>/temp/qa)")
    ap.add_argument("--pass-file", default="")
    ap.add_argument("--qa-python", default="", help="pasta de um Python acessivel ao usuario qa (copiada para <workdir>/python)")
    ap.add_argument("--no-elevate", action="store_true")
    ap.add_argument("--log-file", default="", help=argparse.SUPPRESS)
    a = ap.parse_args(argv)
    c = cfg_of(a)
    if a.log_file:
        _LOGFILE = a.log_file
    if a.cmd in ("up", "down") and os.name == "nt" and not is_admin() and not a.no_elevate:
        return elevate([a.cmd] + [x for x in (["--user", a.user, "--task", a.task, "--port", str(a.port),
                                              "--exe", a.exe, "--appid", a.appid, "--steam", a.steam,
                                              "--root", c.root, "--workdir", c.workdir,
                                              "--pass-file", c.passfile, "--qa-python", c.qa_python])], c)
    try:
        if a.cmd == "up":
            return cmd_up(c)
        if a.cmd == "down":
            return cmd_down(c)
        return cmd_status(c)
    except Exception as exc:  # noqa: BLE001
        say("ERRO: %s" % exc)
        return 1


if __name__ == "__main__":
    sys.exit(main())
