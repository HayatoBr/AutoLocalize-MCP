#!/usr/bin/env node
/** AutoLocalize-MCP v0.12.0 — 21 tools (multi-projeto isolado + texturas internas com gate anti-sobreposição). */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import { CONFIG } from "./config.js";
import {
  toolExtractArchive,
  toolAnalyzeHardcodedStrings,
  toolBuildPatch,
  toolInitProject,
  toolSelectProject,
  toolListProjects,
} from "./tools.js";
import { toolTranslateTexture, toolTranslateTexturesBatch, toolImportCanvaTexture, toolTextureGlossaryBuild } from "./textures.js";
import { toolDetectEngine } from "./engines.js";
import { toolValidatePatch, applyGlossary, cleanMap, coverageCheck } from "./textkit.js";
import { toolBuildGlossary, toolTranslateTexts, toolReviewTranslation, TRANSLATE_MODEL } from "./translate.js";
import { toolPlanExtraction, toolExtractionCoverage } from "./extract-plan.js";
import { toolAnalyzeUnknownFormat } from "./rea.js";
import { toolSmokeTestGame, parsePlayerLog } from "./smoke.js";
import { ensureProjectsRoot } from "./project-manager.js";

// coverageCheck/parsePlayerLog sustentam as tools acima via imports re-exportados
// para agentes que leem o codigo-fonte como referencia.
export { coverageCheck, parsePlayerLog };

// Projetos isolados: projects/<slug>/ (legado temp/workspace só sem projeto ativo)
ensureProjectsRoot();
fs.mkdirSync(CONFIG.workspaceDir, { recursive: true });
fs.mkdirSync(CONFIG.translatedDir, { recursive: true });

const server = new McpServer({ name: "AutoLocalize-MCP", version: "0.12.0" });
const asText = (r) => ({ content: [{ type: "text", text: JSON.stringify(r, null, 2) }] });

// ---- Projetos isolados (3 tools) ----
server.tool(
  "init_project",
  {
    gameDir: z.string(),
    projectName: z.string().optional(),
    sourceLang: z.string().optional(),
    tone: z.string().optional(),
    engine: z.string().optional(),
    exePath: z.string().optional(),
  },
  async (a) => asText(toolInitProject(a)),
);
server.tool("select_project", { projectSlug: z.string() }, async ({ projectSlug }) => asText(toolSelectProject(projectSlug)));
server.tool("list_projects", {}, async () => asText(toolListProjects()));

// ---- Texto/engine/extração (projectSlug opcional em todas) ----
server.tool("extract_archive", { archivePath: z.string(), outputDir: z.string().optional(), projectSlug: z.string().optional() }, async ({ archivePath, outputDir, projectSlug }) => asText(toolExtractArchive(archivePath, outputDir, projectSlug)));

// ---- Texturas: pipeline interno (scripts/textures/ + ComfyUI em COMFYUI_DIR) ----
server.tool("translate_texture", { source_image_path: z.string(), target_language: z.string().optional(), styleMode: z.enum(["auto", "ui_clean", "art_phrase", "art_title"]).optional(), projectSlug: z.string().optional() }, async ({ source_image_path, target_language, styleMode, projectSlug }) => {
  const r = toolTranslateTexture(source_image_path, target_language || CONFIG.textureDefaultLanguage, projectSlug, styleMode || "auto");
  return asText(r);
});
server.tool("translate_textures_batch", { manifestPath: z.string(), outputDir: z.string().optional(), language: z.string().optional(), limit: z.number().optional(), skipExisting: z.boolean().optional(), glossaryFirst: z.boolean().optional(), applyGlossary: z.boolean().optional(), styleMode: z.enum(["auto", "ui_clean", "art_phrase", "art_title"]).optional(), projectSlug: z.string().optional() }, async (a) => {
  const r = await toolTranslateTexturesBatch(a.manifestPath, a.outputDir, { language: a.language || CONFIG.textureDefaultLanguage, limit: a.limit, skipExisting: a.skipExisting, glossaryFirst: a.glossaryFirst, applyGlossary: a.applyGlossary === true, styleMode: a.styleMode || "auto", projectSlug: a.projectSlug });
  return asText(r);
});
server.tool("texture_glossary_build", { manifestPath: z.string(), limit: z.number().optional(), apply: z.boolean().optional(), projectSlug: z.string().optional() }, async (a) => {
  const r = await toolTextureGlossaryBuild(a.manifestPath, { limit: a.limit, apply: a.apply === true, projectSlug: a.projectSlug });
  return asText(r);
});
server.tool("import_canva_texture", { exportPath: z.string(), originalTexturePath: z.string(), fit: z.string().optional(), projectSlug: z.string().optional() }, async ({ exportPath, originalTexturePath, fit, projectSlug }) => asText(toolImportCanvaTexture(exportPath, originalTexturePath, fit || "liquid", projectSlug)));

server.tool("analyze_hardcoded_strings", { exePath: z.string(), minLen: z.number().optional(), maxResults: z.number().optional() }, async ({ exePath, minLen, maxResults }) => asText(toolAnalyzeHardcodedStrings(exePath, minLen ?? 4, maxResults ?? 200)));
server.tool("build_translation_patch", { workDir: z.string().optional(), outputPath: z.string().optional(), format: z.string().optional(), projectSlug: z.string().optional() }, async ({ workDir, outputPath, format, projectSlug }) => asText(toolBuildPatch(workDir, outputPath, format || "auto", projectSlug)));
server.tool("plan_extraction", { gameDir: z.string(), projectSlug: z.string().optional() }, async ({ gameDir, projectSlug }) => asText(toolPlanExtraction(gameDir, projectSlug)));
server.tool("extraction_coverage", { gameDir: z.string(), jsonlPaths: z.array(z.string()).optional(), projectSlug: z.string().optional() }, async ({ gameDir, jsonlPaths, projectSlug }) => asText(toolExtractionCoverage(gameDir, jsonlPaths || [], projectSlug)));

// ---- P0 ----
server.tool("detect_engine", { gameDir: z.string(), projectSlug: z.string().optional() }, async ({ gameDir, projectSlug }) => asText(toolDetectEngine(gameDir, projectSlug)));
server.tool("validate_patch", { workDir: z.string().optional(), strictAccents: z.boolean().optional(), projectSlug: z.string().optional() }, async ({ workDir, strictAccents, projectSlug }) => asText(toolValidatePatch(workDir, { strictAccents, projectSlug })));
server.tool("apply_glossary", { text: z.string() }, async ({ text }) => asText(applyGlossary(text)));
server.tool("build_glossary", { texts: z.array(z.string()), sourceLang: z.string().optional(), projectSlug: z.string().optional() }, async ({ texts, sourceLang, projectSlug }) => asText(await toolBuildGlossary(texts, { sourceLang: sourceLang || "en", projectSlug })));
server.tool("translate_texts", { texts: z.array(z.string()), sourceLang: z.string().optional(), tone: z.string().optional(), model: z.string().optional(), projectSlug: z.string().optional() }, async ({ texts, sourceLang, tone, model, projectSlug }) => asText(await toolTranslateTexts(texts, { sourceLang: sourceLang || "en", tone: tone || "neutro", model: model || TRANSLATE_MODEL, projectSlug })));
server.tool("review_translation", { pairs: z.array(z.object({ source: z.string(), translation: z.string() })), sourceLang: z.string().optional(), backTranslate: z.boolean().optional(), projectSlug: z.string().optional() }, async ({ pairs, sourceLang, backTranslate, projectSlug }) => asText(await toolReviewTranslation(pairs, { sourceLang: sourceLang || "en", backTranslate: backTranslate === true, backTranslateSample: backTranslate ? 3 : 0, projectSlug })));
server.tool("analyze_unknown_format", { filePath: z.string() }, async ({ filePath }) => asText(await toolAnalyzeUnknownFormat(filePath)));
// ---- Guards do Gedonia (v0.3.0) ----
server.tool("clean_map", { map: z.record(z.string()) }, async ({ map }) => asText(cleanMap(map)));
server.tool("smoke_test_game", { exePath: z.string(), company: z.string().optional(), product: z.string().optional(), timeoutSec: z.number().optional(), projectSlug: z.string().optional() }, async (a) => asText(toolSmokeTestGame(a.exePath, a)));

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("AutoLocalize-MCP online (stdio). 21 tools registradas (multi-projeto + texturas internas + extração sem perda).");
