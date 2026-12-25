/**
 * Instalador NSIS — **gate final de release** (29ª tool).
 *
 * `build_translation_patch` e `build_offset_patch` nunca chamam esta tool: durante
 * o ciclo de tradução a saída é `06_build/patch` ou `06_build/offset_patch`. O
 * `.exe` existe para distribuir a tradução pronta para a comunidade, então só é
 * gerado quando o usuário confirma no chat que a tradução está consolidada.
 *
 * A geração do script `.nsi`, o backup/desinstalador e a compilação ficam em
 * `scripts/build-nsis-installer.py` (Python), que também descobre/instala o
 * `makensis` via `scripts/setup_nsis.py`.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { CONFIG, PROJECT_ROOT } from "./config.js";
import { projectContext, readCredits, registerProjectTool, registerStageTools, writeProjectStatus } from "./project-manager.js";
import { logEvent, readEvents, openIssues, CODES } from "./logger.js";
import { check, preflight } from "./preflight.js";

function pickPython() {
  for (const p of [
    path.join(PROJECT_ROOT, "tools", "env", "Scripts", "python.exe"),
    path.join(PROJECT_ROOT, "tools", "env", "bin", "python"),
  ]) if (fs.existsSync(p)) return p;
  return process.platform === "win32" ? "python" : "python3";
}

/** Última linha JSON do stdout do script (o NSIS pode imprimir antes). */
function parseJsonOutput(stdout) {
  const linhas = String(stdout || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = linhas.length - 1; i >= 0; i -= 1) {
    if (!linhas[i].startsWith("{")) continue;
    try { return JSON.parse(linhas[i]); } catch { /* tenta a anterior */ }
  }
  return null;
}

export function toolBuildNsisInstaller(opts = {}) {
  const dryRun = opts.dryRun === true;
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const script = path.join(PROJECT_ROOT, "scripts", "build-nsis-installer.py");
  // Falhas do próprio instalador não bloqueiam a próxima tentativa: o gate olha
  // erros de tradução/QA (`E_INSTALLER_BUILD_FAILED` é diagnóstico do .exe).
  const aberto = openIssues(readEvents(ctx.slug)).filter((e) => e.code !== CODES.INSTALLER_BUILD_FAILED);
  const versao = String(opts.version || "1.0");
  const modo = String(opts.mode || "auto");
  const preflightReport = preflight("build_nsis_installer", [
    check("projeto", Boolean(ctx.slug), ctx.slug || "sem projeto"),
    check("sem erro aberto (ou force:true)", aberto.length === 0 || opts.force === true,
      aberto.length ? `${aberto.length} erro(s) aberto(s)${opts.force === true ? " (force:true ignora)" : ""}` : "0 erros abertos"),
    check("modo", ["auto", "patch", "offset"].includes(modo), modo),
    check("versão", /^\d+(\.\d+){0,3}$/.test(versao), versao),
    check("script NSIS", fs.existsSync(script), script),
    check("sourceDir", !opts.sourceDir || fs.existsSync(opts.sourceDir), opts.sourceDir || "detectado pelo script (06_build)"),
  ]);
  if (aberto.length > 0 && opts.force !== true) {
    return {
      ok: false, dryRun, blocked: true, preflight: preflightReport,
      project: ctx.slug,
      openIssues: aberto.map((e) => ({ code: e.code, message: e.message, target: e.target, suggested_action: e.suggested_action })),
      message: `Instalador não gerado: ${aberto.length} erro(s) aberto(s) em logs/errors.jsonl. `
        + "Corrija (ou marque auto_fixed) antes do release; para empacotar mesmo assim, repita com force: true.",
      nextReminder: "Resolva os erros abertos em logs/errors.jsonl (ou justifique force:true) e rode validate_patch antes do release.",
    };
  }
  if (dryRun) {
    return {
      ok: preflightReport.ok, dryRun: true, blocked: false, project: ctx.slug, preflight: preflightReport,
      planned: {
        mode: modo, version: versao, script, outputDir: opts.outputDir || "(06_build, definido pelo script)",
        sourceDir: opts.sourceDir || "(detectado pelo script)", openIssues: aberto.length,
        force: opts.force === true,
      },
      message: `dry-run: pré-voo ${preflightReport.ok ? "ok" : "com pendências"}; instalador NSIS NÃO foi gerado.`,
      nextReminder: "Confirme com o usuário e rode sem dryRun para gerar o .exe; builds iterativos continuam sem instalador.",
    };
  }

  registerStageTools(ctx.slug, "installer");
  for (const t of Array.isArray(opts.extraTools) ? opts.extraTools : []) {
    if (t && t.name) registerProjectTool(ctx.slug, { ...t, stage: t.stage || "manual" });
  }
  const credits = readCredits(ctx.slug);

  const args = [script, "--project-slug", ctx.slug, "--json"];
  if (opts.mode) args.push("--mode", String(opts.mode));
  if (opts.sourceDir) args.push("--source-dir", String(opts.sourceDir));
  if (opts.outputDir) args.push("--output-dir", String(opts.outputDir));
  args.push("--version", String(opts.version || "1.0"));
  if (opts.translator) args.push("--translator", String(opts.translator));
  if (opts.reviewer) args.push("--reviewer", String(opts.reviewer));
  if (Array.isArray(opts.extraTools) && opts.extraTools.length) args.push("--extra-tools", JSON.stringify(opts.extraTools));
  if (opts.extractIcon === false) args.push("--no-icon");

  const r = spawnSync(pickPython(), args, {
    encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    maxBuffer: 64 * 1024 * 1024,
    timeout: 6 * 60 * 60 * 1000,
  });
  const report = parseJsonOutput(r.stdout) || {
    ok: false,
    error: (r.stderr || r.stdout || "").slice(-2000) || `script saiu com código ${r.status}`,
  };

  if (!report.ok) {
    logEvent(ctx.slug, {
      stage: "06_build",
      severity: "error",
      code: CODES.INSTALLER_BUILD_FAILED,
      target: { file: report.installerPath || "" },
      message: `Falha ao compilar o instalador NSIS: ${report.error || "erro desconhecido"}`,
      suggested_action: "Rodar scripts/setup_nsis.py --json (makensis) e conferir o log do makensis.",
    });
    writeProjectStatus(ctx.slug);
    return { ...report, ok: false, dryRun: false, project: ctx.slug, preflight: preflightReport };
  }

  logEvent(ctx.slug, {
    stage: "06_build",
    severity: "info",
    code: CODES.INSTALLER_BUILT,
    target: { file: report.installerPath || "" },
    message: `Instalador NSIS gerado (${report.mode}): ${report.sizeBytes} byte(s), MD5 ${report.md5}.`,
  });
  const status = writeProjectStatus(ctx.slug);
  return {
    ...report,
    dryRun: false,
    project: ctx.slug,
    preflight: preflightReport,
    credits: report.credits || credits,
    toolsCount: (report.credits?.tools || credits.tools || []).length,
    statusPath: status.statusPath,
    reminder: "Instalador é artefato de release: builds iterativos continuam em 06_build/patch ou 06_build/offset_patch.",
    nextReminder: "Entregue o .exe ao usuário e registre a entrega com project_journal(..., scope); builds iterativos seguintes não geram instalador.",
  };
}
