import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(here, "..");

const projectsDir = process.env.AUTOLOCALIZE_PROJECTS || path.join(PROJECT_ROOT, "projects");

export const CONFIG = {
  // ---- Projetos isolados (projects/<slug>/) ----
  projectsDir,
  activeProjectFile: path.join(projectsDir, "_active.json"),
  sharedGlossaryFile: path.join(projectsDir, "_shared", "shared_glossary.json"),
  projectSlug: process.env.AUTOLOCALIZE_PROJECT || "",

  // Legado: usado só quando não há projeto ativo (compatibilidade)
  workspaceDir: process.env.AUTOLOCALIZE_WORKSPACE
    || path.join(PROJECT_ROOT, "temp", "workspace"),
  translatedDir: process.env.AUTOLOCALIZE_TRANSLATED
    || path.join(PROJECT_ROOT, "temp", "translated"),

  // ---- Texturas: pipeline 100% interno (scripts/textures/ + ComfyUI local) ----
  comfyDir: process.env.COMFYUI_DIR || String.raw`C:\ComfyUI`,
  comfyUrl: (process.env.COMFYUI_URL || "http://127.0.0.1:8188").replace(/\/$/, ""),
  // Ciclo por chamada: sobe no inicio (GPU) e desliga no fim.
  comfyPython: process.env.COMFYUI_PYTHON || "",
  comfyGpu: process.env.COMFYUI_GPU !== "0",
  comfyArgs: process.env.COMFYUI_ARGS || "",
  comfyTimeoutSec: Number(process.env.COMFYUI_TIMEOUT_SEC || 300),
  comfyManageServer: process.env.COMFYUI_MANAGE_SERVER !== "0",
  comfyShutdown: process.env.COMFYUI_SHUTDOWN || "auto", // auto | force | keep
  textureDefaultLanguage: process.env.TEXTURE_DEFAULT_LANGUAGE || "Portuguese (Brazil)",

  // ---- Tradução de texto (Ollama local, arquitetura híbrida v0.28.0) ----
  // UI curta/controles/glossário: qwen3.5:9b (concisão + teto de largura).
  translateModel: process.env.TRANSLATE_MODEL || "qwen3.5:9b",
  translateUiModel: process.env.TRANSLATE_UI_MODEL || "qwen3.5:9b",
  translateGlossaryModel: process.env.TRANSLATE_GLOSSARY_MODEL || "qwen3.5:9b",
  // Fase 1 do pipeline (rascunho fiel ZH -> PT).
  translateDraftModel: process.env.TRANSLATE_DRAFT_MODEL || "ali6parmak/hy-mt1.5:latest",
  // Fase 2 (polimento literário de diálogo/lore); descarrega a Fase 1 antes (8 GB de VRAM).
  translatePolishModel: process.env.TRANSLATE_POLISH_MODEL || "MHKetbi/Unsloth_gemma3-12b-it:q3_K_M",
  ollamaHost: process.env.OLLAMA_HOST || "http://127.0.0.1:11434",

  // ---- Ferramentas externas opcionais ----
  unrealPakTool: process.env.UNREAL_PAK_TOOL || "UnrealPakTool",
  ghidraPath: process.env.GHIDRA_PATH || "",
  reaMcpUrl: process.env.REA_MCP_URL || "", // ex: http://127.0.0.1:PORT/tools/...
};

export function ensureWorkspace() {
  return { workspaceDir: CONFIG.workspaceDir, translatedDir: CONFIG.translatedDir };
}

export function isWindows() {
  return os.platform() === "win32";
}
