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
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { CONFIG, PROJECT_ROOT } from "./config.js";

export const HUD_SCRIPT = path.join(PROJECT_ROOT, "scripts", "progress_hud.py");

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
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 1), "utf8");
  fs.renameSync(tmp, file);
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
  const lock = readHudLock(lockFile);
  if (lock && pidAlive(lock.pid)) return { started: false, reason: "running", pid: lock.pid };
  const python = pickHudPython();
  let child;
  try {
    child = spawn(python, [HUD_SCRIPT, "--progress-file", progressFile, "--lock-file", lockFile], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      cwd: PROJECT_ROOT,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    });
  } catch (e) {
    return { started: false, reason: String(e?.message || e) };
  }
  if (!child || !child.pid) return { started: false, reason: "spawn-sem-pid" };
  try {
    fs.mkdirSync(path.dirname(lockFile), { recursive: true });
    fs.writeFileSync(lockFile, JSON.stringify({ pid: child.pid, startedAt: new Date().toISOString() }), "utf8");
  } catch { /* sem lock ainda abre uma janela, só não evita a segunda */ }
  child.unref();
  return { started: true, pid: child.pid, python };
}

/** Remove o lock quando a janela não chegou a subir. */
export function releaseHudLock(progressFile) {
  if (!progressFile) return;
  try { fs.rmSync(`${progressFile}.hud.pid`, { force: true }); } catch { /* segue */ }
}

/**
 * Tracker de um lote. Todo método é no-op quando não há arquivo, então o
 * pipeline pode chamar sem `if`.
 */
export function createProgressTracker(opts = {}) {
  const file = opts.progressFile || (opts.ctx ? progressPathFor(opts.ctx) : "");
  const startedMs = Date.now();
  const state = {
    active: true,
    taskType: opts.taskType || "text_batch",
    projectSlug: opts.projectSlug || (opts.ctx && opts.ctx.slug) || "",
    title: opts.title || "",
    stage: opts.stage || "",
    activeModel: opts.activeModel || "",
    current: Math.max(0, Number(opts.current) || 0),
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

  const flush = (changes = {}) => {
    Object.assign(state, changes);
    state.percent = state.status === "completed" ? 100 : percentOf(state.current, state.total);
    const elapsed = (Date.now() - startedMs) / 1000;
    state.itemsPerMin = ratePerMinute(state.current, elapsed);
    state.etaSeconds = state.status === "completed" ? 0 : etaSecondsFor(state.current, state.total, elapsed);
    state.updatedAt = new Date().toISOString();
    if (file) {
      try { atomicWriteJson(file, state); } catch { /* progresso é acessório */ }
    }
    return { ...state };
  };

  if (file) {
    flush();
    ensureHud(file);
  }

  return {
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
    tick: (patch = {}) => flush({
      ...(patch.current !== undefined ? { current: Math.max(0, Number(patch.current) || 0) } : {}),
      ...(patch.total !== undefined ? { total: Math.max(0, Number(patch.total) || 0) } : {}),
      ...(patch.previewSource !== undefined ? { previewSource: String(patch.previewSource || "").slice(0, 400) } : {}),
      ...(patch.previewTarget !== undefined ? { previewTarget: String(patch.previewTarget || "").slice(0, 400) } : {}),
      ...(patch.previewImagePath !== undefined ? { previewImagePath: String(patch.previewImagePath || "") } : {}),
      ...(patch.warnings !== undefined ? { warnings: Number(patch.warnings) || 0 } : {}),
      ...(patch.errors !== undefined ? { errors: Number(patch.errors) || 0 } : {}),
      ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
      ...(patch.activeModel !== undefined ? { activeModel: patch.activeModel } : {}),
    }),
    /** Fim do lote: `completed` faz o HUD mostrar o resumo e fechar em 8 s. */
    finish: (patch = {}) => flush({
      status: patch.status || "completed",
      active: false,
      current: patch.current !== undefined ? Math.max(0, Number(patch.current) || 0) : state.total || state.current,
      ...(patch.stage !== undefined ? { stage: patch.stage } : {}),
      ...(patch.previewImagePath !== undefined ? { previewImagePath: patch.previewImagePath } : {}),
      ...(patch.warnings !== undefined ? { warnings: Number(patch.warnings) || 0 } : {}),
      ...(patch.errors !== undefined ? { errors: Number(patch.errors) || 0 } : {}),
    }),
    fail: (error) => flush({
      status: "error",
      active: false,
      stage: `Erro: ${String(error?.message || error || "desconhecido").slice(0, 180)}`,
      errors: state.errors + 1,
    }),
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
