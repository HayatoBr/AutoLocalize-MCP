/**
 * Smoke test pós-patch (lição do Gedonia): instala o patch e o jogo deve
 * abrir sem "corrupted", sem FormatException no Streamer e sem Crash.
 * Estratégia: roda o .exe em -batchmode -nographics com timeout, depois
 * analisa o Player.log. parsePlayerLog() é pura (testável sem jogo).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectContext, touchProject } from "./project-manager.js";

export function defaultLogPath() {
  const base = process.env.APPDATA
    || path.join(os.homedir(), "AppData", "Roaming");
  // Player.log fica em LocalLow, não Roaming — deriva do APPDATA
  const localLow = base.replace(/Roaming$/, "LocalLow");
  return localLow;
}

/** Analisa texto do Player.log. Retorna diagnóstico estruturado. */
export function parsePlayerLog(text) {
  const t = String(text || "");
  const hasLog = t.trim().length > 0;
  const corrupted = [...t.matchAll(/The file '([^']+)' is corrupted!/gi)].map((m) => m[1]);
  const crashes = (t.match(/Crash!!!/g) || []).length;
  const formatErrors = [...t.matchAll(/FormatException:[^\n]*\n(?:.*\n){0,6}?.*?at (\S+)/g)].map((m) => m[1]);
  const streamerFail = /at Streamer\.\w+/.test(t);
  const engineInit = /Initialize engine version: ([^\n]+)/.exec(t)?.[1]?.trim() || null;
  const ok = hasLog && corrupted.length === 0 && crashes === 0;
  const issues = [];
  if (!hasLog) issues.push({ kind: "missing-log", hint: "Player.log vazio/ausente: sem evidência de inicialização (jogo pode ter aberto em janela ou gravado em outro caminho; passe logDir/logFile)." });
  if (corrupted.length) issues.push({ kind: "corrupted-assets", files: [...new Set(corrupted)] });
  if (streamerFail) issues.push({ kind: "streamer-format", hint: "nomes de cena/SceneCollection adulterados — rode clean_map e regenere" });
  if (crashes) issues.push({ kind: "crash", count: crashes });
  return { ok, logEmpty: !hasLog, engineInit, corruptedFiles: [...new Set(corrupted)], crashes, formatErrors: [...new Set(formatErrors)], streamerFail, issues };
}

/** Candidatos de Player.log no LocalLow (para quando o jogo ignora -logFile). */
function localLowLogCandidates(company, product) {
  const base = defaultLogPath();
  const out = [];
  try {
    const companies = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    const alvo = String(company || "").toLowerCase();
    for (const c of companies) {
      if (alvo && c.toLowerCase() !== alvo) continue;
      out.push(path.join(base, c, product, "Player.log"));
    }
  } catch { /* LocalLow ausente: só o caminho pedido */ }
  return out;
}

/** Roda o jogo headless e analisa. Retorna parsePlayerLog + metadados. */
export function toolSmokeTestGame(exePath, opts = {}) {
  if (!exePath || !fs.existsSync(exePath)) throw new Error(`EXE nao encontrado: ${exePath}`);
  const timeoutSec = Number(opts.timeoutSec) > 0 ? Number(opts.timeoutSec) : 90;
  // Unity grava em LocalLow/<Company>/<Product>; "DefaultCompany" é o padrão do editor.
  const company = opts.company || "DefaultCompany";
  const product = opts.product || path.basename(exePath, path.extname(exePath));
  const logDir = opts.logDir || path.join(defaultLogPath(), company, product);
  const logFileRequested = opts.logFile || path.join(logDir, "Player.log");
  fs.mkdirSync(path.dirname(logFileRequested), { recursive: true });
  try { fs.rmSync(logFileRequested, { force: true }); } catch { /* ok */ }
  const startedAt = Date.now();
  const r = spawnSync(exePath, ["-batchmode", "-nographics", "-logFile", logFileRequested], {
    cwd: path.dirname(exePath),
    timeout: timeoutSec * 1000,
    windowsHide: true,
  });
  const spawnError = r.error ? { code: r.error.code || "", message: String(r.error.message || r.error).slice(0, 300) } : null;
  // Timeout (jogo ainda rodando ao fim do teste) não é falha por si só; o
  // veredito vem do Player.log (precisa existir e não ter corrupted/Crash).
  const timedOut = r.error?.code === "ETIMEDOUT" || r.signal === "SIGTERM";
  const readLog = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } };
  let logUsed = logFileRequested;
  let text = readLog(logFileRequested);
  if (!text.trim()) {
    for (const cand of localLowLogCandidates(opts.company || "", product)) {
      if (path.resolve(cand) === path.resolve(logFileRequested)) continue;
      try {
        const st = fs.statSync(cand);
        if (st.mtimeMs >= startedAt - 2000 && st.size > 0) {
          const t = readLog(cand);
          if (t.trim()) { text = t; logUsed = cand; break; }
        }
      } catch { /* candidato ausente */ }
    }
  }
  const diag = parsePlayerLog(text);
  const spawnFailed = Boolean(spawnError && !timedOut);
  const ok = diag.ok && !spawnFailed;
  // Com projeto: guarda o log e o resultado em 06_build/ (auditoria do patch).
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  let savedLog = null;
  if (!ctx.legacy) {
    fs.mkdirSync(ctx.dirs.build, { recursive: true });
    savedLog = path.join(ctx.dirs.build, "smoke-Player.log");
    if (text) fs.writeFileSync(savedLog, text, "utf8");
    fs.writeFileSync(path.join(ctx.dirs.build, "smoke_result.json"), JSON.stringify({
      at: new Date().toISOString(), exe: exePath, ok, timedOut,
      exitCode: r.status ?? null, signal: r.signal || null, spawnError,
      logFile: logUsed, logEmpty: diag.logEmpty, issues: diag.issues,
    }, null, 1), "utf8");
    touchProject(ctx.slug);
  }
  return {
    ...diag,
    ok,
    project: ctx.slug,
    savedLog,
    exe: exePath,
    logFile: logUsed,
    exitCode: r.status ?? null,
    signal: r.signal || null,
    spawnError,
    timedOut,
    survivedTimeout: timedOut && diag.ok && !spawnFailed,
    note: !ok
      ? (diag.logEmpty
        ? "Player.log vazio/ausente: sem evidência de inicialização — smoke NÃO aprovado."
        : spawnFailed
          ? `falha ao iniciar o executável (${spawnError?.code || spawnError?.message || "erro"}).`
          : "Player.log contém corrupted/Crash — ver issues.")
      : timedOut
        ? "jogo sobreviveu ao timeout com Player.log válido — sem corrupted/Crash no período"
        : "jogo encerrou sozinho com Player.log válido — ver issues",
  };
}
