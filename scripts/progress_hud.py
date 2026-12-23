#!/usr/bin/env python3
"""HUD nativo de progresso dos lotes de tradução (texto e textura).

Janela compacta (540x360) no canto inferior direito, tema escuro, lendo
`progress.json` a cada 300 ms. O MCP nunca fala com esta janela: ele escreve o
arquivo (`src/progress-tracker.js` / `scripts/progress_tracker.py`) e dispara
este script `detached` com stdio ignorado, então o servidor stdio não bloqueia.

Uso:
    pythonw scripts/progress_hud.py --progress-file projects/<slug>/logs/progress.json
    python  scripts/progress_hud.py --progress-file <f> --dry-run    # imprime o estado e sai
    python  scripts/progress_hud.py --selftest                        # sem janela, sem GPU

`AUTOLOCALIZE_NO_HUD=1` (ou rodar sob `npm test`) não abre janela nenhuma.
Fecha sozinho 8 s depois de `status` virar `completed`/`error`, a menos que
"Manter aberto" esteja marcado. "Sempre no topo" é o default (toggle na janela).

Botão **Pausar/Continuar** (v0.39.0): a janela grava `{"action": "pause"}` ou
`{"action": "resume"}` em `<progress>.control.json`; o lote (com `canPause: true`
no `progress.json`) entra em `status: "paused"` após o item atual e só segue
quando vê `resume`. Pausado não conta como parado e não fecha a janela.

Lote que morre não deixa a janela pendurada: se o `pid` que escreve o arquivo
não existe mais, ou se o `updatedAt` parou de avançar por mais de
`--stall-seconds` (env `AUTOLOCALIZE_HUD_STALL`, default 300 s), a janela mostra
`PARADO`/`ERRO` e fecha em 8 s; no caso do processo morto ela também grava
`status: "error"` no arquivo (senão ele ficaria "running" para sempre).
"""
import argparse
import json
import os
import sys
import time

POLL_MS = 300
CLOSE_AFTER_SEC = 8
STALL_SECONDS = 300
HUD_SIZE = (540, 360)

# Tema escuro (o mesmo em toda a janela; sem dependência de ttk theme externo).
BG = "#12151a"
PANEL = "#1b2028"
BORDER = "#2b333f"
FG = "#e8eef6"
MUTED = "#8b97a8"
ACCENT = "#4cc38a"
WARN = "#e0a458"
ERR = "#e06c75"
BADGE_BG = "#1f3830"


def hud_disabled():
    """Espelho da regra do JS: env explícita ou suíte de testes."""
    if str(os.environ.get("AUTOLOCALIZE_NO_HUD", "")).strip() == "1":
        return True
    if str(os.environ.get("npm_lifecycle_event", "")) == "test":
        return True
    return False


def read_state(path):
    try:
        with open(path, encoding="utf-8") as fh:
            doc = json.load(fh)
        return doc if isinstance(doc, dict) else None
    except Exception:
        return None


def now_iso():
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def state_age(state, now=None):
    """Segundos desde `updatedAt` (None quando o campo não dá para ler)."""
    from datetime import datetime, timezone
    raw = str((state or {}).get("updatedAt") or (state or {}).get("startedAt") or "")
    if not raw:
        return None
    try:
        stamp = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except Exception:
        return None
    return max(0.0, ((now or datetime.now(timezone.utc)) - stamp).total_seconds())


def pid_alive(pid):
    """O processo que escreve o progresso ainda existe?"""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes
        handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)  # QUERY_LIMITED
        if not handle:
            return False
        try:
            code = ctypes.c_ulong()
            ok = ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
            return bool(ok) and code.value == 259  # STILL_ACTIVE
        finally:
            ctypes.windll.kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def health(state, stall_seconds=STALL_SECONDS):
    """Estado real do lote: `running`, `dead`, `stalled`, `done` ou `missing`."""
    if not state:
        return {"state": "missing", "detail": "sem arquivo de progresso", "age": None}
    status = str(state.get("status") or "running")
    age = state_age(state)
    pid = int(state.get("pid") or 0)
    if status == "paused":
        if pid and not pid_alive(pid):
            return {"state": "dead", "pid": pid, "age": age, "detail": f"processo {pid} encerrou"}
        return {"state": "paused", "pid": pid, "age": age, "detail": ""}
    if status in ("completed", "error"):
        return {"state": "done", "status": status, "detail": "", "age": age}
    if pid and not pid_alive(pid):
        return {"state": "dead", "pid": pid, "age": age, "detail": f"processo {pid} encerrou"}
    limit = max(1.0, float(stall_seconds or STALL_SECONDS))
    if age is not None and age > limit:
        return {"state": "stalled", "pid": pid, "age": age, "detail": f"sem progresso há {int(age)} s"}
    return {"state": "running", "pid": pid, "age": age, "detail": ""}


def control_path(progress_file):
    """Arquivo HUD -> lote (`pause`/`resume`)."""
    return (str(progress_file) + ".control.json") if progress_file else ""


def write_control(progress_file, action):
    if not progress_file:
        return False
    try:
        tmp = control_path(progress_file) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump({"action": str(action or ""), "at": now_iso()}, fh)
        os.replace(tmp, control_path(progress_file))
        return True
    except Exception:
        return False


def mark_failed(path, detail):
    """Grava `status: error` no arquivo quando o processo do lote morreu."""
    doc = read_state(path)
    if not doc or str(doc.get("status") or "running") not in ("running", "paused"):
        return False
    doc.update({
        "status": "error",
        "active": False,
        "stage": "Erro: " + str(detail or "processo encerrou")[:180],
        "errors": int(doc.get("errors") or 0) + 1,
        "updatedAt": now_iso(),
    })
    try:
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(doc, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, path)
        return True
    except Exception:
        return False


def percent(current, total):
    try:
        c = max(0.0, float(current or 0))
        t = max(0.0, float(total or 0))
    except (TypeError, ValueError):
        return 0.0
    if t <= 0:
        return 0.0
    return round(min(100.0, c / t * 100.0), 1)


def eta_seconds(current, total, elapsed_seconds):
    try:
        c = max(0.0, float(current or 0))
        t = max(0.0, float(total or 0))
        s = max(0.0, float(elapsed_seconds or 0))
    except (TypeError, ValueError):
        return 0
    if c <= 0 or s <= 0 or t <= c:
        return 0
    return int(round((t - c) / (c / (s / 60.0)) * 60.0))


def fmt_eta(seconds):
    sec = int(max(0, seconds or 0))
    if sec <= 0:
        return "—"
    if sec < 60:
        return f"{sec} s"
    minutes, sec = divmod(sec, 60)
    if minutes < 60:
        return f"{minutes} min {sec:02d} s"
    hours, minutes = divmod(minutes, 60)
    return f"{hours} h {minutes:02d} min"


def fmt_rate(value):
    try:
        return f"{float(value or 0):.1f}"
    except (TypeError, ValueError):
        return "0.0"


def clip(text, limit=180):
    flat = " ".join(str(text or "").replace("\r", " ").replace("\n", " ").split())
    return flat if len(flat) <= limit else flat[:limit - 1] + "…"


def summarize(state, stall_seconds=STALL_SECONDS):
    """Resumo serializável (usado por --dry-run/--selftest)."""
    if not state:
        return {"ok": False, "reason": "sem-progresso"}
    started = state.get("startedAt") or ""
    elapsed = 0
    if started:
        try:
            from datetime import datetime
            elapsed = (datetime.now().astimezone() - datetime.fromisoformat(started.replace("Z", "+00:00"))).total_seconds()
        except Exception:
            elapsed = 0
    current, total = state.get("current"), state.get("total")
    return {
        "ok": True,
        "status": state.get("status"),
        "active": state.get("active"),
        "taskType": state.get("taskType"),
        "projectSlug": state.get("projectSlug"),
        "title": state.get("title"),
        "stage": state.get("stage"),
        "activeModel": state.get("activeModel"),
        "current": current,
        "total": total,
        "percent": state.get("percent", percent(current, total)),
        "itemsPerMin": state.get("itemsPerMin", 0),
        "etaSeconds": state.get("etaSeconds", eta_seconds(current, total, elapsed)),
        "previewSource": state.get("previewSource"),
        "previewTarget": state.get("previewTarget"),
        "previewImagePath": state.get("previewImagePath"),
        "canPause": bool(state.get("canPause")),
        "health": health(state, stall_seconds),
    }


class ProgressHud:
    """Janela única: lê o arquivo a cada POLL_MS e reflete o estado do lote."""

    def __init__(self, root, progress_file, lock_file="", stall_seconds=STALL_SECONDS):
        self.root = root
        self.path = progress_file
        self.lock_file = lock_file
        self.stall_seconds = stall_seconds
        self.state = read_state(progress_file) or {}
        self.close_at = None
        self._pending = ""
        self._finalized = False
        self._thumb_key = None
        self._thumb_ref = None
        self._build()
        self._render()
        self.root.after(POLL_MS, self._poll)

    # ---------- layout ----------
    def _build(self):
        from tkinter import ttk, BooleanVar

        root = self.root
        root.title("AutoLocalize — Progresso")
        root.configure(bg=BG)
        root.resizable(False, False)
        self.topmost_var = BooleanVar(value=True)
        self.keep_open_var = BooleanVar(value=False)

        style = ttk.Style(root)
        try:
            style.theme_use("clam")
        except Exception:
            pass
        style.configure("Hud.Horizontal.TProgressbar", troughcolor=PANEL, background=ACCENT,
                        bordercolor=PANEL, lightcolor=ACCENT, darkcolor=ACCENT, thickness=10)

        header = tk_frame(root, BG)
        header.pack(fill="x", padx=14, pady=(12, 2))
        self.project_label = tk_label(header, "—", 10, MUTED, BG, "w")
        self.project_label.pack(side="left")
        self.task_label = tk_label(header, "", 9, MUTED, BG, "e")
        self.task_label.pack(side="right")

        self.title_label = tk_label(root, "Aguardando o lote…", 13, FG, BG, "w", bold=True)
        self.title_label.pack(fill="x", padx=14)

        self.model_label = tk_label(root, "", 9, ACCENT, BADGE_BG, "w")
        self.model_label.pack(fill="x", padx=14, pady=(6, 8), ipady=4, ipadx=6)

        self.bar = ttk.Progressbar(root, style="Hud.Horizontal.TProgressbar",
                                   orient="horizontal", mode="determinate", maximum=100)
        self.bar.pack(fill="x", padx=14)

        stats = tk_frame(root, BG)
        stats.pack(fill="x", padx=14, pady=(6, 2))
        self.count_label = tk_label(stats, "0 / 0", 10, FG, BG, "w")
        self.count_label.pack(side="left")
        self.pct_label = tk_label(stats, "0,0%", 10, ACCENT, BG, "e")
        self.pct_label.pack(side="right")
        self.rate_label = tk_label(stats, "", 9, MUTED, BG, "e")
        self.rate_label.pack(side="right", padx=(0, 12))

        self.stage_label = tk_label(root, "", 9, MUTED, BG, "w")
        self.stage_label.pack(fill="x", padx=14, pady=(2, 6))

        card = tk_frame(root, PANEL, highlightbackground=BORDER, highlightthickness=1)
        card.pack(fill="both", expand=True, padx=14, pady=(0, 8))
        self.preview_caption = tk_label(card, "Prévia", 8, MUTED, PANEL, "w")
        self.preview_caption.pack(fill="x", padx=10, pady=(7, 2))
        self.thumb_label = tk_label(card, "", 8, MUTED, PANEL, "center")
        self.orig_caption = tk_label(card, "ORIGINAL", 8, MUTED, PANEL, "w")
        self.orig_label = tk_label(card, "—", 9, MUTED, PANEL, "w", wrap=492)
        self.tgt_caption = tk_label(card, "PT-BR", 8, ACCENT, PANEL, "w")
        self.tgt_label = tk_label(card, "—", 10, FG, PANEL, "w", wrap=492)
        for widget in (self.orig_caption, self.orig_label, self.tgt_caption, self.tgt_label):
            widget.pack(fill="x", padx=10)

        footer = tk_frame(root, BG)
        footer.pack(fill="x", padx=14, pady=(0, 10))
        self.status_label = tk_label(footer, "", 9, MUTED, BG, "w")
        self.status_label.pack(side="left")
        from tkinter import Checkbutton
        self.keep_btn = Checkbutton(footer, text="Manter aberto", variable=self.keep_open_var,
                                    bg=BG, fg=MUTED, activebackground=BG, activeforeground=FG,
                                    selectcolor=PANEL, bd=0, highlightthickness=0, font=("Segoe UI", 8))
        self.keep_btn.pack(side="right")
        self.top_btn = Checkbutton(footer, text="Sempre no topo", variable=self.topmost_var,
                                   command=self._toggle_topmost, bg=BG, fg=MUTED,
                                   activebackground=BG, activeforeground=FG, selectcolor=PANEL,
                                   bd=0, highlightthickness=0, font=("Segoe UI", 8))
        self.top_btn.pack(side="right", padx=(0, 8))
        from tkinter import Button
        self.pause_btn = Button(footer, text="Pausar", command=self._toggle_pause,
                                bg=BORDER, fg=FG, activebackground=PANEL, activeforeground=FG,
                                disabledforeground=MUTED, bd=0, highlightthickness=0, relief="flat",
                                font=("Segoe UI", 9, "bold"), padx=12, pady=3, cursor="hand2")
        self.pause_btn.pack(side="right", padx=(0, 8))

        root.attributes("-topmost", True)
        root.update_idletasks()
        width, height = HUD_SIZE
        screen_w = root.winfo_screenwidth()
        screen_h = root.winfo_screenheight()
        root.geometry(f"{width}x{height}+{max(0, screen_w - width - 24)}+{max(0, screen_h - height - 64)}")
        root.protocol("WM_DELETE_WINDOW", self.close)

    def _toggle_topmost(self):
        try:
            self.root.attributes("-topmost", bool(self.topmost_var.get()))
        except Exception:
            pass

    def _toggle_pause(self):
        """Pausar/Continuar: grava o pedido em `<progress>.control.json`."""
        doc = health(self.state or {}, self.stall_seconds)
        if doc["state"] == "paused":
            action = "resume"
        elif doc["state"] == "running":
            action = "pause"
        else:
            return
        if write_control(self.path, action):
            self._pending = action
            self._render()

    # ---------- loop ----------
    def _poll(self):
        state = read_state(self.path)
        if state is not None:
            self.state = state
        self._render()
        if self.close_at is not None and not self.keep_open_var.get():
            if time.monotonic() >= self.close_at:
                self.close()
                return
        self.root.after(POLL_MS, self._poll)

    def _render(self):
        state = self.state or {}
        title = state.get("title") or "Aguardando o lote…"
        project = state.get("projectSlug") or "modo legado"
        task = {"text_batch": "texto", "texture_batch": "texturas", "texture": "textura"}.get(
            state.get("taskType"), state.get("taskType") or "")
        model = state.get("activeModel") or ""
        current = int(state.get("current") or 0)
        total = int(state.get("total") or 0)
        pct = state.get("percent")
        pct = percent(current, total) if pct is None else float(pct)
        status = state.get("status") or "running"
        doc = health(state, self.stall_seconds)
        if doc["state"] == "running":
            self._finalized = False

        self.title_label.configure(text=clip(title, 58))
        self.project_label.configure(text=f"{project}  ·  {task}".strip(" ·"))
        self.task_label.configure(text=status.upper())
        if model:
            self.model_label.configure(text=f"GPU  ·  {model}")
        else:
            self.model_label.configure(text="")

        self.bar["value"] = max(0.0, min(100.0, pct))
        self.count_label.configure(text=f"{current} / {total if total else '—'}")
        self.pct_label.configure(text=f"{pct:.1f}%".replace(".", ","))
        rate = float(state.get("itemsPerMin") or 0)
        eta = int(state.get("etaSeconds") or 0)
        self.rate_label.configure(text=f"{fmt_rate(rate)} itens/min   ETA {fmt_eta(eta)}")

        stage = state.get("stage") or ""
        errors = int(state.get("errors") or 0)
        warnings = int(state.get("warnings") or 0)
        if errors or warnings:
            stage = f"{stage}   ·   {errors} erro(s)   ·   {warnings} aviso(s)".strip()
        self.stage_label.configure(text=clip(stage, 90),
                                   fg=ERR if errors else (WARN if warnings else MUTED))

        self._render_preview(state)

        can_pause = bool(state.get("canPause")) or status == "paused"
        if self._pending:
            acked = ((self._pending == "pause" and status == "paused")
                     or (self._pending == "resume" and status == "running"))
            if acked or doc["state"] in ("dead", "done") or not can_pause:
                self._pending = ""
        if not can_pause:
            self.pause_btn.configure(text="Pausar", state="disabled", bg=PANEL, fg=MUTED, cursor="")
        elif self._pending == "pause":
            self.pause_btn.configure(text="Pausando…", state="disabled", bg=PANEL, fg=MUTED, cursor="")
        elif self._pending == "resume":
            self.pause_btn.configure(text="Continuando…", state="disabled", bg=PANEL, fg=MUTED, cursor="")
        elif status == "paused":
            self.pause_btn.configure(text="Continuar", state="normal", bg=ACCENT, fg="#0d1117", cursor="hand2")
        else:
            self.pause_btn.configure(text="Pausar", state="normal", bg=BORDER, fg=FG, cursor="hand2")

        if doc["state"] == "done":
            self.status_label.configure(
                text=("Concluído — fecha em 8 s" if status == "completed" else "Erro — fecha em 8 s"),
                fg=ERR if status == "error" else ACCENT)
            self.task_label.configure(text=status.upper(), fg=ERR if status == "error" else ACCENT)
            if self.close_at is None:
                self.close_at = time.monotonic() + CLOSE_AFTER_SEC
        elif doc["state"] == "dead":
            if not self._finalized:
                self._finalized = True
                mark_failed(self.path, doc.get("detail"))
            self.stage_label.configure(text=clip(f"Sem lote vivo · {doc.get('detail')}", 90), fg=ERR)
            self.status_label.configure(text="Interrompido — fecha em 8 s", fg=ERR)
            self.task_label.configure(text="ERRO", fg=ERR)
            if self.close_at is None:
                self.close_at = time.monotonic() + CLOSE_AFTER_SEC
        elif doc["state"] == "stalled":
            self.status_label.configure(
                text=f"Sem progresso há {int(doc.get('age') or 0)} s — fecha em 8 s", fg=WARN)
            self.task_label.configure(text="PARADO", fg=WARN)
            if self.close_at is None:
                self.close_at = time.monotonic() + CLOSE_AFTER_SEC
        elif doc["state"] == "paused":
            self.status_label.configure(text="Pausado — use Continuar", fg=WARN)
            self.task_label.configure(text="PAUSADO", fg=WARN)
            self.close_at = None
        elif doc["state"] == "missing":
            self.title_label.configure(text="Aguardando arquivo de progresso…")
            self.status_label.configure(text="Aguardando arquivo de progresso…", fg=MUTED)
            self.task_label.configure(text="AGUARDANDO", fg=MUTED)
            self.close_at = None
        else:
            self.status_label.configure(text="Atualiza a cada 300 ms", fg=MUTED)
            self.task_label.configure(fg=MUTED)
            self.close_at = None

    def _render_preview(self, state):
        image_path = state.get("previewImagePath") or ""
        source = clip(state.get("previewSource") or "", 170)
        target = clip(state.get("previewTarget") or "", 190)
        # Só troca o texto pela miniatura se a imagem carregar de verdade; sem
        # Pillow (ou arquivo inválido) o fallback de texto continua visível.
        if image_path and os.path.exists(image_path) and self._load_thumb(image_path):
            self.preview_caption.configure(text=f"Textura  ·  {os.path.basename(image_path)}")
            for widget in (self.orig_caption, self.orig_label, self.tgt_caption, self.tgt_label):
                widget.pack_forget()
            self.thumb_label.pack(fill="x", padx=10, pady=(2, 8))
            return
        self.thumb_label.pack_forget()
        self.preview_caption.configure(text="Última fala concluída" if (source or target) else "Prévia")
        self.orig_caption.pack(fill="x", padx=10)
        self.orig_label.configure(text=source or "—")
        self.orig_label.pack(fill="x", padx=10, pady=(0, 4))
        self.tgt_caption.pack(fill="x", padx=10)
        self.tgt_label.configure(text=target or "—")
        self.tgt_label.pack(fill="x", padx=10)

    def _load_thumb(self, path):
        """Miniatura via PIL quando disponível; sem PIL cai no texto da prévia."""
        try:
            from PIL import Image, ImageTk
        except Exception:
            return False
        try:
            key = (path, os.path.getmtime(path))
            if key == self._thumb_key and self._thumb_ref is not None:
                return True
            image = Image.open(path).convert("RGBA")
            image.thumbnail((492, 96))
            self._thumb_ref = ImageTk.PhotoImage(image)
            self._thumb_key = key
            self.thumb_label.configure(image=self._thumb_ref, text="")
            return True
        except Exception:
            return False

    def close(self):
        try:
            if self.lock_file and os.path.exists(self.lock_file):
                try:
                    with open(self.lock_file, encoding="utf-8") as fh:
                        pid = int(json.load(fh).get("pid") or 0)
                except Exception:
                    pid = 0
                if not pid or pid == os.getpid():
                    os.remove(self.lock_file)
        except Exception:
            pass
        try:
            self.root.destroy()
        except Exception:
            pass


# ---------- helpers de widget (tkinter sem enfeite) ----------
def tk_frame(parent, bg, **kw):
    import tkinter as tk
    return tk.Frame(parent, bg=bg, bd=0, **kw)


def tk_label(parent, text, size, fg, bg, anchor, bold=False, wrap=0):
    import tkinter as tk
    return tk.Label(parent, text=text, fg=fg, bg=bg, anchor=anchor, justify="left",
                    font=("Segoe UI", size, "bold" if bold else "normal"), bd=0,
                    highlightthickness=0, wraplength=wrap)


def selftest(progress_file=""):
    """Sem janela: valida percentual/ETA e a leitura do arquivo de progresso."""
    checks = []
    checks.append(("percent 145/1200", percent(145, 1200) == 12.1))
    checks.append(("percent sem total", percent(3, 0) == 0.0))
    checks.append(("eta 145/1200 em 226 s", 1600 <= eta_seconds(145, 1200, 226.0) <= 1700))
    checks.append(("eta concluído", eta_seconds(1200, 1200, 300) == 0))
    checks.append(("fmt_eta min", fmt_eta(1648) == "27 min 28 s"))
    checks.append(("fmt_eta zero", fmt_eta(0) == "—"))
    checks.append(("hud_disabled lê env", hud_disabled() == (os.environ.get("AUTOLOCALIZE_NO_HUD", "").strip() == "1")))
    checks.append(("pid_alive self", pid_alive(os.getpid()) is True))
    checks.append(("pid_alive morto", pid_alive(999999) is False))
    checks.append(("health running", health({"status": "running", "pid": os.getpid(), "updatedAt": now_iso()}, 60)["state"] == "running"))
    checks.append(("health pid morto", health({"status": "running", "pid": 999999, "updatedAt": now_iso()}, 60)["state"] == "dead"))
    checks.append(("health parado", health({"status": "running", "pid": os.getpid(), "updatedAt": "2020-01-01T00:00:00.000Z"}, 60)["state"] == "stalled"))
    checks.append(("health concluído", health({"status": "completed", "pid": 999999}, 60)["state"] == "done"))
    checks.append(("health pausado", health({"status": "paused", "pid": os.getpid(), "updatedAt": "2020-01-01T00:00:00.000Z"}, 60)["state"] == "paused"))
    checks.append(("health pausado pid morto", health({"status": "paused", "pid": 999999, "updatedAt": now_iso()}, 60)["state"] == "dead"))
    import tempfile
    fd, tmpc = tempfile.mkstemp(suffix=".json")
    os.close(fd)
    os.remove(tmpc)
    try:
        wrote = write_control(tmpc, "pause")
        ctl = read_state(control_path(tmpc)) or {}
        checks.append(("controle pause gravado", wrote and ctl.get("action") == "pause"))
    finally:
        for f in (control_path(tmpc), control_path(tmpc) + ".tmp"):
            if os.path.exists(f):
                os.remove(f)
    if progress_file and os.path.exists(progress_file):
        checks.append(("arquivo legível", read_state(progress_file) is not None))
    failed = [name for name, good in checks if not good]
    print(json.dumps({"ok": not failed, "checks": len(checks), "failed": failed}, ensure_ascii=False))
    return 0 if not failed else 1


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--progress-file", required=True)
    ap.add_argument("--lock-file", default="")
    ap.add_argument("--dry-run", action="store_true", help="imprime o estado e sai (sem janela)")
    ap.add_argument("--selftest", action="store_true", help="testes internos, sem janela")
    ap.add_argument("--stall-seconds", type=float,
                    default=float(os.environ.get("AUTOLOCALIZE_HUD_STALL") or STALL_SECONDS),
                    help="fecha a janela se o progresso parar por mais de N segundos")
    a = ap.parse_args()

    if a.selftest:
        sys.exit(selftest(a.progress_file))

    # --dry-run é diagnóstico explícito: funciona mesmo com o HUD desligado.
    if a.dry_run:
        doc = read_state(a.progress_file)
        print(json.dumps(summarize(doc, a.stall_seconds), ensure_ascii=False))
        return 0 if doc is not None else 2

    if hud_disabled():
        print(json.dumps({"ok": True, "hud": "disabled", "reason": "AUTOLOCALIZE_NO_HUD/npm test"}, ensure_ascii=False))
        return

    import tkinter as tk
    root = tk.Tk()
    hud = ProgressHud(root, a.progress_file, a.lock_file, stall_seconds=a.stall_seconds)
    root.mainloop()
    return 0


if __name__ == "__main__":
    sys.exit(main())
