/**
 * Telemetria estruturada por projeto.
 *
 * Cada etapa do pipeline grava um evento append-only em
 * `projects/<slug>/logs/events.jsonl`; eventos com `severity: "error"` também
 * vão para `logs/errors.jsonl` (leitura rápida do que está aberto).
 *
 * Schema (sempre completo, sem chaves ausentes):
 *   { ts, project, engine, stage, severity, code, target, message,
 *     auto_fixed, suggested_action }
 *
 * O `STATUS.md` do projeto consolida esses eventos + o `build_manifest.json`
 * (`syncProjectStatus` / `writeProjectStatus`).
 *
 * Este módulo não importa `project-manager.js` no topo de propósito: o
 * project-manager lê a telemetria para montar o STATUS, então a dependência
 * fica em uma única direção (evita ciclo ESM).
 */
import fs from "node:fs";
import path from "node:path";
import { CONFIG } from "./config.js";

export const STAGES = [
  "01_extract",
  "02_glossary",
  "03_translate",
  "04_textures",
  "05_review",
  "06_build",
  "promote",
];

export const SEVERITIES = ["info", "warning", "error"];

/** Códigos padronizados de diagnóstico (os demais seguem o prefixo da severidade). */
export const CODES = {
  EXTRACT_TRUNCATED: "E_EXTRACT_TRUNCATED",
  CJK_RESIDUAL: "E_CJK_RESIDUAL",
  FIELD_DIVERGENCE: "E_FIELD_DIVERGENCE",
  ALIAS_DRIFT: "E_ALIAS_DRIFT",
  GLOSSARY_MISS: "E_GLOSSARY_MISS",
  TABLE_SYNC_DIVERGENCE: "W_TABLE_SYNC_DIVERGENCE",
  INJECT_SIZE_MISMATCH: "E_INJECT_SIZE_MISMATCH",
  STALE_PATCH: "W_STALE_PATCH",
  FONT_MISSING_GLYPH: "W_FONT_MISSING_GLYPH",
  FONT_METRIC_DRIFT: "W_FONT_METRIC_DRIFT",
  MANIFEST_UNVERIFIED: "W_MANIFEST_UNVERIFIED",
  MANIFEST_PENDING: "W_MANIFEST_PENDING",
  SCENE_LABEL_CONFLICT: "W_SCENE_LABEL_CONFLICT",
  ASSETS_LABELS: "I_ASSETS_LABELS",
  SCENE_IDS_SYNCED: "I_SCENE_IDS_SYNCED",
  FONT_PATCHED: "I_FONT_PATCHED",
  FIX_PROMOTED: "I_FIX_PROMOTED",
  UI_TABLE_WIDTH: "E_UI_TABLE_WIDTH",
  OFFSET_PATCH: "I_OFFSET_PATCH",
  DLL_METADATA: "I_DLL_METADATA",
  INSTALLER_BUILT: "I_INSTALLER_BUILT",
  INSTALLER_BUILD_FAILED: "E_INSTALLER_BUILD_FAILED",
  VIDEO_TRANSLATED: "I_VIDEO_TRANSLATED",
  VIDEO_FAILED: "E_VIDEO_FAILED",
  VISUAL_QA_CAPTURED: "I_VISUAL_QA_CAPTURED",
  VISUAL_QA_FAILED: "E_VISUAL_QA_FAILED",
};

/** kind do QA -> código de telemetria (mantém os nomes estáveis entre versões). */
const KIND_CODES = {
  "cjk-residual": "E_CJK_RESIDUAL",
  "desc-detail-divergence": "E_FIELD_DIVERGENCE",
  "glossary-divergence": "E_ALIAS_DRIFT",
  "glossary-miss": "E_GLOSSARY_MISS",
  "alias-drift": "E_ALIAS_DRIFT",
  "table-sync-divergence": "W_TABLE_SYNC_DIVERGENCE",
  empty: "E_EMPTY_TRANSLATION",
  "placeholder-mismatch": "E_PLACEHOLDER_MISMATCH",
  "tag-mismatch": "E_TAG_MISMATCH",
  "duplicate-description": "E_DUPLICATE_DESCRIPTION",
  "inject-size-mismatch": "E_INJECT_SIZE_MISMATCH",
  overflow: "E_INJECT_SIZE_MISMATCH",
  "stale-patch": "W_STALE_PATCH",
  "ui-table-width": "E_UI_TABLE_WIDTH",
  "font-glyph-missing": "W_FONT_MISSING_GLYPH",
  "font-metric-drift": "W_FONT_METRIC_DRIFT",
  "manifest-unverified": "W_MANIFEST_UNVERIFIED",
  "manifest-pending": "W_MANIFEST_PENDING",
};

export function codeForIssue(kind, severity = "warning") {
  const key = String(kind || "").trim();
  if (KIND_CODES[key]) return KIND_CODES[key];
  const prefix = severity === "error" ? "E_" : severity === "warning" ? "W_" : "I_";
  const suffix = key.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "EVENT";
  return `${prefix}${suffix}`;
}

/** Slug tolerante (não lança): só para achar a pasta do projeto. */
function asSlug(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

/**
 * Caminhos de telemetria do projeto (ou do modo legado, quando não há slug).
 * Nunca cria pasta; `logEvent` cria.
 */
export function projectLogPaths(slugOrName) {
  const slug = asSlug(slugOrName);
  if (!slug) {
    const dir = path.join(CONFIG.workspaceDir, "logs");
    return { legacy: true, slug: "", dir, events: path.join(dir, "events.jsonl"), errors: path.join(dir, "errors.jsonl") };
  }
  const dir = path.join(CONFIG.projectsDir, slug, "logs");
  return { legacy: false, slug, dir, events: path.join(dir, "events.jsonl"), errors: path.join(dir, "errors.jsonl") };
}

function readEngine(slug) {
  if (!slug) return "";
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(CONFIG.projectsDir, slug, "project.json"), "utf8"));
    return String(meta.engine || "");
  } catch {
    return "";
  }
}

function normalizeTarget(target) {
  if (!target || typeof target !== "object") return {};
  const out = {};
  for (const key of ["table", "id", "field", "kind", "file", "rule", "scope"]) {
    if (target[key] !== undefined && target[key] !== null && String(target[key]) !== "") out[key] = String(target[key]);
  }
  return out;
}

/**
 * Grava um evento (append-only JSONL). Devolve o evento normalizado.
 * `error` é espelhado em `errors.jsonl` para leitura sem varrer o histórico.
 */
export function logEvent(projectSlug, event = {}) {
  const p = projectLogPaths(projectSlug);
  const severity = SEVERITIES.includes(event.severity) ? event.severity : "info";
  const entry = {
    ts: event.ts || new Date().toISOString(),
    project: p.slug || asSlug(event.project) || "workspace",
    engine: String(event.engine || readEngine(p.slug) || ""),
    stage: String(event.stage || "05_review"),
    severity,
    code: String(event.code || codeForIssue(event.stage || "event", severity)),
    target: normalizeTarget(event.target),
    message: String(event.message ?? ""),
    auto_fixed: event.auto_fixed === true,
    suggested_action: String(event.suggested_action ?? ""),
  };
  fs.mkdirSync(p.dir, { recursive: true });
  fs.appendFileSync(p.events, `${JSON.stringify(entry)}\n`, "utf8");
  if (severity === "error") fs.appendFileSync(p.errors, `${JSON.stringify(entry)}\n`, "utf8");
  return entry;
}

/** Lote de eventos (mesma ordem de escrita). */
export function logEvents(projectSlug, events = []) {
  return events.map((e) => logEvent(projectSlug, e));
}

/** Eventos gravados do projeto (ignora linhas quebradas). */
export function readEvents(slugOrName, opts = {}) {
  const p = projectLogPaths(slugOrName);
  if (!fs.existsSync(p.events)) return [];
  let raw = "";
  try { raw = fs.readFileSync(p.events, "utf8"); } catch { return []; }
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    try {
      const doc = JSON.parse(s);
      if (doc && typeof doc === "object") out.push(doc);
    } catch { /* linha truncada: ignora */ }
  }
  if (opts.severity) return out.filter((e) => e.severity === opts.severity);
  if (opts.limit && out.length > opts.limit) return out.slice(-opts.limit);
  return out;
}

const issueKey = (e) => `${e.code}|${e.target?.table || ""}|${e.target?.id || ""}|${e.target?.field || ""}`;

/**
 * Erros ainda abertos: um evento `error` fica aberto até aparecer um evento
 * com o mesmo código+alvo e `auto_fixed: true`.
 */
export function openIssues(events = []) {
  const open = new Map();
  for (const e of events) {
    if (!e || !e.code) continue;
    const key = issueKey(e);
    if (e.severity === "error") {
      const prev = open.get(key);
      open.set(key, { ...e, occurrences: (prev?.occurrences || 0) + 1 });
    } else if (e.auto_fixed === true) {
      open.delete(key);
    }
  }
  return [...open.values()];
}

/** Métricas usadas pelo STATUS.md (por severidade, etapa, código e erros abertos). */
export function summarizeEvents(events = []) {
  const byStage = {};
  const byCode = {};
  const counts = { error: 0, warning: 0, info: 0 };
  let autoFixed = 0;
  for (const e of events) {
    const sev = SEVERITIES.includes(e?.severity) ? e.severity : "info";
    counts[sev]++;
    if (e?.stage) byStage[e.stage] = (byStage[e.stage] || 0) + 1;
    if (e?.code) byCode[e.code] = (byCode[e.code] || 0) + 1;
    if (e?.auto_fixed === true) autoFixed++;
  }
  const open = openIssues(events);
  return {
    total: events.length,
    errors: counts.error,
    warnings: counts.warning,
    infos: counts.info,
    autoFixed,
    byStage,
    byCode,
    openErrors: open.filter((e) => e.severity === "error").length,
    open: open.slice(0, 20),
  };
}

/** Resumo pronto para o STATUS.md (projeto ou legado). */
export function eventSummaryFor(slugOrName) {
  return summarizeEvents(readEvents(slugOrName));
}

/**
 * Regera o STATUS.md do projeto (delegado ao project-manager, que consolida
 * eventos + build_manifest). Import dinâmico evita ciclo ESM.
 */
export async function syncProjectStatus(projectSlug) {
  const { writeProjectStatus, resolveProjectSlug } = await import("./project-manager.js");
  const slug = resolveProjectSlug(projectSlug);
  if (!slug) return { ok: false, legacy: true, message: "Nenhum projeto ativo: syncProjectStatus precisa de projectSlug." };
  return writeProjectStatus(slug);
}
