/**
 * Progresso em tempo real de lotes (texto e textura) + HUD nativo.
 *
 * O MCP fala stdio: nada de print/log na saída. O progresso vive num arquivo
 * (`projects/<slug>/logs/progress.json`, ou `temp/workspace/progress.json` no
 * modo legado) escrito de forma **atômica** (`.tmp` + rename), e a janela é
 * outro processo (`scripts/progress_hud.py`), disparado destacado com
 * `stdio: "ignore"` — o servidor nunca bloqueia nem espera a UI.
 *
 * `AUTOLOCALIZE_NO_HUD=1` (ou rodar sob `npm test`) desliga só a janela: o
 * arquivo continua sendo escrito, então o resto do pipeline é observável.
 *
 * Pausar/Continuar (v0.39.0): a janela grava `{"action": "pause"|"resume"}` em
 * `<progress>.control.json`; o tracker espera (`paused`) depois do item atual
 * até chegar `resume`. Cada projeto também ganha `continuar_traducao.bat`
 * (alvo: `scripts/continue_batch.py`, comando em `continue.json`).
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { CONFIG, PROJECT_ROOT } from "./config.js";

export const HUD_SCRIPT = path.join(PROJECT_ROOT, "scripts", "progress_hud.py");
export const CONTINUE_BAT_NAME = "continuar_traducao.bat";

/** Conteúdo do .bat que inicia/retoma o lote do projeto (launcher Python, sem bash). */
export function continueBatContent(slug) {
  const lines = [
    "@echo off",
    "setlocal",
    "chcp 65001 >nul",
    "rem AutoLocalize-MCP: gerado automaticamente. Inicia/retoma o lote do projeto.",
    `title Continuar traducao - ${slug}`,
    'cd /d "%~dp0..\\.."',
    'set "PY=%~dp0..\\..\\tools\\env\\Scripts\\python.exe"',
    'if not exist "%PY%" set "PY=python"',
    `"%PY%" -X utf8 "%~dp0..\\..\\scripts\\continue_batch.py" "${slug}"`,
    "echo.",
    "echo Lote encerrado. Feche esta janela ou execute de novo para continuar.",
    "pause",
  ];
  return lines.join("\r\n") + "\r\n";
}

/** Cria `<projeto>/continuar_traducao.bat` (idempotente); devolve o caminho. */
export function ensureContinueBat(slug) {
  const clean = String(slug || "").trim();
  if (!clean || clean.includes("..") || /[\\/:\u0000]/.test(clean)) return "";
  const dir = path.join(CONFIG.projectsDir, clean);
  try {
    if (!fs.existsSync(dir)) return "";
    const file = path.join(dir, CONTINUE_BAT_NAME);
    const content = continueBatContent(clean);
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, content, "utf8");
    } else {
      try {
        const cur = fs.readFileSync(file, "utf8");
        // Só o .bat com o marcador é gerenciado; .bat customizado nunca é sobrescrito.
        if (/^rem\s+AutoLocalize-MCP/mi.test(cur) && cur !== content) fs.writeFileSync(file, content, "utf8");
      } catch { /* mantém */ }
    }
    return file;
  } catch {
    return "";
  }
}

function readControl(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

/** Espera síncrona curta (o lote só pausa entre itens; nada de busy-loop). */
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); return; }
  catch { const end = Date.now() + ms; while (Date.now() < end) { /* espera */ } }
}

/** A janela gráfica está desligada? (env explícita ou suíte de testes) */
export function hudDisabled() {
  if (String(process.env.AUTOLOCALIZE_NO_HUD || "").trim() === "1") return true;
  if (String(process.env.npm_lifecycle_event || "") === "test") return true;
  return false;
}

/** Arquivo de progresso do contexto de projeto (legado: temp/workspace). */
export function progressPathFor(ctx) {
  if (ctx && !ctx.legacy && ctx.dirs && ctx.dirs.logs) return path.join(ctx.dirs.logs, "progress.json");
  return path.join(CONFIG.workspaceDir || path.join(PROJECT_ROOT, "temp", "workspace"), "progress.json");
}

/** Escrita atômica: ninguém lê JSON pela metade enquanto o lote avança. */
export function atomicWriteJson(file, doc) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 1), "utf8");
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* segue */ }
    throw e;
  }
  return file;
}

export function readProgress(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

/** Percentual 0..100 com uma casa (denominador zero = 0). */
export function percentOf(current, total) {
  const c = Math.max(0, Number(current) || 0);
  const t = Math.max(0, Number(total) || 0);
  if (!t) return 0;
  return Math.round(Math.min(100, (c / t) * 100) * 10) / 10;
}

/** Itens por minuto desde o início do lote. */
export function ratePerMinute(current, elapsedSeconds) {
  const c = Math.max(0, Number(current) || 0);
  const s = Math.max(0, Number(elapsedSeconds) || 0);
  if (c <= 0 || s <= 0) return 0;
  return Math.round((c / (s / 60)) * 10) / 10;
}

/** Tempo restante estimado pela velocidade média (0 quando não dá para estimar). */
export function etaSecondsFor(current, total, elapsedSeconds) {
  const left = Math.max(0, (Number(total) || 0) - (Number(current) || 0));
  const rate = ratePerMinute(current, elapsedSeconds);
  if (!left || !rate) return 0;
  return Math.round((left / rate) * 60);
}

function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** O PID ainda é um interpretador Python? Lock cujo PID o Windows reciclou por
 * outro .exe (ex.: conhost) é órfão; sem isso o HUD nunca mais abriria. */
export function pidIsPython(pid) {
  if (!pidAlive(pid)) return false;
  try {
    if (process.platform === "win32") {
      const out = String(execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
        { encoding: "utf8", timeout: 5000, windowsHide: true }) || "");
      const m = out.match(/^"([^"]+)"/m);
      if (!m) return false;
      return /^(python|pypy)/i.test(m[1]);
    }
    const out = String(execFileSync("ps", ["-p", String(pid), "-o", "comm="],
      { encoding: "utf8", timeout: 5000 }) || "").trim();
    return /^(python|pypy)/i.test(out);
  } catch {
    return false; // sem como conferir: trata como lock orfao (mesmo fallback do Python)
  }
}

/** Lock do HUD: um processo por arquivo de progresso (evita 3 janelas). */
function readHudLock(lockFile) {
  try {
    const doc = JSON.parse(fs.readFileSync(lockFile, "utf8"));
    return doc && doc.pid ? doc : null;
  } catch {
    return null;
  }
}

function pickHudPython() {
  const candidates = process.platform === "win32"
    ? [path.join(PROJECT_ROOT, "tools", "env", "Scripts", "pythonw.exe"),
      path.join(PROJECT_ROOT, "tools", "env", "Scripts", "python.exe")]
    : [path.join(PROJECT_ROOT, "tools", "env", "bin", "python3"),
      path.join(PROJECT_ROOT, "tools", "env", "bin", "python")];
  for (const candidate of candidates) {
    try { if (fs.existsSync(candidate)) return candidate; } catch { /* segue */ }
  }
  return process.platform === "win32" ? "pythonw" : "python3";
}

/**
 * Abre a janela do HUD se ainda não houver uma viva para este arquivo.
 * `detached` + `unref` + `stdio: "ignore"`: o lote segue sem esperar a UI.
 */
export function ensureHud(progressFile) {
  if (hudDisabled()) return { started: false, reason: "disabled" };
  if (!progressFile) return { started: false, reason: "sem-arquivo-de-progresso" };
  const lockFile = `${progressFile}.hud.pid`;
  const logFile = `${progressFile}.hud.log`;
  const lock = readHudLock(lockFile);
  if (lock && pidAlive(lock.pid) && pidIsPython(lock.pid)) return { started: false, reason: "running", pid: lock.pid };
  // Lock orfao ou PID reciclado sai da frente antes de abrir outra janela.
  try { fs.rmSync(lockFile, { force: true }); } catch { /* segue */ }
  const python = pickHudPython();
  let child;
  let logFd = null;
  const logLine = (msg) => {
    try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`); } catch { /* segue */ }
  };
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    logFd = fs.openSync(logFile, "a");
    child = spawn(python, [HUD_SCRIPT, "--progress-file", progressFile, "--lock-file", lockFile], {
      detached: true,
      stdio: ["ignore", "ignore", logFd],
      windowsHide: true,
      cwd: PROJECT_ROOT,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    });
  } catch (e) {
    if (logFd !== null) { try { fs.closeSync(logFd); } catch { /* segue */ } }
    try { fs.rmSync(lockFile, { force: true }); } catch { /* segue */ }
    logLine(`spawn falhou: ${e?.message || e}`);
    return { started: false, reason: String(e?.message || e) };
  }
  if (logFd !== null) { try { fs.closeSync(logFd); } catch { /* segue */ } }
  if (!child || !child.pid) {
    try { fs.rmSync(lockFile, { force: true }); } catch { /* segue */ }
    logLine("spawn sem pid");
    return { started: false, reason: "spawn-sem-pid" };
  }
  child.on("error", (err) => {
    try { fs.rmSync(lockFile, { force: true }); } catch { /* segue */ }
    logLine(`erro no processo: ${err?.message || err}`);
  });
  try {
    fs.mkdirSync(path.dirname(lockFile), { recursive: true });
    const tmpLock = `${lockFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmpLock, JSON.stringify({ pid: child.pid, startedAt: new Date().toISOString() }), "utf8");
    fs.renameSync(tmpLock, lockFile);
  } catch { try { fs.rmSync(lockFile, { force: true }); } catch { /* segue */ } }
  child.unref();
  return { started: true, pid: child.pid, python };
}

/** Remove o lock quando a janela não chegou a subir. */
export function releaseHudLock(progressFile) {
  if (!progressFile) return;
  try { fs.rmSync(`${progressFile}.hud.pid`, { force: true }); } catch { /* segue */ }
}

/**
 * Lotes vivos neste processo. O guarda de saída fecha como `error` o que ainda
 * estiver `running` quando o processo morre (exceção não tratada, `exit`),
 * senão o `progress.json` ficaria "running" para sempre e a janela também.
 */
const liveTrackers = new Set();
let exitGuardInstalled = false;
const trackerRegistry = typeof FinalizationRegistry === "function"
  ? new FinalizationRegistry((ref) => { liveTrackers.delete(ref); })
  : null;

function installExitGuard() {
  if (exitGuardInstalled) return;
  exitGuardInstalled = true;
  process.once("exit", () => {
    for (const ref of liveTrackers) {
      const tracker = typeof ref?.deref === "function" ? ref.deref() : ref;
      if (!tracker) continue;
      try { tracker.abortOnExit(); } catch { /* já saindo */ }
    }
  });
}

/** Diagnóstico do arquivo: lote vivo, morto, parado ou concluído. */
export function progressHealth(state, opts = {}) {
  if (!state || typeof state !== "object") return { state: "missing", detail: "sem arquivo de progresso" };
  const status = String(state.status || "running");
  const stallSeconds = Math.max(1, Number(opts.stallSeconds) || 300);
  const updated = Date.parse(String(state.updatedAt || state.startedAt || ""));
  const age = Number.isFinite(updated) ? Math.max(0, (Date.now() - updated) / 1000) : null;
  const pid = Number(state.pid) || 0;
  if (status === "paused") {
    if (pid && !pidAlive(pid)) return { state: "dead", pid, age, detail: `processo ${pid} encerrou` };
    return { state: "paused", pid, age, detail: "" };
  }
  if (status === "completed" || status === "error") return { state: "done", status, detail: "" };
  if (pid && !pidAlive(pid)) return { state: "dead", pid, age, detail: `processo ${pid} encerrou` };
  if (age !== null && age > stallSeconds) return { state: "stalled", pid, age, detail: `sem progresso há ${Math.round(age)} s` };
  return { state: "running", pid, age, detail: "" };
}

/**
 * Tracker de um lote. Todo método é no-op quando não há arquivo, então o
 * pipeline pode chamar sem `if`.
 */
export function createProgressTracker(opts = {}) {
  const file = opts.progressFile || (opts.ctx ? progressPathFor(opts.ctx) : "");
  const controlFile = file ? `${file}.control.json` : "";
  const startedMs = Date.now();
  let pausedMs = 0;
  const state = {
    active: true,
    canPause: true,
    pid: process.pid,
    taskType: opts.taskType || "text_batch",
    projectSlug: opts.projectSlug || (opts.ctx && opts.ctx.slug) || "",
    title: opts.title || "",
    stage: opts.stage || "",
    activeModel: opts.activeModel || "",
    current: Math.max(0, Number(opts.current) || 0),
    startCurrent: Math.max(0, Number(opts.current) || 0),
    total: Math.max(0, Number(opts.total) || 0),
    percent: 0,
    itemsPerMin: 0,
    etaSeconds: 0,
    previewSource: "",
    previewTarget: "",
    previewImagePath: "",
    warnings: 0,
    errors: 0,
    startedAt: new Date(startedMs).toISOString(),
    updatedAt: new Date(startedMs).toISOString(),
    status: "running",
  };

  let pauseStartedMs = 0;
  const elapsedMs = () => Math.max(0, Date.now() - startedMs - pausedMs
    - (state.status === "paused" && pauseStartedMs ? Date.now() - pauseStartedMs : 0));
  const writeState = () => {
    state.percent = state.status === "completed" ? 100 : percentOf(state.current, state.total);
    const elapsed = elapsedMs() / 1000;
    // Velocidade/ETA usam so o avancado NESTA sessao (lote retomado com
    // current > 0 nao herda o que ja estava feito antes de parar).
    const startCurrent = Math.max(0, Number(state.startCurrent) || 0);
    const done = Math.max(0, Number(state.current) - startCurrent);
    const left = Math.max(0, Number(state.total) - startCurrent);
    state.itemsPerMin = ratePerMinute(done, elapsed);
    state.etaSeconds = state.status === "completed" ? 0 : etaSecondsFor(done, left, elapsed);
    state.updatedAt = new Date().toISOString();
    if (file) {
      try { atomicWriteJson(file, state); } catch { /* progresso é acessório */ }
    }
  };

  // Pausa entre itens: fica em `status: "paused"` até o HUD gravar `resume`.
  const beginPause = () => {
    const prevStage = state.stage;
    const t0 = Date.now();
    pauseStartedMs = t0;
    state.status = "paused";
    state.stage = "Pausado — aguarde Continuar no HUD";
    writeState();
    return { prevStage, t0 };
  };
  const endPause = ({ prevStage, t0 }) => {
    pausedMs += Math.max(0, Date.now() - t0);
    pauseStartedMs = 0;
    try { fs.rmSync(controlFile, { force: true }); } catch { /* segue */ }
    state.status = "running";
    state.stage = prevStage;
    writeState();
  };
  // Pausa: grava ao entrar, faz heartbeat ~30 s (nunca 4x/s) e grava ao retomar.
  const waitIfPaused = () => {
    if (!file || state.status !== "running") return false;
    const ctl = readControl(controlFile);
    if (!ctl || ctl.action !== "pause") return false;
    const pause = beginPause();
    let lastWrite = pause.t0;
    for (;;) {
      sleepSync(250);
      const next = readControl(controlFile);
      if (!next || next.action === "resume" || next.action === "run") break;
      if (Date.now() - lastWrite >= 30000) { lastWrite = Date.now(); writeState(); }
    }
    endPause(pause);
    return true;
  };
  // Versao assincrona: durante a pausa o event loop continua livre.
  const waitIfPausedAsync = async () => {
    if (!file || state.status !== "running") return false;
    const ctl = readControl(controlFile);
    if (!ctl || ctl.action !== "pause") return false;
    const pause = beginPause();
    let lastWrite = pause.t0;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const next = readControl(controlFile);
      if (!next || next.action === "resume" || next.action === "run") break;
      if (Date.now() - lastWrite >= 30000) { lastWrite = Date.now(); writeState(); }
    }
    endPause(pause);
    return true;
  };

  const flush = (changes = {}) => {
    Object.assign(state, changes);
    writeState();
    waitIfPaused();
    return { ...state };
  };

  const abortOnExit = () => {
    if ((state.status !== "running" && state.status !== "paused") || !file) return;
    flush({
      status: "error",
      active: false,
      stage: "Erro: o processo encerrou sem concluir o lote",
      errors: Number(state.errors || 0) + 1,
    });
    try { fs.rmSync(controlFile, { force: true }); } catch { /* segue */ }
  };

  const entry = { abortOnExit };
  const entryRef = typeof WeakRef === "function" ? new WeakRef(entry) : { deref: () => entry };
  if (file) {
    try { fs.rmSync(controlFile, { force: true }); } catch { /* pausa antiga não vale */ }
    flush();
    installExitGuard();
    liveTrackers.add(entryRef);
    trackerRegistry?.register(entry, entryRef);
    ensureHud(file);
    const trackerSlug = state.projectSlug;
    if (trackerSlug) ensureContinueBat(trackerSlug);
  }

  const tickChanges = (patch = {}) => ({
    ...(patch.current !== undefined ? { current: Math.max(0, Number(patch.current) || 0) } : {}),
    ...(patch.total !== undefined ? { total: Math.max(0, Number(patch.total) || 0) } : {}),
    ...(patch.previewSource !== undefined ? { previewSource: String(patch.previewSource || "").slice(0, 400) } : {}),
    ...(patch.previewTarget !== undefined ? { previewTarget: String(patch.previewTarget || "").slice(0, 400) } : {}),
    ...(patch.previewImagePath !== undefined ? { previewImagePath: String(patch.previewImagePath || "") } : {}),
    ...(patch.warnings !== undefined ? { warnings: Number(patch.warnings) || 0 } : {}),
    ...(patch.errors !== undefined ? { errors: Number(patch.errors) || 0 } : {}),
    ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
    ...(patch.activeModel !== undefined ? { activeModel: patch.activeModel } : {}),
  });

  return {
    abortOnExit,
    file,
    state,
    snapshot: () => ({ ...state }),
    /** Transição de fase/modelo (Fase 1, descarga de VRAM, Fase 2, OCR…). */
    setStage: ({ stage, activeModel, total, title, taskType } = {}) => flush({
      ...(stage !== undefined ? { stage } : {}),
      ...(activeModel !== undefined ? { activeModel } : {}),
      ...(total !== undefined ? { total: Math.max(0, Number(total) || 0) } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(taskType !== undefined ? { taskType } : {}),
    }),
    /** Avanço do lote; a prévia é o último item concluído. */
    tick: (patch = {}) => flush(tickChanges(patch)),
    /** Igual ao tick, mas devolve Promise e não bloqueia o event loop na pausa. */
    tickAsync: async (patch = {}) => {
      Object.assign(state, tickChanges(patch));
      writeState();
      await waitIfPausedAsync();
      return { ...state };
    },
    /** Fim do lote: `completed` faz o HUD mostrar o resumo e fechar em 8 s. */
    finish: (patch = {}) => {
      liveTrackers.delete(entryRef);
      return flush({
        status: patch.status || "completed",
        active: false,
        current: patch.current !== undefined ? Math.max(0, Number(patch.current) || 0) : state.total || state.current,
        ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
        ...(patch.previewImagePath !== undefined ? { previewImagePath: patch.previewImagePath } : {}),
        ...(patch.warnings !== undefined ? { warnings: Number(patch.warnings) || 0 } : {}),
        ...(patch.errors !== undefined ? { errors: Number(patch.errors) || 0 } : {}),
      });
    },
    fail: (error) => {
      liveTrackers.delete(entryRef);
      return flush({
        status: "error",
        active: false,
        stage: `Erro: ${String(error?.message || error || "desconhecido").slice(0, 180)}`,
        errors: state.status === "error" ? state.errors : state.errors + 1,
      });
    },
  };
}

/** Resumo curto para a resposta da tool (sem poluir o stdio do MCP). */
export function progressSummary(tracker) {
  if (!tracker) return null;
  const s = tracker.snapshot();
  return {
    file: tracker.file || null,
    taskType: s.taskType,
    title: s.title,
    status: s.status,
    current: s.current,
    total: s.total,
    percent: s.percent,
    itemsPerMin: s.itemsPerMin,
    etaSeconds: s.etaSeconds,
    hud: hudDisabled() ? "disabled" : "auto",
  };
}
