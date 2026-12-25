/** Tool `visual_qa_capture` (31ª): auditoria visual automática em segundo plano.
 *
 * Chama `scripts/qa/visual_qa_capture.py` em quatro modos:
 *   - `folder` (padrão seguro): inspeciona PNG/JPG já existentes em
 *     `projects/<slug>/05_review/screenshots/` (ou `inputDir`);
 *   - `window`: acha o HWND de um jogo já aberto (título ou basename do exePath)
 *     e captura com `PrintWindow(PW_RENDERFULLCONTENT)` sem roubar foco;
 *   - `background`: SÓ com `launchGame: true` explícito — e RECUSADO no Windows 11
 *     (build >= 22000) para jogos, porque o Desktop oculto devolve
 *     ERROR_ACCESS_DENIED em SetCursorPos/SendInput e o Direct3D não aparece no
 *     PrintWindow. Só passa com `forceBackground: true` explícito;
 *   - `rdp` (v0.39.2): sessão RDP paralela de QA — conversa com o runner em
 *     `127.0.0.1:<rdpPort>` (padrão 47731), que dentro da sessão RDP captura a
 *     janela do jogo por recorte da tela da sessão, envia teclas reais
 *     (`keybd_event`) e cliques; o console do usuário não é tocado. Sem
 *     `launchGame` só anexa a um jogo já aberto. É o modo recomendado para
 *     jogos no Windows 11 (playbook qa_visual_jogo).
 *
 * Regra de segurança: `launchGame: false` é o padrão e `mode: "background"`
 * sem `launchGame: true` é recusado — nunca abre o jogo sem pedido explícito.
 * A inspeção (PaddleOCR + heurísticas) devolve achados `E_VISUAL_*`/`W_VISUAL_*`
 * e o relatório fica em `05_review/visual_qa/<timestamp>/visual_qa_report.json`.
 */
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PROJECT_ROOT, isWindows11 } from "./config.js";
import { projectContext, touchProject, addNeedsReview, writeProjectStatus } from "./project-manager.js";
import { logEvent } from "./logger.js";
import { pickPythonVideo } from "./video.js";

export const VISUAL_QA_MODES = ["folder", "window", "background", "rdp"];
export const RDP_CLEANUP_REMINDER =
  "Limpeza obrigatória: rode `tools/env/Scripts/python.exe scripts/qa/setup_qa_session.py down` "
  + "(fecha o jogo, faz logoff do usuário qa e reabre o Steam na sessão principal).";

/** Normaliza e valida os parâmetros da tool (puro: o teste chama direto). */
export function validateVisualQaOptions(a = {}) {
  const mode = String(a.mode || "folder").trim().toLowerCase();
  if (!VISUAL_QA_MODES.includes(mode)) {
    throw new Error(`mode inválido: ${a.mode} (use ${VISUAL_QA_MODES.join(" | ")}).`);
  }
  const launchGame = a.launchGame === true;
  const forceBackground = a.forceBackground === true;
  if (mode === "background" && !launchGame) {
    throw new Error("mode background exige launchGame: true explícito (nunca abre o jogo sem pedido).");
  }
  if (mode === "background" && launchGame && isWindows11() && !forceBackground) {
    throw new Error(
      "mode \"background\" NÃO serve para jogos no Windows 11 23H2 (SetCursorPos/SendInput = "
      + "ERROR_ACCESS_DENIED; Direct3D não aparece no PrintWindow). Use mode: \"rdp\" com "
      + "scripts/qa/setup_qa_session.py up (launchGame: true, rdpPort 47731). Para forçar, "
      + "passe forceBackground: true explicitamente.",
    );
  }
  const maxFrames = a.maxFrames == null ? 10 : Math.round(Number(a.maxFrames));
  if (!Number.isFinite(maxFrames) || maxFrames < 1 || maxFrames > 200) {
    throw new Error(`maxFrames inválido: ${a.maxFrames} (1 a 200; padrão 10).`);
  }
  const intervalSec = a.intervalSec == null ? 2.0 : Number(a.intervalSec);
  if (!Number.isFinite(intervalSec) || intervalSec < 0 || intervalSec > 120) {
    throw new Error(`intervalSec inválido: ${a.intervalSec} (0 a 120; padrão 2.0).`);
  }
  const rdpPort = a.rdpPort == null ? 47731 : Number(a.rdpPort);
  if (!Number.isInteger(rdpPort) || rdpPort < 1 || rdpPort > 65535) {
    throw new Error(`rdpPort inválido: ${a.rdpPort} (1 a 65535; padrão 47731).`);
  }
  let keys = [];
  if (a.keys != null) {
    if (typeof a.keys === "string") {
      keys = a.keys.split(",").map((k) => k.trim()).filter(Boolean);
    } else if (Array.isArray(a.keys) && a.keys.every((k) => typeof k === "string")) {
      keys = a.keys.map((k) => k.trim()).filter(Boolean);
    } else {
      throw new Error("keys inválido: use uma lista de teclas (string[]), ex.: [\"Enter\", \"Down\"].");
    }
  }
  return {
    mode,
    projectSlug: a.projectSlug ? String(a.projectSlug) : "",
    inputDir: a.inputDir ? path.resolve(String(a.inputDir)) : "",
    exePath: a.exePath ? path.resolve(String(a.exePath)) : "",
    rdpPort,
    lang: a.lang ? String(a.lang) : "ch",
    maxFrames,
    intervalSec,
    keys,
    launchGame,
    forceBackground,
    fallbackVision: a.fallbackVision === true,
    dryRun: a.dryRun === true,
  };
}

export function toolVisualQaCapture(opts = {}) {
  const o = validateVisualQaOptions(opts);
  if (o.dryRun) {
    return {
      ok: true, dryRun: true, ...o,
      ...(o.mode === "rdp" ? { cleanupReminder: RDP_CLEANUP_REMINDER } : {}),
    };
  }
  const ctx = projectContext(o.projectSlug || undefined);
  if (!ctx.slug) {
    throw new Error("visual_qa_capture precisa de um projeto (projectSlug ou projeto ativo).");
  }
  const slug = ctx.slug;
  const script = path.join(PROJECT_ROOT, "scripts", "qa", "visual_qa_capture.py");
  const args = [script, "--mode", o.mode, "--slug", slug,
    "--project-json", ctx.dirs.projectJson,
    "--max-frames", String(o.maxFrames),
    "--interval-sec", String(o.intervalSec),
    "--lang", o.lang];
  if (o.inputDir) args.push("--input-dir", o.inputDir);
  if (o.exePath) args.push("--exe", o.exePath);
  if (o.mode === "rdp") args.push("--rdp-port", String(o.rdpPort));
  if (o.keys.length) args.push("--keys", o.keys.join(","));
  if (o.launchGame) args.push("--launch-game");
  if (o.forceBackground) args.push("--force-background");
  if (o.fallbackVision) args.push("--fallback-vision");

  const timeoutMs = (Math.max(180, Math.ceil(o.maxFrames * (o.intervalSec + 5) + 180))
    + (o.launchGame ? 150 : 0)) * 1000;
  const r = spawnSync(pickPythonVideo(), args, {
    encoding: "utf8", cwd: PROJECT_ROOT, timeout: timeoutMs, env: { ...process.env },
  });
  const line = ((r.stdout || "").trim().split("\n").pop() || "").trim();
  let result = null;
  try { result = JSON.parse(line); } catch { result = null; }
  if (r.status !== 0 || !result?.ok) {
    const detail = `${result?.error || ""} ${(r.stderr || "")} ${(r.stdout || "")}`.replace(/\s+/g, " ").trim().slice(-800);
    logEvent(slug, {
      stage: "05_review", severity: "error", code: "E_VISUAL_QA_FAILED",
      target: { file: o.inputDir || o.exePath || o.mode },
      message: `visual_qa_capture falhou (exit ${r.status}): ${detail.slice(-300)}`,
      suggested_action: "Conferir screenshots/exe e rodar `python scripts/qa/visual_qa_capture.py --selftest`.",
    });
    throw new Error(`visual_qa_capture falhou (exit ${r.status}): ${detail.slice(-400)}`);
  }
  const findings = Array.isArray(result.findings) ? result.findings : [];
  for (const f of findings) {
    const sev = f.severity === "error" ? "error" : f.severity === "warning" ? "warning" : "info";
    logEvent(slug, {
      stage: "05_review", severity: sev, code: String(f.code || "I_VISUAL"),
      target: { file: String(f.frame || "") },
      message: String(f.message || f.code || ""),
      suggested_action: sev === "error"
        ? "Corrigir texto/glifo/frame preto e rodar a auditoria visual de novo."
        : "",
    });
  }
  // error/warning entram na fila unificada (id estável: tipo|frame|texto|código).
  const reviewItems = findings
    .filter((f) => f.severity === "error" || f.severity === "warning")
    .map((f) => ({
      type: "visual",
      path: String(f.frame || ""),
      original: String(f.text || ""),
      reason: String(f.code || "visual"),
      message: String(f.message || ""),
      severity: f.severity,
      bbox: f.bbox || null,
      annotated: f.annotated ? path.basename(String(f.annotated)) : "",
      report: result.report ? path.basename(String(result.report)) : "visual_qa_report.json",
    }));
  let review = { added: 0, updated: 0, total: 0 };
  if (reviewItems.length) {
    const res = addNeedsReview(slug, reviewItems);
    review = { added: res.added, updated: res.updated, total: res.total };
  }
  const summary = result.summary || { total: findings.length, error: 0, warning: 0, info: 0 };
  logEvent(slug, {
    stage: "05_review", severity: "info", code: "I_VISUAL_QA_CAPTURED",
    target: { file: result.outDir ? path.basename(String(result.outDir)) : slug },
    message: `Auditoria visual (${o.mode}) em ${result.frames?.length ?? 0} frame(s): `
      + `${summary.errors ?? 0} erro(s), ${summary.warnings ?? 0} aviso(s), ${summary.infos ?? 0} info.`,
  });
  try { writeProjectStatus(slug); } catch { /* STATUS é derivado: nunca derruba a auditoria */ }
  touchProject(slug);
  return {
    ok: true, project: slug, ...o,
    frames: Array.isArray(result.frames) ? result.frames.length : 0,
    findings: findings.length,
    summary,
    outDir: result.outDir || "",
    report: result.report || "",
    launch: result.launch || null,
    needsReview: review,
    ...(o.mode === "rdp" ? { cleanupReminder: RDP_CLEANUP_REMINDER } : {}),
    nextReminder: "Inspecione os PNGs anotados em outDir e trate os achados em needs_review; "
      + "se algo visual falhar, corrija a causa, refaça o build e valide com validate_patch.",
  };
}
