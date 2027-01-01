#!/usr/bin/env node
/** AutoLocalize-MCP v0.40.0 — 31 tools (pipeline estruturado + telemetria events.jsonl, patches declarativos, promote_fix, patch_font, project_journal, o gate de release build_nsis_installer, translate_video e a auditoria visual visual_qa_capture). */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import { CONFIG, PROJECTS_ROOT } from "./config.js";
import { TOOL_DESCRIPTIONS } from "./tool-catalog.js";
import { runToolInWorker } from "./worker-run.js";
import {
  toolExtractArchive,
  toolAnalyzeHardcodedStrings,
  toolBuildPatch,
  toolBuildOffsetPatch,
  toolInitProject,
  toolSelectProject,
  toolListProjects,
  toolResolveReview,
  toolPatchFont,
} from "./tools.js";
import { toolTranslateTexture, toolTranslateTexturesBatch, toolImportCanvaTexture, toolTextureGlossaryBuild } from "./textures.js";
import { toolDetectEngine } from "./engines.js";
import { toolValidatePatch, applyGlossary, cleanMap, coverageCheck } from "./textkit.js";
import { toolBuildGlossary, toolTranslateTexts, toolReviewTranslation, TRANSLATE_MODEL } from "./translate.js";
import { toolPlanExtraction, toolExtractionCoverage, toolLocateTextSurfaces } from "./extract-plan.js";
import { toolAnalyzeUnknownFormat } from "./rea.js";
import { toolApplyPatches } from "./patcher.js";
import { toolPromoteFix } from "./promote.js";
import { toolSmokeTestGame, parsePlayerLog } from "./smoke.js";
import { ensureProjectsRoot, toolProjectJournal } from "./project-manager.js";
import { toolBuildNsisInstaller } from "./installer.js";
import { toolTranslateVideo } from "./video.js";
import { toolVisualQaCapture } from "./visual-qa.js";

// coverageCheck/parsePlayerLog sustentam as tools acima via imports re-exportados
// para agentes que leem o codigo-fonte como referencia.
export { coverageCheck, parsePlayerLog };

// Projetos isolados: PROJECTS_ROOT/<slug> (padrão F:\AutoLocalize-MCP\projects;
// legado temp/workspace só sem projeto ativo)
ensureProjectsRoot();
fs.mkdirSync(CONFIG.workspaceDir, { recursive: true });
fs.mkdirSync(CONFIG.translatedDir, { recursive: true });

const SERVER_INSTRUCTIONS = [
  "AutoLocalize-MCP: raiz oficial de projetos = PROJECTS_ROOT (" + PROJECTS_ROOT + "); todo projeto vive em <raiz>/<slug> e nunca na pasta do jogo.",
  "Antes do primeiro comando, leia AGENTS.md por inteiro e o playbook aplicável em playbooks/ (traducao_lote, traducao_texturas, traducao_videos, qa_visual_jogo, build_e_release, novo_jogo_e_extracao, correcao_bug).",
  "Escreva o PRÉ-VOO de 4 linhas antes de qualquer lote, textura/vídeo, QA visual ou build.",
  "HUD de progresso exige projectSlug; lote Python direto exige Progress (scripts/progress_tracker.py) + continue.json + continuar_traducao.bat; AUTOLOCALIZE_NO_HUD=1 é proibido fora de teste.",
  "Windows 11: nunca use visual_qa_capture com mode=\"background\" para jogos; use mode=\"rdp\" (rdpPort 47731) com scripts/qa/setup_qa_session.py up e rode 'setup_qa_session.py down' no fim.",
  "Release: build_offset_patch -> validate_patch(syncManifest:false) -> só gere build_nsis_installer após confirmação explícita do usuário.",
].join(" ");

const server = new McpServer(
  { name: "AutoLocalize-MCP", version: "0.40.0" },
  { instructions: SERVER_INSTRUCTIONS },
);
const asText = (r) => ({ content: [{ type: "text", text: JSON.stringify(r, null, 2) }] });

// ---- Projetos isolados (4 tools) ----
server.tool(
  "init_project",
  TOOL_DESCRIPTIONS.init_project,
  {
    gameDir: z.string(),
    projectName: z.string().optional(),
    slug: z.string().optional(),
    sourceLang: z.string().optional(),
    tone: z.string().optional(),
    engine: z.string().optional(),
    exePath: z.string().optional(),
  },
  async (a) => asText(toolInitProject(a)),
);
server.tool("select_project", TOOL_DESCRIPTIONS.select_project, { projectSlug: z.string() }, async ({ projectSlug }) => asText(toolSelectProject(projectSlug)));
server.tool("list_projects", TOOL_DESCRIPTIONS.list_projects, {}, async () => asText(toolListProjects()));
server.tool("project_journal", TOOL_DESCRIPTIONS.project_journal, {
  projectSlug: z.string().optional(),
  action: z.enum(["add", "list", "summary"]).optional(),
  stage: z.string().optional(),
  scope: z.string().optional(),
  escopo: z.string().optional(),
  area: z.string().optional(),
  problem: z.string().optional(),
  cause: z.string().optional(),
  fix: z.string().optional(),
  files: z.array(z.string()).optional(),
  verification: z.string().optional(),
  next: z.string().optional(),
  entry: z.record(z.any()).optional(),
  limit: z.number().optional(),
}, async (a) => asText(toolProjectJournal(a)));

// ---- Texto/engine/extração (projectSlug opcional em todas) ----
server.tool("extract_archive", TOOL_DESCRIPTIONS.extract_archive, { archivePath: z.string(), outputDir: z.string().optional(), projectSlug: z.string().optional() }, async ({ archivePath, outputDir, projectSlug }) => asText(await runToolInWorker("tools.js", "toolExtractArchive", [archivePath, outputDir, projectSlug])));

// ---- Texturas: pipeline interno (scripts/textures/ + ComfyUI em COMFYUI_DIR) ----
server.tool("translate_texture", TOOL_DESCRIPTIONS.translate_texture, { source_image_path: z.string(), target_language: z.string().optional(), styleMode: z.enum(["auto", "ui_clean", "art_phrase", "art_title"]).optional(), projectSlug: z.string().optional() }, async ({ source_image_path, target_language, styleMode, projectSlug }) => {
  return asText(await runToolInWorker("textures.js", "toolTranslateTexture", [source_image_path, target_language || CONFIG.textureDefaultLanguage, projectSlug, styleMode || "auto"]));
});
server.tool("translate_textures_batch", TOOL_DESCRIPTIONS.translate_textures_batch, { manifestPath: z.string(), outputDir: z.string().optional(), language: z.string().optional(), limit: z.number().optional(), skipExisting: z.boolean().optional(), glossaryFirst: z.boolean().optional(), applyGlossary: z.boolean().optional(), styleMode: z.enum(["auto", "ui_clean", "art_phrase", "art_title"]).optional(), projectSlug: z.string().optional() }, async (a) => {
  return asText(await runToolInWorker("textures.js", "toolTranslateTexturesBatch", [a.manifestPath, a.outputDir, { language: a.language || CONFIG.textureDefaultLanguage, limit: a.limit, skipExisting: a.skipExisting, glossaryFirst: a.glossaryFirst, applyGlossary: a.applyGlossary === true, styleMode: a.styleMode || "auto", projectSlug: a.projectSlug }]));
});
server.tool("texture_glossary_build", TOOL_DESCRIPTIONS.texture_glossary_build, { manifestPath: z.string(), limit: z.number().optional(), apply: z.boolean().optional(), projectSlug: z.string().optional() }, async (a) => {
  return asText(await runToolInWorker("textures.js", "toolTextureGlossaryBuild", [a.manifestPath, { limit: a.limit, apply: a.apply === true, projectSlug: a.projectSlug }]));
});
server.tool("import_canva_texture", TOOL_DESCRIPTIONS.import_canva_texture, { exportPath: z.string(), originalTexturePath: z.string(), fit: z.string().optional(), projectSlug: z.string().optional(), dryRun: z.boolean().optional() }, async ({ exportPath, originalTexturePath, fit, projectSlug, dryRun }) => asText(await runToolInWorker("textures.js", "toolImportCanvaTexture", [exportPath, originalTexturePath, fit || "liquid", projectSlug, { dryRun: dryRun === true }])));

server.tool("analyze_hardcoded_strings", TOOL_DESCRIPTIONS.analyze_hardcoded_strings, { exePath: z.string(), minLen: z.number().optional(), maxResults: z.number().optional() }, async ({ exePath, minLen, maxResults }) => asText(await runToolInWorker("tools.js", "toolAnalyzeHardcodedStrings", [exePath, minLen ?? 4, maxResults ?? 200])));
server.tool("build_translation_patch", TOOL_DESCRIPTIONS.build_translation_patch, {
  workDir: z.string().optional(), outputPath: z.string().optional(), format: z.string().optional(), projectSlug: z.string().optional(),
  inject: z.boolean().optional(), tablesDir: z.string().optional(), uiLang: z.string().optional(),
  sourceAssets: z.string().optional(), manifest: z.boolean().optional(), dryRun: z.boolean().optional(),
}, async (a) => asText(await runToolInWorker("tools.js", "toolBuildPatch", [a.workDir, a.outputPath, a.format || "auto", a.projectSlug, {
  inject: a.inject, tablesDir: a.tablesDir, uiLang: a.uiLang, sourceAssets: a.sourceAssets, manifest: a.manifest, dryRun: a.dryRun === true,
}])));
server.tool("build_offset_patch", TOOL_DESCRIPTIONS.build_offset_patch, {
  projectSlug: z.string().optional(),
  assetsOrig: z.string().optional(),
  assetsPatched: z.string().optional(), dryRun: z.boolean().optional(),
}, async (a) => asText(await runToolInWorker("tools.js", "toolBuildOffsetPatch", [a.projectSlug, {
  assetsOrig: a.assetsOrig, assetsPatched: a.assetsPatched, dryRun: a.dryRun === true,
}])));
// ---- 30ª tool: vídeo com legenda queimada (tarja opaca band / LaMa / ProPainter) ----
server.tool("translate_video", TOOL_DESCRIPTIONS.translate_video, {
  videoPath: z.string(),
  projectSlug: z.string().optional(),
  sourceLang: z.string().optional(),
  roiBottomRatio: z.number().optional(),
  subvideoLength: z.number().optional(),
  inpaintEngine: z.enum(["band", "lama", "propainter"]).optional(),
  videoMode: z.enum(["band", "lama", "propainter"]).optional(),
  fontSize: z.number().optional(),
  reuseAss: z.string().optional(),
  dryRun: z.boolean().optional(),
}, async (a) => asText(await runToolInWorker("video.js", "toolTranslateVideo", [a])));
// ---- 31ª tool: auditoria visual automática em segundo plano (visual_qa_capture) ----
server.tool("visual_qa_capture", TOOL_DESCRIPTIONS.visual_qa_capture, {
  mode: z.enum(["folder", "window", "background", "rdp"]).optional(),
  projectSlug: z.string().optional(),
  inputDir: z.string().optional(),
  exePath: z.string().optional(),
  lang: z.string().optional(),
  launchGame: z.boolean().optional(),
  forceBackground: z.boolean().optional(),
  rdpPort: z.number().int().min(1).max(65535).optional(),
  maxFrames: z.number().optional(),
  intervalSec: z.number().optional(),
  keys: z.array(z.string()).optional(),
  fallbackVision: z.boolean().optional(),
  dryRun: z.boolean().optional(),
}, async (a) => asText(await runToolInWorker("visual-qa.js", "toolVisualQaCapture", [a])));
// ---- Gate final de release: instalador NSIS (29ª tool) ----
server.tool("build_nsis_installer", TOOL_DESCRIPTIONS.build_nsis_installer, {
  projectSlug: z.string().optional(),
  mode: z.enum(["auto", "patch", "offset"]).optional(),
  sourceDir: z.string().optional(),
  outputDir: z.string().optional(),
  version: z.string().optional(),
  translator: z.string().optional(),
  reviewer: z.string().optional(),
  extraTools: z.array(z.object({ name: z.string(), author: z.string().optional(), role: z.string().optional(), stage: z.string().optional() })).optional(),
  extractIcon: z.boolean().optional(),
  force: z.boolean().optional(),
  dryRun: z.boolean().optional(),
}, async (a) => asText(await runToolInWorker("installer.js", "toolBuildNsisInstaller", [a])));
server.tool("plan_extraction", TOOL_DESCRIPTIONS.plan_extraction, { gameDir: z.string(), projectSlug: z.string().optional() }, async ({ gameDir, projectSlug }) => asText(await runToolInWorker("extract-plan.js", "toolPlanExtraction", [gameDir, projectSlug])));
server.tool("locate_text_surfaces", TOOL_DESCRIPTIONS.locate_text_surfaces, {
  gameDir: z.string(), projectSlug: z.string().optional(), uiLang: z.string().optional(),
  includeLevels: z.boolean().optional(), fast: z.boolean().optional(), only: z.array(z.string()).optional(),
}, async (a) => asText(await runToolInWorker("extract-plan.js", "toolLocateTextSurfaces", [a.gameDir, a.projectSlug, a])));
server.tool("resolve_review", TOOL_DESCRIPTIONS.resolve_review, {
  projectSlug: z.string().optional(), ids: z.array(z.string()).optional(), all: z.boolean().optional(),
  reason: z.string().optional(), path: z.string().optional(), type: z.string().optional(), original: z.string().optional(),
  dryRun: z.boolean().optional(),
}, async (a) => asText(toolResolveReview(a)));
server.tool("extraction_coverage", TOOL_DESCRIPTIONS.extraction_coverage, { gameDir: z.string(), jsonlPaths: z.array(z.string()).optional(), projectSlug: z.string().optional() }, async ({ gameDir, jsonlPaths, projectSlug }) => asText(await runToolInWorker("extract-plan.js", "toolExtractionCoverage", [gameDir, jsonlPaths || [], projectSlug])));

// ---- Patches declarativos + promoção de correções (v0.14.0) ----
server.tool("apply_patches", TOOL_DESCRIPTIONS.apply_patches, { projectSlug: z.string().optional(), dryRun: z.boolean().optional() }, async (a) => asText(toolApplyPatches(a)));
server.tool("patch_font", TOOL_DESCRIPTIONS.patch_font, {
  projectSlug: z.string().optional(),
  gameDir: z.string().optional(),
  donorFont: z.string().optional(),
  fontNames: z.array(z.string()).optional(),
  charset: z.string().optional(),
  includeTmp: z.boolean().optional(),
  scan: z.boolean().optional(),
  rebuildAccents: z.boolean().optional(),
  allowResize: z.boolean().optional(),
  dryRun: z.boolean().optional(),
}, async (a) => asText(await runToolInWorker("tools.js", "toolPatchFont", [a])));
server.tool("promote_fix", TOOL_DESCRIPTIONS.promote_fix, {
  projectSlug: z.string().optional(),
  fixType: z.enum(["glossary_alias", "normalizer_patch", "qa_rule", "engine_adapter"]),
  targetScope: z.enum(["global", "engine", "project"]).optional(),
  engine: z.string().optional(),
  rule: z.record(z.any()).optional(),
  reason: z.string().optional(),
  fixtureSample: z.any().optional(),
  dryRun: z.boolean().optional(),
}, async (a) => asText(toolPromoteFix(a)));

// ---- P0 ----
server.tool("detect_engine", TOOL_DESCRIPTIONS.detect_engine, { gameDir: z.string(), projectSlug: z.string().optional() }, async ({ gameDir, projectSlug }) => asText(toolDetectEngine(gameDir, projectSlug)));
server.tool("validate_patch", TOOL_DESCRIPTIONS.validate_patch, {
  workDir: z.string().optional(), strictAccents: z.boolean().optional(), projectSlug: z.string().optional(),
  auditBuild: z.boolean().optional(), fontDir: z.string().optional(), uiLang: z.string().optional(),
  syncManifest: z.boolean().optional(),
}, async (a) => asText(await runToolInWorker("textkit.js", "toolValidatePatch", [a.workDir, {
  strictAccents: a.strictAccents, projectSlug: a.projectSlug, auditBuild: a.auditBuild, fontDir: a.fontDir, uiLang: a.uiLang,
  syncManifest: a.syncManifest === true,
}])));
server.tool("apply_glossary", TOOL_DESCRIPTIONS.apply_glossary, { text: z.string(), field: z.string().optional(), table: z.string().optional(), projectSlug: z.string().optional() }, async ({ text, field, table, projectSlug }) => asText(applyGlossary(text, undefined, { field, table, projectSlug })));
const glossaryRecord = z.object({
  text: z.string().optional(), source: z.string().optional(), table: z.string().optional(),
  id: z.string().optional(), field: z.string().optional(), kind: z.string().optional(),
});
server.tool("build_glossary", TOOL_DESCRIPTIONS.build_glossary, {
  texts: z.array(z.string()).optional(), records: z.array(glossaryRecord).optional(),
  sourceLang: z.string().optional(), projectSlug: z.string().optional(),
  minCount: z.number().optional(), limit: z.number().optional(), apply: z.boolean().optional(),
}, async (a) => asText(await toolBuildGlossary(a.records || a.texts || [], {
  sourceLang: a.sourceLang || "en", projectSlug: a.projectSlug, minCount: a.minCount, limit: a.limit, apply: a.apply,
})));
const translationRecord = z.object({
  table: z.string().optional(), id: z.string().optional(), field: z.string().optional(),
  node: z.string().optional(), kind: z.string().optional(), occurrence: z.number().optional(),
  source: z.string().optional(), text: z.string().optional(), pivot: z.string().optional(),
  translation: z.string().optional(), translate: z.boolean().optional(),
});
server.tool("translate_texts", TOOL_DESCRIPTIONS.translate_texts, {
  texts: z.array(z.string()).optional(), records: z.array(translationRecord).optional(),
  sourceLang: z.string().optional(), pivotLang: z.string().optional(), tone: z.string().optional(),
  model: z.string().optional(), projectSlug: z.string().optional(),
  batchSize: z.number().optional(), resume: z.boolean().optional(),
  pipelineMode: z.enum(["2phase", "single"]).optional(), task: z.enum(["ui", "literary"]).optional(),
  draftModel: z.string().optional(), polishModel: z.string().optional(), complexModel: z.string().optional(),
  windowSize: z.number().optional(), polishNumCtx: z.number().optional(),
  polishTemperature: z.number().optional(),
  tableFilter: z.union([z.string(), z.array(z.string())]).optional(),
  ids: z.array(z.union([z.string(), z.number()])).optional(),
  forceRetranslate: z.boolean().optional(),
  pairTables: z.boolean().optional(),
  tablesDir: z.string().optional(),
  writeTables: z.boolean().optional(),
}, async (a) => asText(await toolTranslateTexts(a.records || a.texts || [], {
  sourceLang: a.sourceLang || "en", pivotLang: a.pivotLang, tone: a.tone || "neutro",
  model: a.model, projectSlug: a.projectSlug,
  batchSize: a.batchSize, resume: a.resume, records: a.records,
  pipelineMode: a.pipelineMode, task: a.task, draftModel: a.draftModel, polishModel: a.polishModel,
  complexModel: a.complexModel,
  windowSize: a.windowSize, polishNumCtx: a.polishNumCtx,
  polishTemperature: a.polishTemperature,
  tableFilter: a.tableFilter, ids: a.ids, forceRetranslate: a.forceRetranslate,
  pairTables: a.pairTables, tablesDir: a.tablesDir, writeTables: a.writeTables,
})));
server.tool("review_translation", TOOL_DESCRIPTIONS.review_translation, {
  pairs: z.array(z.object({
    source: z.string().optional(), translation: z.string().optional(), target: z.string().optional(),
    text: z.string().optional(), original: z.string().optional(), pivot: z.string().optional(),
    table: z.string().optional(), id: z.string().optional(), field: z.string().optional(), kind: z.string().optional(),
  })).optional(),
  records: z.array(translationRecord).optional(),
  sourceLang: z.string().optional(), backTranslate: z.boolean().optional(),
  backTranslateSample: z.number().optional(),
  projectSlug: z.string().optional(), resolve: z.boolean().optional(), maxGrowth: z.number().optional(),
  autoPatches: z.boolean().optional(),
}, async (a) => asText(await toolReviewTranslation(a.pairs || [], {
  sourceLang: a.sourceLang || "en", backTranslate: a.backTranslate === true,
  backTranslateSample: a.backTranslate ? (a.backTranslateSample ?? 3) : 0, projectSlug: a.projectSlug,
  records: a.records, resolve: a.resolve, maxGrowth: a.maxGrowth, autoPatches: a.autoPatches === true,
})));
server.tool("analyze_unknown_format", TOOL_DESCRIPTIONS.analyze_unknown_format, { filePath: z.string() }, async ({ filePath }) => asText(await toolAnalyzeUnknownFormat(filePath)));
// ---- Guards do Gedonia (v0.3.0) ----
server.tool("clean_map", TOOL_DESCRIPTIONS.clean_map, { map: z.record(z.string()) }, async ({ map }) => asText(cleanMap(map)));
server.tool("smoke_test_game", TOOL_DESCRIPTIONS.smoke_test_game, { exePath: z.string(), company: z.string().optional(), product: z.string().optional(), timeoutSec: z.number().optional(), logDir: z.string().optional(), logFile: z.string().optional(), projectSlug: z.string().optional() }, async (a) => asText(await runToolInWorker("smoke.js", "toolSmokeTestGame", [a.exePath, a])));

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("AutoLocalize-MCP online (stdio). 31 tools registradas (pipeline estruturado + telemetria events.jsonl + patches declarativos + promote_fix + patch_font + project_journal + translate_video + visual_qa_capture).");
