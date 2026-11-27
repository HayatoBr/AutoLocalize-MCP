/** Tools de arquivo/exe: extract_archive / analyze_hardcoded_strings / build_translation_patch. Texturas vivem em textures.js (pipeline interno). */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { CONFIG } from "./config.js";
import { projectContext, initProject, selectProject, listProjectsDetailed, writeProjectStatus } from "./project-manager.js";

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  return { ok: r.status === 0, code: r.status, stdout: (r.stdout||"").slice(0,4000), stderr: (r.stderr||"").slice(0,4000) };
}

export function toolExtractArchive(archivePath, outputDir, projectSlug) {
  if (!archivePath || !fs.existsSync(archivePath)) throw new Error(`Arquivo nao encontrado: ${archivePath}`);
  const ctx = projectContext(projectSlug);
  const out = outputDir || ctx.dirs.extracted;
  fs.mkdirSync(out, { recursive: true });
  const ext = path.extname(archivePath).toLowerCase();
  // .pak via UnrealPakTool (se configurado)
  if (ext === ".pak") {
    const tool = CONFIG.unrealPakTool;
    const probe = run(tool, ["-Help"], { timeout: 15000 });
    if (!probe.ok && !probe.stdout.includes("UnrealPak")) {
      return { ok: false, out, message: `UnrealPakTool nao encontrado (UNREAL_PAK_TOOL=${tool}). Extraia manualmente o .pak para ${out} ou instale o UnrealPakTool.` };
    }
    const r = run(tool, [archivePath, `-Extract`, out], { timeout: 30*60*1000 });
    if (r.ok && !ctx.legacy) writeProjectStatus(ctx.slug);
    return { ok: r.ok, out, project: ctx.slug, detail: (r.stdout+r.stderr).slice(0,2000) };
  }
  // .zip via PowerShell (Windows) ou unzip
  if (ext === ".zip") {
    let r;
    if (process.platform === "win32") r = run("powershell", ["-NoProfile","-Command", `Expand-Archive -LiteralPath '${archivePath}' -DestinationPath '${out}' -Force`], { timeout: 10*60*1000 });
    else r = run("unzip", ["-o", archivePath, "-d", out], { timeout: 10*60*1000 });
    if (!r.ok) throw new Error(`Falha ao extrair zip: ${r.stderr||r.stdout}`);
    if (!ctx.legacy) writeProjectStatus(ctx.slug);
    return { ok: true, out, project: ctx.slug, message: `Extraido para ${out}` };
  }
  throw new Error(`Formato ${ext} sem extrator automatico. Copie o conteudo para ${out} manualmente.`);
}

export function toolAnalyzeHardcodedStrings(exePath, minLen = 4, maxResults = 200) {
  if (!exePath || !fs.existsSync(exePath)) throw new Error(`EXE nao encontrado: ${exePath}`);
  const buf = fs.readFileSync(exePath);
  const results = [];
  const ascii = /[\x20-\x7E]{4,}/g;
  const text = buf.toString("latin1");
  let m;
  while ((m = ascii.exec(text)) !== null && results.length < maxResults) {
    if (m[0].length < minLen) continue;
    if (!/[A-Za-z]{3,}/.test(m[0])) continue;
    results.push({ offset_hex: "0x" + m.index.toString(16).toUpperCase(), length: m[0].length, preview: m[0].slice(0,120) });
  }
  const notes = [];
  if (CONFIG.ghidraPath) notes.push(`Ghidra configurado em ${CONFIG.ghidraPath}: rode analyzeHeadless para xref completas.`);
  else notes.push("Ghidra nao configurado (GHIDRA_PATH vazio): offsets acima sao do scan rapido interno.");
  if (CONFIG.reaMcpUrl) notes.push(`REA MCP configurado em ${CONFIG.reaMcpUrl}.`);
  else notes.push("REA MCP nao configurado (REA_MCP_URL vazio): retorno apenas do scan local.");
  return { ok: true, exe: exePath, size: buf.length, count: results.length, strings: results, notes };
}

export function toolBuildPatch(workDir, outputPath, format = "auto", projectSlug) {
  const ctx = projectContext(projectSlug);
  const dir = workDir || ctx.dirs.translated;
  if (!fs.existsSync(dir)) throw new Error(`Pasta de trabalho nao encontrada: ${dir}`);
  let fmt = format;
  if (fmt === "auto") fmt = (outputPath||"").toLowerCase().endsWith(".pak") ? "pak" : "zip";
  const out = outputPath || path.join(ctx.dirs.build, fmt === "pak" ? "mod_pt.pak" : "mod_pt.zip");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (fmt === "pak") {
    const r = run(CONFIG.unrealPakTool, [`${dir}/*.*`, `-Create=${out}`], { timeout: 30*60*1000 });
    if (!r.ok) return { ok: false, out, project: ctx.slug, message: `UnrealPakTool falhou ou ausente. Compacte ${dir} manualmente. Detalhe: ${(r.stderr||r.stdout).slice(0,1000)}` };
    if (!ctx.legacy) writeProjectStatus(ctx.slug);
    return { ok: true, out, project: ctx.slug, message: `Patch PAK gerado: ${out}` };
  }
  let r;
  if (process.platform === "win32") r = run("powershell", ["-NoProfile","-Command", `Compress-Archive -Path '${dir}\\*' -DestinationPath '${out}' -Force`], { timeout: 10*60*1000 });
  else r = run("bash", ["-c", `cd '${dir}' && zip -r '${out}' .`], { timeout: 10*60*1000 });
  if (!r.ok) throw new Error(`Falha ao reempacotar: ${r.stderr||r.stdout}`);
  if (!ctx.legacy) writeProjectStatus(ctx.slug);
  return { ok: true, out, project: ctx.slug, message: `Patch ZIP gerado: ${out}` };
}

// ---- Tools de projeto (contam no total de 21) ----

/** init_project: cria/atualiza a árvore do jogo e o define como ativo. */
export function toolInitProject(input = {}) {
  return initProject(input);
}

/** select_project: troca o ativo e devolve project.json + resumo do STATUS.md. */
export function toolSelectProject(projectSlug) {
  return selectProject(projectSlug);
}

/** list_projects: ativo + engine + strings extraídas/traduzidas + texturas + fila. */
export function toolListProjects() {
  return listProjectsDetailed();
}
