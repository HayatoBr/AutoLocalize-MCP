/** Pipeline interno de texturas (sem delegação externa).
 *
 * Orquestra scripts/textures/ via venv do projeto (tools/env) ou python do PATH:
 *   scripts/textures/texture_pipeline.py  (tradução 1:1 + lote unitário)
 *   scripts/textures/batch_processor.py   (lote com checkpoint/resume)
 *   scripts/textures/ocr_and_style.py     (OCR interno p/ glossário)
 *   scripts/textures/setup_comfy_models.py (check de modelos/API ComfyUI)
 *
 * REGRA ANTI-SOBREPOSIÇÃO: o render só acontece dentro do texture_pipeline.py
 * após validate_clean() aprovar a imagem *_clean.png. Este módulo nunca desenha
 * sobre a original e repassa o status needs_review sem tentar "forçar".
 *
 * styleMode (auto | ui_clean | art_phrase | art_title): auto detecta o perfil por
 * textura; arte usa máscara poligonal + tipografia estilizada, ui_clean usa
 * fonte única. Repassado como --style-mode aos scripts Python.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { CONFIG, PROJECT_ROOT } from "./config.js";
import { buildGlossaryPrompt, buildGlossaryCandidates } from "./translation-guide.js";
import { projectContext, addNeedsReview, touchProject, writeProjectStatus, projectSummary, PROJECTS_DIR, readActiveSlug, registerStageTools } from "./project-manager.js";
import { assessTextUiSurfaces } from "./extract-plan.js";
import { createProgressTracker, progressSummary } from "./progress-tracker.js";
import { check, preflight } from "./preflight.js";

const TEX_DIR = path.join(PROJECT_ROOT, "scripts", "textures");
const STYLE_MODES = ["auto", "ui_clean", "art_phrase", "art_title"];

/** Normaliza o perfil de render pedido pela tool (vazio/"auto" = detecção). */
function normalizeStyleMode(styleMode) {
  const mode = (styleMode ?? "auto").toString().trim().toLowerCase();
  if (!mode || mode === "auto") return "auto";
  if (!STYLE_MODES.includes(mode)) {
    throw new Error(`styleMode inválido: ${styleMode} (use ${STYLE_MODES.join(" | ")}).`);
  }
  return mode;
}

function pickPython() {
  const candidates = [
    path.join(PROJECT_ROOT, "tools", "env", "Scripts", "python.exe"),
    path.join(PROJECT_ROOT, "tools", "env", "bin", "python"),
    path.join(PROJECT_ROOT, ".venv", "Scripts", "python.exe"),
    "python",
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (p !== "python" && fs.existsSync(p)) return p;
    } catch { /* segue */ }
  }
  return "python";
}

export function runPython(args, opts = {}) {
  const python = pickPython();
  const r = spawnSync(python, args, {
    encoding: "utf8",
    timeout: opts.timeoutMs ?? 60 * 60 * 1000,
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      COMFYUI_DIR: CONFIG.comfyDir,
      COMFYUI_URL: CONFIG.comfyUrl,
      COMFYUI_PYTHON: CONFIG.comfyPython,
      COMFYUI_GPU: CONFIG.comfyGpu ? "1" : "0",
      COMFYUI_ARGS: CONFIG.comfyArgs,
      COMFYUI_TIMEOUT_SEC: String(CONFIG.comfyTimeoutSec),
      COMFYUI_MANAGE_SERVER: CONFIG.comfyManageServer ? "1" : "0",
      COMFYUI_SHUTDOWN: CONFIG.comfyShutdown,
      OLLAMA_TRANSLATE_MODEL: process.env.OLLAMA_TRANSLATE_MODEL || CONFIG.llmModel || CONFIG.translateModel,
      PYTHONIOENCODING: "utf-8",
      PYTHONUTF8: "1",
    },
  });
  return { python, ...r };
}

function parseLastJson(stdout) {
  const line = (stdout || "").trim().split("\n").pop() || "";
  return JSON.parse(line);
}

/** Garante que o pipeline interno existe (nada externo é consultado). */
function assertInternalReady() {
  for (const f of ["texture_pipeline.py", "ocr_and_style.py", "batch_processor.py", "comfy_inpaint_workflow.json", "setup_comfy_models.py", "comfy_server.py"]) {
    if (!fs.existsSync(path.join(TEX_DIR, f))) {
      throw new Error(`Pipeline interno incompleto: faltando scripts/textures/${f}.`);
    }
  }
}

function glossaryPaths(projectSlug) {
  const { dirs } = projectContext(projectSlug);
  return { main: dirs.textureGlossary, draft: dirs.textureGlossaryDraft };
}

/** Textura barrada no gate entra na fila unificada de revisão do projeto. */
function queueTextureReview(ctx, source, parsed) {
  if (ctx.legacy) return null;
  return addNeedsReview(ctx.slug, {
    type: "texture",
    path: source,
    original: source,
    current: parsed.clean_path || parsed.new_texture_path || "",
    reason: parsed.reason || parsed.status || "needs_review",
    status: parsed.status,
    clean_path: parsed.clean_path || "",
    hint: parsed.hint || "",
  });
}

function readTextureManifest(manifestPath) {
  if (!manifestPath || !fs.existsSync(manifestPath)) throw new Error(`Manifesto não encontrado: ${manifestPath}`);
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch {
    throw new Error(`Manifesto inválido (JSON): ${manifestPath}`);
  }
  const items = Array.isArray(doc) ? doc : doc.textures;
  if (!Array.isArray(items)) throw new Error("Manifesto precisa ser uma lista ou {textures: [...]}.");
  return items.map((i) => (typeof i === "string" ? { source_png: i } : i))
    .filter((i) => i && i.source_png)
    .map((i) => ({ source_png: i.source_png, safe: i.safe || path.basename(i.source_png) }));
}

/** Checagem leve (sem OCR/rede): workflow + scripts internos existem? */
export function toolTextureGlossaryValidate(manifestPath, opts = {}) {
  const items = readTextureManifest(manifestPath);
  assertInternalReady();
  const projectSlug = opts.projectSlug ?? opts.project;
  const { main } = glossaryPaths(projectSlug);
  // Valida o workflow JSON sem exigir GPU/ComfyUI ativo.
  let wf;
  try {
    wf = JSON.parse(fs.readFileSync(path.join(TEX_DIR, "comfy_inpaint_workflow.json"), "utf8"));
  } catch (e) {
    throw new Error(`comfy_inpaint_workflow.json inválido (JSON): ${e.message}`);
  }
  // "LaMaInpainting" é o class_type registrado pelos custom_nodes instalados
  // (ComfyUI-LamaInpaint e mixlab); o nome antigo fica aceito por compatibilidade.
  if (!wf["3"] || !["LaMaInpainting", "LaMaInpaint"].includes(wf["3"].class_type)) {
    throw new Error("comfy_inpaint_workflow.json inválido: nó 3 deve ser LaMaInpainting.");
  }
  return { ok: fs.existsSync(main), workflowOk: true, manifestTextures: items.length, glossaryPath: main, project: projectContext(projectSlug).slug, internal: true };
}

/**
 * translate_texture interna: 1 imagem -> *_pt via pipeline com gate anti-sobreposição.
 * Retorna { ok, new_texture_path } ou { ok:false, status:'needs_review', ... }.
 * styleMode: auto | ui_clean | art_phrase | art_title (padrão auto).
 */
export function toolTranslateTexture(sourceImagePath, targetLanguage = "Portuguese (Brazil)", projectSlug, styleMode = "auto") {
  assertInternalReady();
  const mode = normalizeStyleMode(styleMode);
  if (!sourceImagePath || !path.isAbsolute(sourceImagePath)) {
    throw new Error("source_image_path precisa ser um caminho absoluto (.png/.tga/.dds).");
  }
  if (!fs.existsSync(sourceImagePath)) {
    throw new Error(`Textura não encontrada: ${sourceImagePath}`);
  }
  if (!targetLanguage?.trim()) throw new Error("target_language não pode ficar vazio.");
  const ctx = projectContext(projectSlug);
  const out = ctx.dirs.pt;
  fs.mkdirSync(out, { recursive: true });
  // HUD: uma textura = um item; as etapas (OCR, LaMa, gate, render) vêm do
  // scripts/textures/texture_pipeline.py pelo mesmo arquivo de progresso.
  const progress = createProgressTracker({
    ctx, taskType: "texture", title: `Textura — ${path.basename(sourceImagePath)}`,
    stage: "Preparando textura", activeModel: "ComfyUI / LaMa (GPU)", total: 1,
  });
  // Qualquer falha depois do HUD aberto tem de terminar em `error` (senão a
  // janela fica esperando um lote que já morreu).
  try {
  // No projeto, a textura de origem fica registrada em 04_textures/original/.
  let originalCopy = null;
  if (!ctx.legacy) {
    fs.mkdirSync(ctx.dirs.original, { recursive: true });
    fs.mkdirSync(ctx.dirs.clean, { recursive: true });
    originalCopy = path.join(ctx.dirs.original, path.basename(sourceImagePath));
    if (path.resolve(originalCopy) !== path.resolve(sourceImagePath) && !fs.existsSync(originalCopy)) {
      fs.copyFileSync(sourceImagePath, originalCopy);
    }
  }
  const args = [path.join("scripts", "textures", "texture_pipeline.py"),
    "--input", sourceImagePath, "--out", out,
    "--glossary", glossaryPaths(projectSlug).main,
    "--style-mode", mode,
    "--comfy-dir", CONFIG.comfyDir, "--comfy-url", CONFIG.comfyUrl];
  if (!ctx.legacy) args.push("--project-slug", ctx.slug);
  if (progress.file) args.push("--progress-file", progress.file);
  if (!CONFIG.comfyManageServer) args.push("--no-manage-server");
  if (!CONFIG.comfyGpu) args.push("--no-gpu");
  const r = runPython(args);
  if (r.status !== 0) {
    let parsed = null;
    try { parsed = parseLastJson(r.stdout); } catch { /* usa stderr */ }
    if (parsed && parsed.status === "needs_review") {
      progress.finish({ stage: `Barrada no gate: ${parsed.reason || "needs_review"}`,
        previewImagePath: parsed.clean_path || "", errors: 0 });
      queueTextureReview(ctx, sourceImagePath, parsed);
      touchProject(ctx.slug);
      if (!ctx.legacy) writeProjectStatus(ctx.slug);
      return { ok: false, project: ctx.slug, progress: progressSummary(progress), ...parsed };
    }
    progress.fail(new Error(parsed?.error || `exit ${r.status ?? "?"}`));
    const err = ((r.stderr || "") + "\n" + (r.stdout || "")).slice(-2000);
    throw new Error(`Pipeline interno de textura falhou (exit ${r.status ?? "?"} via ${r.python}): ${parsed?.error || err || "sem saída"}`);
  }
  const parsed = parseLastJson(r.stdout);
  if (!parsed || parsed.ok !== true) {
    if (parsed && parsed.status === "needs_review") {
      progress.finish({ stage: `Barrada no gate: ${parsed.reason || "needs_review"}`,
        previewImagePath: parsed.clean_path || "" });
      queueTextureReview(ctx, sourceImagePath, parsed);
      touchProject(ctx.slug);
      if (!ctx.legacy) writeProjectStatus(ctx.slug);
      return { ok: false, project: ctx.slug, progress: progressSummary(progress), ...parsed };
    }
    progress.fail(new Error(`Pipeline interno: ${(JSON.stringify(parsed) || "").slice(0, 200)}`));
    throw new Error(`Pipeline interno falhou: ${(JSON.stringify(parsed) || "").slice(0, 500)}`);
  }
  progress.finish({ previewImagePath: parsed.new_texture_path || parsed.clean_path || "" });
  if (!ctx.legacy) {
    touchProject(ctx.slug);
    writeProjectStatus(ctx.slug);
  }
  return {
    ok: true,
    project: ctx.slug,
    progress: progressSummary(progress),
    new_texture_path: parsed.new_texture_path,
    clean_path: parsed.clean_path,
    original_copy: originalCopy,
    style_mode: parsed.style_mode ?? mode,
    style_mode_requested: parsed.style_mode_requested ?? mode,
    style: parsed.style,
    classification: parsed.classification,
    degenerate_accepted: parsed.degenerate_accepted === true,
    via: "scripts/textures/texture_pipeline.py",
    nextReminder: "Confira o PNG em 04_textures/pt contra o original e o clean aprovado; itens barrados no gate ficam em 05_review/needs_review.json.",
  };
  } catch (e) {
    progress.fail(e);
    throw e;
  }
}

/** Lote interno com checkpoint/resume (nunca recomeça do zero). */
export async function toolTranslateTexturesBatch(manifestPath, outputDir, opts = {}) {
  assertInternalReady();
  const items = readTextureManifest(manifestPath);
  void items;
  let glossaryPrepass = null;
  const projectSlug = opts.projectSlug ?? opts.project;
  const ctx = projectContext(projectSlug);
  if (!ctx.legacy) registerStageTools(ctx.slug, "04_textures");
  if (opts.glossaryFirst) {
    glossaryPrepass = await toolTextureGlossaryBuild(manifestPath, {
      limit: opts.glossarySample ?? 40,
      propose: opts.proposeGlossary !== false,
      apply: opts.applyGlossary === true,
      projectSlug,
    });
  }
  const assessment = texturePlanFor(projectSlug);
  const out = outputDir || ctx.dirs.pt;
  fs.mkdirSync(out, { recursive: true });
  const mode = normalizeStyleMode(opts.styleMode);
  // HUD do lote: total = manifesto filtrado; o progresso fino (OCR/LaMa/gate/
  // render e a imagem de prévia) vem do batch_processor.py pelo mesmo arquivo.
  const progress = createProgressTracker({
    ctx, taskType: "texture_batch",
    title: `Lote de Texturas (${items.length})`,
    stage: "Lote de texturas", activeModel: "ComfyUI / LaMa (GPU)",
    total: opts.limit ? Math.min(items.length, Number(opts.limit) || items.length) : items.length,
  });
  try {
  const args = [path.join("scripts", "textures", "batch_processor.py"),
    "--manifest", manifestPath, "--output", out,
    "--glossary", glossaryPaths(projectSlug).main,
    "--style-mode", mode,
    "--comfy-dir", CONFIG.comfyDir, "--comfy-url", CONFIG.comfyUrl];
  if (!ctx.legacy) args.push("--project-slug", ctx.slug);
  if (progress.file) args.push("--progress-file", progress.file);
  if (!CONFIG.comfyManageServer) args.push("--no-manage-server");
  if (!CONFIG.comfyGpu) args.push("--no-gpu");
  if (opts.limit) args.push("--limit", String(opts.limit));
  if (opts.only?.length) args.push("--only", ...opts.only);
  if (opts.skipExisting) args.push("--skip-existing");
  const r = runPython(args, { timeoutMs: 4 * 60 * 60 * 1000 });
  const summaryPath = path.join(ctx.legacy ? out : ctx.dirs.checkpoints, "summary.json");
  let summary = null;
  try {
    if (fs.existsSync(summaryPath)) summary = JSON.parse(fs.readFileSync(summaryPath, "utf8"));
  } catch { /* resumo parcial */ }
  const tail = ((r.stdout || "") + "\n" + (r.stderr || "")).slice(-3000);
  // exit 3 = parcial com needs_review (esperado quando há residual) — não é erro fatal.
  if (r.status !== 0 && r.status !== 3) {
    progress.fail(new Error(`batch_processor exit ${r.status ?? "?"}`));
    touchProject(ctx.slug);
    return { ok: false, project: ctx.slug, out, progress: progressSummary(progress), glossaryPrepass, summaryPath: fs.existsSync(summaryPath) ? summaryPath : null, summary, logTail: tail };
  }
  progress.finish({
    stage: r.status === 3 ? "Lote concluído com revisão pendente" : "Concluído",
    previewImagePath: (summary && Object.values(summary).map((s) => s && (s.new_texture_path || s.clean_path)).filter(Boolean).pop()) || "",
  });
  if (!ctx.legacy) {
    touchProject(ctx.slug);
    writeProjectStatus(ctx.slug);
  }
  return {
    ok: r.status === 0, project: ctx.slug, out, styleMode: mode, glossaryPrepass, summaryPath,
    progress: progressSummary(progress),
    summaryKeys: summary ? Object.keys(summary).length : 0, partial: r.status === 3,
    ocrAssessment: assessment,
    ocrSkipped: assessment.textual && items.length === 0 ? assessment.reason : null,
    nextReminder: "Revise os PNGs em 04_textures/pt e a fila 05_review/needs_review.json antes do rebuild; backup dos originais fica em 04_textures/original/.",
  };
  } catch (e) {
    progress.fail(e);
    throw e;
  }
}

/** import_canva_texture interno: converte export do Canva em asset (PIL, sem projeto externo). */
export function toolImportCanvaTexture(exportPath, originalTexturePath, fit = "liquid", projectSlug, opts = {}) {
  const dryRun = opts.dryRun === true;
  if (!exportPath || !fs.existsSync(exportPath)) throw new Error(`Export não encontrado: ${exportPath}`);
  if (!originalTexturePath || !fs.existsSync(originalTexturePath)) {
    throw new Error(`Textura original não encontrada: ${originalTexturePath}`);
  }
  if (!["liquid", "stretch"].includes(fit)) throw new Error(`fit deve ser "liquid" ou "stretch" (veio ${fit}).`);
  const ctx = projectContext(projectSlug);
  const ext = path.extname(originalTexturePath) || ".png";
  let outPath = "";
  if (!ctx.legacy) outPath = path.join(ctx.dirs.pt, path.basename(originalTexturePath, ext) + "_canva" + ext);
  const expBytes = fs.statSync(exportPath).size;
  const origBytes = fs.statSync(originalTexturePath).size;
  const target = outPath || originalTexturePath.replace(/(\.[^.]+)$/, "_canva$1");
  const supported = [".png", ".tga", ".dds"].includes(ext.toLowerCase());
  const preflightReport = preflight("import_canva_texture", [
    check("export (Canva)", expBytes > 0, `${exportPath} (${expBytes} bytes)`),
    check("textura original", origBytes > 0, `${originalTexturePath} (${origBytes} bytes)`),
    check("fit", true, fit),
    check("extensão suportada", supported, ext),
    check("projeto", true, ctx.legacy ? "modo legado" : ctx.slug),
  ]);
  if (dryRun) {
    return {
      ok: preflightReport.ok, dryRun: true, project: ctx.slug, preflight: preflightReport,
      planned: { out: target, fit, from: exportPath, original: originalTexturePath },
      message: `dry-run: textura seria gravada em ${target}; nada foi gravado.`,
      nextReminder: "Rode sem dryRun para gravar o PNG em 04_textures/pt e conferir contra o original.",
    };
  }
  if (!ctx.legacy) fs.mkdirSync(ctx.dirs.pt, { recursive: true });
  const r = runPython(["-c",
    "import sys,json;from PIL import Image;"
    + "exp=Image.open(sys.argv[1]).convert('RGBA');orig=Image.open(sys.argv[2]).convert('RGBA');"
    + "fit=sys.argv[3];"
    + ("exp2=exp.resize(orig.size,Image.LANCZOS) if fit=='stretch' else exp.resize((orig.size[0],int(exp.size[1]*orig.size[0]/max(1,exp.size[0]))),Image.LANCZOS).crop((0,0,orig.size[0],orig.size[1])) if exp.size[0]>0 else exp;"
    )
    + "out=(sys.argv[4] if len(sys.argv)>4 and sys.argv[4] else sys.argv[2].rsplit('.',1)[0]+'_canva.'+sys.argv[2].rsplit('.',1)[-1]);exp2.save(out);"
    + "print(json.dumps({'status':'success','new_texture_path':out}))",
    exportPath, originalTexturePath, fit, outPath]);
  const out = (r.stdout || "").trim();
  try {
    const parsed = parseLastJson(out);
    if (parsed.status === "success") {
      if (!ctx.legacy) {
        touchProject(ctx.slug);
        writeProjectStatus(ctx.slug);
      }
      return { ok: true, dryRun: false, project: ctx.slug, ...parsed, preflight: preflightReport, via: "scripts/textures (PIL interno)" };
    }
    throw new Error(parsed.message || out.slice(-500));
  } catch (e) {
    if (e.message?.startsWith("Pipeline") || e.message?.startsWith("Resposta")) throw e;
    throw new Error(`import_canva_texture interno falhou (exit ${r.status ?? "?"}): ${((r.stderr || "") + (r.stdout || "")).slice(-1500)}`);
  }
}

/** Heurística pura (sem OCR/rede): candidatos a partir de textos já extraídos. */
export function textureGlossaryCandidates(texts, opts = {}) {
  return buildGlossaryCandidates(texts, opts);
}

/**
 * Glossário das TEXTURAS antes do lote (espelha o fluxo de texto).
 * 1) OCR interno (ocr_and_style.py) na amostra; 2) candidatos; 3) rascunho +
 * proposta via CONFIG.llmModel; 4) funde SOMENTE com apply:true. Glossário mora em
 * temp/workspace/texture_glossary.json (interno, versionável).
 */
export async function toolTextureGlossaryBuild(manifestPath, opts = {}) {
  // Pré-validação (absorve o antigo export órfão toolTextureGlossaryValidate):
  // manifesto + scripts internos + workflow LaMa antes de gastar OCR.
  const validation = toolTextureGlossaryValidate(manifestPath, { projectSlug: opts.projectSlug ?? opts.project });
  const items = readTextureManifest(manifestPath);
  const projectSlug = opts.projectSlug ?? opts.project;
  const ctx = projectContext(projectSlug);
  const { main, draft } = glossaryPaths(projectSlug);
  let current = {};
  try {
    if (fs.existsSync(main)) {
      const doc = JSON.parse(fs.readFileSync(main, "utf8"));
      if (doc && typeof doc === "object") current = doc;
    }
  } catch { /* segue com vazio */ }
  const limit = Number(opts.limit ?? 40);
  const sample = items.slice(0, Math.max(1, limit));
  const listFile = path.join(ctx.dirs.glossaries, "texture-glossary-sample.json");
  fs.mkdirSync(path.dirname(listFile), { recursive: true });
  fs.writeFileSync(listFile, JSON.stringify(sample.map((i) => i.source_png)), "utf8");
  const py =
    "import json,sys;sys.path.insert(0,'scripts/textures');import ocr_and_style as o;"
    + "paths=json.load(open(sys.argv[1],encoding='utf-8'));"
    + "out=[{'file':p,'texts':[r['text'] for r in o.ocr_image(p)]} for p in paths];"
    + "print(json.dumps(out,ensure_ascii=False))";
  const r = runPython(["-c", py, listFile], { timeoutMs: 30 * 60 * 1000 });
  if (r.status !== 0) {
    throw new Error(`OCR interno das texturas falhou (exit ${r.status ?? "?"}): ${((r.stderr || "") + (r.stdout || "")).slice(-1500)}`);
  }
  let ocr;
  try {
    ocr = parseLastJson(r.stdout);
  } catch {
    throw new Error(`OCR retornou formato inválido: ${(r.stdout || "").slice(-500)}`);
  }
  const texts = [];
  for (const row of ocr) for (const t of row.texts || []) if (t && /[A-Za-z]{3,}/.test(t)) texts.push(t);
  const candidates = textureGlossaryCandidates(texts, { minCount: opts.minCount ?? 1 });
  const fresh = candidates.filter((c) => !(c.term in current) && !Object.keys(current).some((k) => k.toLowerCase() === c.term.toLowerCase()));
  const result = { ok: true, project: ctx.slug, validation: { manifestTextures: validation.manifestTextures, workflowOk: validation.workflowOk, glossaryExists: validation.ok }, sampled: sample.length, ocrTexts: texts.length, candidates: candidates.slice(0, 60), fresh: fresh.slice(0, 60), draft, applied: 0, internal: true, nextReminder: "Revise 02_glossaries/texture_glossary.json (entradas por palavra do OCR) antes do lote; memória do jogo fica no projeto." };
  if (opts.propose === false) return result;
  const host = (CONFIG.ollamaHost || "http://127.0.0.1:11434").replace(/\/$/, "");
  const terms = (fresh.length ? fresh : candidates).slice(0, 80).map((c) => c.term);
  if (!terms.length) return result;
  const res = await fetch(`${host}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: CONFIG.translateGlossaryModel || CONFIG.llmModel, prompt: buildGlossaryPrompt(terms, {}), stream: false, think: false }),
  });
  if (!res.ok) throw new Error(`Ollama ${res.status} na proposta do glossário de texturas.`);
  const raw = (await res.json()).response || "";
  const m = raw.match(/\{.*\}/s);
  let entries;
  try {
    entries = JSON.parse(m ? m[0] : raw);
  } catch {
    throw new Error(`Proposta fora de JSON: ${raw.slice(0, 200)}`);
  }
  const draftDoc = Array.isArray(entries) ? Object.fromEntries(entries.filter((e) => e.source && e.target).map((e) => [e.source, e.target])) : entries;
  fs.writeFileSync(draft, JSON.stringify(draftDoc, null, 1), "utf8");
  result.draftEntries = Object.keys(draftDoc).length;
  if (opts.apply === true) {
    const backup = main + ".bak";
    if (fs.existsSync(main)) fs.copyFileSync(main, backup);
    fs.writeFileSync(main, JSON.stringify({ ...current, ...draftDoc }, null, 1), "utf8");
    result.applied = Object.keys(draftDoc).length;
    result.backup = fs.existsSync(backup) ? backup : null;
    touchProject(ctx.slug);
  }
  return result;
}

/** Verifica modelos ComfyUI + API (auto-download se faltar, sem GPU no check-only). */
export function textureComfySetup(opts = {}) {
  assertInternalReady();
  const args = [path.join("scripts", "textures", "setup_comfy_models.py"),
    "--comfy-dir", opts.comfyDir || CONFIG.comfyDir, "--url", opts.url || CONFIG.comfyUrl];
  if (opts.checkOnly) args.push("--check-only");
  if (opts.start) args.push("--start");
  if (opts.stop) { args.push("--stop"); if (opts.pid) args.push("--pid", String(opts.pid)); }
  if (!CONFIG.comfyGpu) args.push("--no-gpu");
  const r = runPython(args, { timeoutMs: 15 * 60 * 1000 });
  try {
    return parseLastJson(r.stdout);
  } catch {
    throw new Error(`setup_comfy_models falhou: ${((r.stderr || "") + (r.stdout || "")).slice(-1000)}`);
  }
}

/**
 * Plano de textura do projeto: se a UI é textual e não há textura de menu
 * candidata, o OCR em lote é dispensável (evita processar milhares de imagens).
 */
export function texturePlanFor(projectSlug) {
  const ctx = projectContext(projectSlug);
  let surfaces = null;
  try { surfaces = JSON.parse(fs.readFileSync(ctx.dirs.projectJson, "utf8")).textSurfaces || null; } catch { surfaces = null; }
  const summary = ctx.legacy ? { texturesOriginal: 0 } : projectSummary(ctx.slug);
  return {
    project: ctx.slug,
    ...assessTextUiSurfaces(surfaces, { candidateTextures: summary.texturesOriginal }),
  };
}

export function textureToolInfo() {
  assertInternalReady();
  const python = pickPython();
  return {
    dir: TEX_DIR,
    projectsDir: PROJECTS_DIR,
    activeProject: readActiveSlug(),
    python,
    pythonFound: python !== "python" && fs.existsSync(python),
    entry: path.join(TEX_DIR, "texture_pipeline.py"),
    batch: path.join(TEX_DIR, "batch_processor.py"),
    server: path.join(TEX_DIR, "comfy_server.py"),
    comfyDir: CONFIG.comfyDir,
    comfyUrl: CONFIG.comfyUrl,
    comfyGpu: CONFIG.comfyGpu,
    comfyManageServer: CONFIG.comfyManageServer,
    comfyShutdown: CONFIG.comfyShutdown,
    internal: true,
  };
}
