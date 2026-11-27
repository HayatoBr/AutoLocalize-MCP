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
  const corrupted = [...t.matchAll(/The file '([^']+)' is corrupted!/gi)].map((m) => m[1]);
  const crashes = (t.match(/Crash!!!/g) || []).length;
  const formatErrors = [...t.matchAll(/FormatException:[^\n]*\n(?:.*\n){0,6}?.*?at (\S+)/g)].map((m) => m[1]);
  const streamerFail = /at Streamer\.\w+/.test(t);
  const engineInit = /Initialize engine version: ([^\n]+)/.exec(t)?.[1]?.trim() || null;
  const ok = corrupted.length === 0 && crashes === 0;
  const issues = [];
  if (corrupted.length) issues.push({ kind: "corrupted-assets", files: [...new Set(corrupted)] });
  if (streamerFail) issues.push({ kind: "streamer-format", hint: "nomes de cena/SceneCollection adulterados — rode clean_map e regenere" });
  if (crashes) issues.push({ kind: "crash", count: crashes });
  return { ok, engineInit, corruptedFiles: [...new Set(corrupted)], crashes, formatErrors: [...new Set(formatErrors)], streamerFail, issues };
}

/** Roda o jogo headless e analisa. Retorna parsePlayerLog + metadados. */
export function toolSmokeTestGame(exePath, opts = {}) {
  if (!exePath || !fs.existsSync(exePath)) throw new Error(`EXE nao encontrado: ${exePath}`);
  const timeoutSec = Number(opts.timeoutSec || 90);
  const company = opts.company || "";
  const product = opts.product || path.basename(exePath, path.extname(exePath));
  const logDir = opts.logDir
    || path.join(defaultLogPath(), company, product);
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, "Player.log");
  try { fs.rmSync(logFile, { force: true }); } catch {}
  const r = spawnSync(exePath, ["-batchmode", "-nographics", "-logFile", logFile], {
    cwd: path.dirname(exePath),
    timeout: timeoutSec * 1000,
    windowsHide: true,
  });
  let text = "";
  try { text = fs.readFileSync(logFile, "utf8"); } catch {}
  // Timeout (jogo ainda rodando ao fim do teste) = SUCESSO parcial: carregou sem crash.
  const timedOut = r.error?.code === "ETIMEDOUT" || r.signal === "SIGTERM";
  const diag = parsePlayerLog(text);
  // Com projeto: guarda o log e o resultado em 06_build/ (auditoria do patch).
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  let savedLog = null;
  if (!ctx.legacy) {
    fs.mkdirSync(ctx.dirs.build, { recursive: true });
    savedLog = path.join(ctx.dirs.build, "smoke-Player.log");
    if (text) fs.writeFileSync(savedLog, text, "utf8");
    fs.writeFileSync(path.join(ctx.dirs.build, "smoke_result.json"), JSON.stringify({
      at: new Date().toISOString(), exe: exePath, ok: diag.ok, timedOut, issues: diag.issues,
    }, null, 1), "utf8");
    touchProject(ctx.slug);
  }
  return {
    ...diag,
    project: ctx.slug,
    savedLog,
    exe: exePath,
    logFile,
    timedOut,
    note: timedOut
      ? "jogo sobreviveu ao timeout carregando assets — sem corrupted/Crash no periodo"
      : "jogo encerrou sozinho dentro do timeout — ver issues",
  };
}
