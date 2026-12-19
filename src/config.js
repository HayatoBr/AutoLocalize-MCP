import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(here, "..");

// ---- Modelo de LLM local unico (texto + visao) ----
// Perfis Ollama criados por config/ollama/Modelfile.{cpu,hibrido} (base
// qwen3-vl:8b-instruct-q4_K_M). O modo padrao e `cpu` (num_gpu 0: RTX livre);
// `hibrido` usa o perfil GPU (8B cabe inteiro nos 8 GB).
// Alternar sem editar codigo: variavel LLM_MODE=cpu|hibrido (tem prioridade)
// ou a chave "mode" em config/llm.json.
export const LLM_CONFIG_FILE = process.env.AUTOLOCALIZE_LLM_CONFIG
  || path.join(PROJECT_ROOT, "config", "llm.json");
export const DEFAULT_LLM_MODELS = {
  cpu: "qwen3-vl-8b-cpu",
  hibrido: "qwen3-vl-8b-gpu",
};

function readLlmConfig() {
  try { return JSON.parse(fs.readFileSync(LLM_CONFIG_FILE, "utf8")); } catch { return {}; }
}

export function normalizeLlmMode(value) {
  const m = String(value ?? "").trim().toLowerCase();
  return (m === "hibrido" || m === "híbrido" || m === "hybrid" || m === "gpu") ? "hibrido" : "cpu";
}

export function resolveLlmMode(env = process.env) {
  const file = readLlmConfig();
  return normalizeLlmMode(env.LLM_MODE ?? file.mode ?? "cpu");
}

export function resolveLlmModel(env = process.env) {
  if (env.LLM_MODEL && String(env.LLM_MODEL).trim()) return String(env.LLM_MODEL).trim();
  const file = readLlmConfig();
  const mode = normalizeLlmMode(env.LLM_MODE ?? file.mode ?? "cpu");
  const models = { ...DEFAULT_LLM_MODELS, ...(file.models || {}) };
  return models[mode] || DEFAULT_LLM_MODELS[mode];
}

export const LLM_MODE = resolveLlmMode();
export const LLM_MODEL = resolveLlmModel();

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
  // Modelo único texto+visão (v0.36.0): qwen3-vl:8b-instruct-q4_K_M via perfil
  // Ollama `qwen3-vl-8b-cpu` (padrão) ou `qwen3-vl-8b-gpu` (LLM_MODE).
  llmMode: LLM_MODE,
  llmModel: LLM_MODEL,
  translateModel: process.env.TRANSLATE_MODEL || LLM_MODEL,
  translateUiModel: process.env.TRANSLATE_UI_MODEL || LLM_MODEL,
  translateGlossaryModel: process.env.TRANSLATE_GLOSSARY_MODEL || LLM_MODEL,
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
