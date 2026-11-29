/**
 * Tradução de texto via Ollama local (qwen3.5:9b) com fluxo glossário-primeiro.
 * Prompts e regras vêm de translation-guide.js (fonte única de verdade).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { CONFIG } from "./config.js";
import {
  TRANSLATE_MODEL,
  SUPPORTED_SOURCE_LANGS,
  SUPPORTED_TONES,
  DRAFT_MODEL,
  DRAFT_TEMPERATURE,
  DRAFT_SYSTEM_PROMPT,
  POLISH_SYSTEM_PROMPT,
  POLISH_NUM_CTX,
  POLISH_TEMPERATURE,
  POLISH_WINDOW_SIZE,
  REPAIR_SYSTEM_PROMPT,
  buildTranslationPrompt,
  buildStructuredTranslationPrompt,
  buildGlossaryPrompt,
  buildGlossaryCandidates,
  buildDraftPrompt,
  buildPolishPrompt,
  buildRepairPrompt,
  buildSegmentPrompt,
  canonicalSpeaker,
  cleanTagEdges,
  fixHighlightTags,
  joinSpeakerLine,
  maskStructure,
  mergeGlossaryDefaults,
  normalizeAliases,
  normalizeGlossaryEntry,
  normalizeSourceText,
  planPolishWindows,
  restoreStructure,
  selectGlossaryTerms,
  splitSpeakerLine,
  structureStatus,
  validateTranslations,
} from "./translation-guide.js";
import { loadGlossary, loadQaLimits, loadQaRules, reviewPairs } from "./textkit.js";
import { projectContext, addNeedsReview, readNeedsReview, resolveNeedsReview, readProject, touchProject, writeProjectStatus } from "./project-manager.js";
import { logEvent, codeForIssue } from "./logger.js";
import { applyPatches } from "./patcher.js";

/** engine do projeto (qa_rules por engine) sem quebrar no modo legado. */
function engineOf(ctx) {
  if (!ctx?.slug) return "";
  try { return String(readProject(ctx.slug).engine || ""); } catch { return ""; }
}

export { TRANSLATE_MODEL, SUPPORTED_SOURCE_LANGS, SUPPORTED_TONES, buildGlossaryCandidates, validateTranslations };

async function ollamaGenerate(prompt, model, host, options = {}) {
  const payload = { model, prompt, stream: false, think: false };
  if (options.system) payload.system = options.system;
  const tuned = {};
  for (const key of ["temperature", "num_ctx", "num_predict"]) {
    if (options[key] !== undefined && options[key] !== null) tuned[key] = options[key];
  }
  if (Object.keys(tuned).length) payload.options = tuned;
  const res = await fetch(`${host.replace(/\/$/, "")}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  const text = (body.response || "").trim();
  if (!text) throw new Error("Ollama retornou resposta vazia.");
  return text.replace(/^\s*```json\s*|\s*```\s*$/g, "").trim();
}

/**
 * Descarga explícita de um modelo do Ollama (`keep_alive: 0`).
 * Entre as fases, libera a VRAM da RTX 2060 Super (8 GB) antes do modelo maior.
 */
async function ollamaUnload(model, host) {
  const res = await fetch(`${host.replace(/\/$/, "")}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, keep_alive: 0, stream: false }),
  });
  if (!res.ok) throw new Error(`Ollama unload ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return { ok: true, status: res.status, model };
}

/**
 * Chave da memória de tradução.
 * Com contexto (table/field): sha1(table + field + source) — termos curtos como
 * "Permanecer" ou "Sombra" deixam de colidir entre contextos diferentes.
 * Sem contexto: sha1(source), mantendo compatibilidade com memórias antigas.
 */
export function translationMemoryKey(source, ctx = {}) {
  const table = String(ctx.table ?? "").trim();
  const field = String(ctx.field ?? "").trim();
  const basis = table || field ? `${table}\u0000${field}\u0000${String(source)}` : String(source);
  return crypto.createHash("sha1").update(basis, "utf8").digest("hex");
}

/** Normaliza a entrada de translate_texts: strings soltas ou registros estruturados. */
export function normalizeTranslateInput(input) {
  const raw = Array.isArray(input) ? input : (input?.records || input?.texts || []);
  return (Array.isArray(raw) ? raw : []).map((item, index) => {
    if (typeof item === "string") {
      return { index, table: "", id: "", field: "", node: "", kind: "", source: item, pivot: "" };
    }
    const record = item || {};
    const source = String(record.source ?? record.text ?? record.original ?? "");
    const pivot = String(record.pivot ?? record.primaryText ?? record.en ?? "");
    return {
      index,
      table: String(record.table ?? ""),
      id: String(record.id ?? ""),
      field: String(record.field ?? ""),
      node: String(record.node ?? ""),
      kind: String(record.kind ?? ""),
      source: source || pivot,
      pivot: source ? pivot : "",
      translate: record.translate,
    };
  }).filter((r) => r.source);
}

/** Chave de retomada: um registro (tabela + id + campo + origem). */
export function translationRecordKey(record) {
  return [record.table || "", record.id || "", record.field || "", record.source || ""].join("\u0000");
}

/** Agrupa campos irmãos do mesmo id (name/description/detail) para o mesmo lote. */
export function groupSiblingRecords(records) {
  const groups = new Map();
  for (const r of records) {
    const key = r.table || r.id ? `${r.table}\u0000${r.id}` : `\u0000#${r.index}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups.values()];
}

/**
 * Lotes de tradução que nunca separam campos irmãos. Um grupo maior que o lote
 * vira lote próprio (história curta x detalhada continuam juntas).
 */
export function planTranslationBatches(records, opts = {}) {
  const batchSize = Math.max(1, Number(opts.batchSize ?? 40));
  const batches = [];
  let current = [];
  for (const group of groupSiblingRecords(records)) {
    if (group.length >= batchSize) {
      if (current.length) { batches.push(current); current = []; }
      batches.push(group);
      continue;
    }
    if (current.length + group.length > batchSize) {
      batches.push(current);
      current = [];
    }
    current.push(...group);
  }
  if (current.length) batches.push(current);
  return batches;
}

function resumeFileFor(ctx) {
  return ctx.legacy ? null : path.join(ctx.dirs.translated, "translate_resume.json");
}

function loadResume(file) {
  const map = new Map();
  if (!file) return map;
  try {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const [k, v] of Object.entries(doc?.entries || {})) {
      if (typeof v === "string") map.set(k, v);
      else if (v?.translation) map.set(k, v.translation);
    }
  } catch { /* primeira execução */ }
  return map;
}

function saveResume(file, map) {
  if (!file || !map.size) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ updatedAt: new Date().toISOString(), entries: Object.fromEntries(map) }, null, 1), "utf8");
  return file;
}

/** Lê a memória como Map chave(sha1) -> {source, translation}. Aceita formato v1. */
export function loadTranslationMemory(file) {
  const mem = new Map();
  try {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const [k, v] of Object.entries(doc?.entries || {})) {
      if (typeof v === "string") mem.set(k, { source: k, translation: v });
      else if (v && v.source && v.translation) mem.set(k, { source: v.source, translation: v.translation });
    }
  } catch { /* primeira vez */ }
  return mem;
}

/** Tradução já aprovada para uma string (contexto opcional), sem gastar tokens. */
export function lookupTranslation(file, source, ctx = {}) {
  const mem = loadTranslationMemory(file);
  return mem.get(translationMemoryKey(source, ctx))?.translation
    ?? mem.get(translationMemoryKey(source))?.translation
    ?? null;
}

/**
 * Grava SÓ pares aprovados. Chave contextual (table+field+source) quando o par
 * traz `table`/`field`; reenvio não duplica porque a chave é estável.
 */
export function rememberApproved(file, pairs, rejected = new Set(), meta = {}) {
  const mem = loadTranslationMemory(file);
  let added = 0, updated = 0;
  const ts = new Date().toISOString();
  for (let i = 0; i < pairs.length; i++) {
    if (rejected.has(i)) continue;
    const { source, translation } = pairs[i] || {};
    if (!source || !translation) continue;
    const key = translationMemoryKey(source, pairs[i]);
    const cur = mem.get(key);
    if (cur && cur.translation === translation) continue;
    mem.set(key, {
      source, translation, at: ts, ...meta,
      ...(pairs[i]?.table ? { table: pairs[i].table } : {}),
      ...(pairs[i]?.field ? { field: pairs[i].field } : {}),
    });
    if (cur) updated++; else added++;
  }
  if (added || updated) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ updatedAt: ts, version: 2, entries: Object.fromEntries(mem) }, null, 1), "utf8");
  }
  return { added, updated, total: mem.size };
}

/** Relatório QA do lote: latest em qa_report.json + histórico em qa_history.jsonl. */
function saveQaReport(ctx, flagged, meta = {}) {
  if (ctx.legacy) return null;
  const at = new Date().toISOString();
  const file = path.join(ctx.dirs.translated, "qa_report.json");
  fs.mkdirSync(ctx.dirs.translated, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ at, ...meta, flagged }, null, 1), "utf8");
  fs.appendFileSync(path.join(ctx.dirs.translated, "qa_history.jsonl"), JSON.stringify({ at, ...meta, flagged: flagged.length }) + "\n", "utf8");
  return file;
}

function parseNumbered(out, count) {
  const lines = {};
  for (const line of out.split("\n")) {
    const m = line.trim().match(/^\[?(\d+)\]?[).:\-]*\s*(.*)$/);
    if (m) {
      const i = Number(m[1]) - 1;
      if (i >= 0 && i < count && m[2].trim()) lines[i] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return Object.keys(lines).length === count ? lines : null;
}

/**
 * Fase 1 (glossário-primeiro): propõe termos fixos a partir dos textos-fonte.
 * Salva rascunho em glossaryPath (default temp/glossary-draft.json) e retorna entries.
 * O agente/usuário revisa o rascunho antes da fase 2.
 */
export async function toolBuildGlossary(texts, opts = {}) {
  const sourceLang = opts.sourceLang || "en";
  if (!SUPPORTED_SOURCE_LANGS.includes(sourceLang)) {
    throw new Error(`sourceLang inválido: ${sourceLang} (use ${SUPPORTED_SOURCE_LANGS.join("|")}).`);
  }
  // Aceita strings (compatibilidade) ou registros {text, table, id, field}.
  const list = Array.isArray(texts) ? texts : (texts ? [texts] : []);
  if (!list.length) throw new Error("texts/records vazio.");
  const candidates = buildGlossaryCandidates(list, {
    minCount: opts.minCount ?? 2,
    limit: opts.limit ?? 200,
    minCountByDomain: opts.minCountByDomain,
  });
  if (!candidates.length) {
    return { ok: true, model: TRANSLATE_MODEL, sourceLang, candidates: [], entries: [], message: "Nenhum candidato (textos curtos/dispersos)." };
  }
  const model = opts.model || CONFIG.translateModel || TRANSLATE_MODEL;
  const host = opts.host || CONFIG.ollamaHost;
  const generate = opts.generate || ollamaGenerate;
  const raw = await generate(buildGlossaryPrompt(candidates, { sourceLang }), model, host);
  const m = raw.match(/\[.*\]/s);
  let parsed;
  try {
    parsed = JSON.parse(m ? m[0] : raw);
  } catch {
    throw new Error(`Glossário fora de JSON: ${raw.slice(0, 300)}`);
  }
  if (!Array.isArray(parsed)) throw new Error("Glossário fora do formato (esperava array).");
  const bySource = new Map(candidates.map((c) => [c.term.toLowerCase(), c]));
  const entries = parsed
    .filter((e) => e && e.source)
    .map((e) => {
      const cand = bySource.get(String(e.source).toLowerCase());
      const entry = normalizeGlossaryEntry({
        ...e,
        domain: e.domain || cand?.domain || "term",
        field: e.field || (cand?.fields || [])[0] || "",
      });
      if (cand && cand.translateHint === false && e.translate === undefined) entry.translate = false;
      return entry;
    });
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const draftPath = opts.glossaryPath || ctx.dirs.glossaryDraft;
  fs.mkdirSync(path.dirname(draftPath), { recursive: true });
  fs.writeFileSync(draftPath, JSON.stringify({
    meta: { status: "draft", sourceLang, model, createdAt: new Date().toISOString(), domains: [...new Set(entries.map((e) => e.domain))] },
    entries,
  }, null, 1), "utf8");
  let applied = 0;
  if (opts.apply === true) {
    const approvedPath = opts.glossaryPath || ctx.dirs.glossary;
    const current = loadGlossary(approvedPath).entries;
    const merged = new Map(current.map((e) => [e.source.toLowerCase(), e]));
    for (const e of entries) merged.set(e.source.toLowerCase(), e);
    fs.writeFileSync(approvedPath, JSON.stringify({
      meta: { status: "approved", updatedAt: new Date().toISOString() },
      entries: [...merged.values()],
    }, null, 1), "utf8");
    applied = entries.length;
  }
  if (!ctx.legacy) {
    touchProject(ctx.slug);
    logEvent(ctx.slug, {
      stage: "02_glossary",
      severity: "info",
      code: "I_GLOSSARY_DRAFT",
      target: { file: draftPath },
      message: `${entries.length} termo(s) propostos em ${candidates.length} candidato(s) · domínios: ${[...new Set(entries.map((e) => e.domain))].join(", ")}`,
      suggested_action: "promote_fix (glossary_alias) para acrescentar aliases/siglas sem reescrever o rascunho.",
    });
    writeProjectStatus(ctx.slug);
  }
  return {
    ok: true, model, sourceLang, project: ctx.slug,
    candidates: candidates.slice(0, 50),
    domains: candidates.reduce((acc, c) => { acc[c.domain] = (acc[c.domain] || 0) + 1; return acc; }, {}),
    entries, applied, draftPath,
  };
}

/**
 * Fase 2: traduz lote com glossário + regras anti-literal + tom do jogo.
 * glossaryPath default: glossary.json do projeto (aprovado pelo humano).
 * Roda QA puro no resultado e devolve `qa` (amostra p/ back-translation opcional).
 */
const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;

function cjkCount(text) {
  return (String(text ?? "").match(CJK_CHAR_RE) || []).length;
}

/** Lê a saída numerada do modelo: aceita 'N|texto' e '[N] texto'. */
export function parsePipedLines(raw, expected = 1) {
  const cleaned = String(raw ?? "").replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "").trim();
  const out = new Map();
  for (const line of cleaned.split(/\r?\n/)) {
    const m = line.trim().match(/^\[?(\d+)\]?\s*[|).:\-]\s*(.+)$/);
    if (!m) continue;
    const n = Number(m[1]);
    if (n >= 1 && n <= expected && !out.has(n)) out.set(n, m[2].trim().replace(/^["']|["']$/g, ""));
  }
  if (!out.size && expected === 1 && cleaned && !/^\[?\d+\]?\s*[|):]/.test(cleaned)) {
    out.set(1, cleaned); // modelo devolveu só a tradução, sem numeração
  }
  return out;
}

/** Prepara um registro para o pipeline: falante fora, markup mascarado. */
function preparePipelineRecord(record, index, entries, sourceLang) {
  const parsed = splitSpeakerLine(record.source);
  const pivot = splitSpeakerLine(record.pivot || "");
  const normalized = normalizeSourceText(parsed.body, sourceLang);
  const { masked, tokens } = maskStructure(normalized.text);
  return {
    index,
    table: record.table || "",
    id: record.id || "",
    field: record.field || "",
    source: record.source,
    bodyZh: normalized.text,
    bodyEn: record.pivot || "",
    maskedBody: masked,
    tokens,
    speaker: canonicalSpeaker(parsed.speaker, pivot.speaker, entries),
    homophoneFixed: normalized.changed,
    hasColorTag: /<color=/i.test(String(record.source ?? "")),
    draft: "",
    polished: "",
  };
}

/** Restaura markup, limpa bordas de tag e recoloca o falante canônico. */
function finalizePipelineItem(item, body, entries) {
  const restored = restoreStructure(body, item.tokens);
  const highlighted = fixHighlightTags(item.source, cleanTagEdges(restored.text), entries);
  const normalized = normalizeAliases(highlighted.text, entries, { ignoreCase: true });
  const text = joinSpeakerLine(item.speaker, normalized.text);
  return {
    text,
    cjk: cjkCount(text),
    structureOk: !restored.missing.length,
    aliases: normalized.replaced,
  };
}

const LINE_BREAKS = new Set(["\\n", "\n"]);

/**
 * Quebra de linha e estrutura fixa: traduz cada segmento e religa os tokens.
 * A posição deixa de ser palpite do modelo e passa a ser construída.
 */
async function repairBySegments(item, cfg) {
  const indexes = item.tokens.map((token, i) => (LINE_BREAKS.has(token) ? i : -1)).filter((i) => i >= 0);
  if (!indexes.length) return null;
  const markers = indexes.map((i) => `__PH_${i}__`);
  const splitRe = new RegExp(`(${markers.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  const parts = item.maskedBody.split(splitRe);
  const out = [];
  for (const part of parts) {
    if (!part) continue;
    if (markers.includes(part) || !part.trim()) { out.push(part); continue; }
    let translated = part;
    try {
      const raw = await cfg.generate(
        buildSegmentPrompt(part, { pivot: item.bodyEn, glossary: selectGlossaryTerms(cfg.entries, item.bodyZh, item.bodyEn) }),
        cfg.polishModel, cfg.host,
        { temperature: 0.1, num_ctx: 2048, num_predict: 300, system: POLISH_SYSTEM_PROMPT },
      );
      cfg.stats.polishCalls++;
      translated = parsePipedLines(raw, 1).get(1) || part;
    } catch { /* mantém o segmento original */ }
    out.push(translated);
  }
  const text = out.join("");
  return structureStatus(text, item.tokens).ok ? text : null;
}

/** Uma passada estrita tenta salvar a string antes de reconstruir por segmentos. */
async function repairPipelineItem(item, cfg) {
  cfg.stats.repairs.attempted++;
  const hasNewline = item.tokens.some((token) => LINE_BREAKS.has(token));
  let text = null;
  let method = "segment_split";
  if (!hasNewline) {
    method = "strict";
    try {
      const raw = await cfg.generate(
        buildRepairPrompt(item, selectGlossaryTerms(cfg.entries, item.bodyZh, item.bodyEn)),
        cfg.polishModel, cfg.host,
        { temperature: 0.1, num_ctx: 2048, num_predict: 500, system: REPAIR_SYSTEM_PROMPT },
      );
      cfg.stats.polishCalls++;
      const candidate = parsePipedLines(raw, 1).get(1) || "";
      if (candidate && structureStatus(candidate, item.tokens).ok) text = candidate;
    } catch { text = null; }
  }
  if (!text) {
    method = "segment_split";
    text = await repairBySegments(item, cfg);
  }
  if (text) {
    cfg.stats.repairs.fixed++;
    if (method === "segment_split") cfg.stats.repairs.segmentSplit++;
    item.repaired = method;
    return text;
  }
  cfg.stats.repairs.failed++;
  return null;
}

/** Fase 1 (rascunho) -> descarga de VRAM -> Fase 2 (polimento por janela do id). */
async function runTwoPhasePipeline(records, pending, cfg) {
  const stats = {
    draftCalls: 0, polishCalls: 0, windows: 0, retries: 0,
    repairs: { attempted: 0, fixed: 0, failed: 0, segmentSplit: 0 },
    speakers: { extracted: 0, normalized: 0 },
    homophones: 0, cjkResidual: 0, structureFailed: 0, unload: null, seconds: 0,
  };
  const started = Date.now();
  const items = pending.map((index) => preparePipelineRecord(records[index], index, cfg.entries, cfg.sourceLang));
  stats.speakers.extracted = items.filter((item) => item.speaker).length;
  stats.homophones = items.filter((item) => item.homophoneFixed).length;
  const results = new Map();
  const repairCfg = { ...cfg, stats };

  // ---- Fase 1: rascunho fiel, lotes curtos
  for (let start = 0; start < items.length; start += 5) {
    const chunk = items.slice(start, start + 5);
    const glossary = selectGlossaryTerms(cfg.entries, chunk.map((c) => c.bodyZh).join(""), chunk.map((c) => c.bodyEn).join(" "));
    let raw = "";
    try {
      raw = await cfg.generate(buildDraftPrompt(chunk, glossary), cfg.draftModel, cfg.host, {
        temperature: DRAFT_TEMPERATURE, num_ctx: 2048, num_predict: 900, system: DRAFT_SYSTEM_PROMPT,
      });
      stats.draftCalls++;
    } catch { raw = ""; }
    const lines = parsePipedLines(raw, chunk.length);
    for (let k = 0; k < chunk.length; k++) {
      const item = chunk[k];
      let text = lines.get(k + 1) || "";
      if (!text) {
        stats.retries++;
        try {
          const rawSolo = await cfg.generate(
            buildDraftPrompt([item], selectGlossaryTerms(cfg.entries, item.bodyZh, item.bodyEn)),
            cfg.draftModel, cfg.host,
            { temperature: DRAFT_TEMPERATURE, num_ctx: 2048, num_predict: 900, system: DRAFT_SYSTEM_PROMPT },
          );
          stats.draftCalls++;
          text = parsePipedLines(rawSolo, 1).get(1) || "";
        } catch { text = ""; }
      }
      item.draft = text || item.bodyZh;
      item.draftFallback = !text;
    }
  }

  // ---- Descarga explícita: a Fase 2 precisa de VRAM livre
  try {
    const down = await cfg.unload(cfg.draftModel, cfg.host);
    stats.unload = { ok: true, model: cfg.draftModel, ...(down && typeof down === "object" ? down : {}) };
  } catch (e) {
    stats.unload = { ok: false, model: cfg.draftModel, error: String(e?.message || e).slice(0, 200) };
  }

  // ---- Fase 2: polimento contexto, sempre dentro do mesmo (tabela, id)
  for (const window of planPolishWindows(items, cfg.windowSize)) {
    const glossary = selectGlossaryTerms(cfg.entries, window.map((w) => w.bodyZh).join(""), window.map((w) => w.bodyEn).join(" "));
    let raw = "";
    try {
      raw = await cfg.generate(buildPolishPrompt(window, glossary), cfg.polishModel, cfg.host, {
        temperature: cfg.polishTemperature, num_ctx: cfg.polishNumCtx, num_predict: 1400, system: POLISH_SYSTEM_PROMPT,
      });
      stats.polishCalls++;
      stats.windows++;
    } catch { raw = ""; }
    const lines = parsePipedLines(raw, window.length);
    for (let k = 0; k < window.length; k++) {
      const item = window[k];
      let text = lines.get(k + 1) || "";
      if (!text) {
        stats.retries++;
        try {
          const rawSolo = await cfg.generate(
            buildPolishPrompt([item], selectGlossaryTerms(cfg.entries, item.bodyZh, item.bodyEn)),
            cfg.polishModel, cfg.host,
            { temperature: cfg.polishTemperature, num_ctx: cfg.polishNumCtx, num_predict: 600, system: POLISH_SYSTEM_PROMPT },
          );
          stats.polishCalls++;
          text = parsePipedLines(rawSolo, 1).get(1) || "";
        } catch { text = ""; }
      }
      item.polished = text;
    }
    const finalized = [];
    for (const item of window) {
      let body = item.polished || item.draft;
      if (!structureStatus(body, item.tokens).ok) {
        const repaired = await repairPipelineItem(item, repairCfg);
        if (repaired) body = repaired;
      }
      const out = finalizePipelineItem(item, body, cfg.entries);
      stats.cjkResidual += out.cjk;
      if (!out.structureOk) stats.structureFailed++;
      if (item.speaker) stats.speakers.normalized++;
      results.set(item.index, out.text);
      finalized.push([item.index, out.text]);
    }
    if (cfg.onProgress) cfg.onProgress(finalized);
  }

  stats.seconds = Number(((Date.now() - started) / 1000).toFixed(2));
  return { results, stats };
}

/** Passe único (fallback): mesmo tratamento de falante/markup, sem Fase 2 em lote. */
async function runSinglePass(records, batches, cfg) {
  const stats = {
    calls: 0, retries: 0, repaired: 0, forcedPolish: 0,
    speakers: { extracted: 0, normalized: 0 }, homophones: 0, cjkResidual: 0, structureFailed: 0,
  };
  const results = new Map();
  for (const batch of batches) {
    const prepared = batch.map((record) => preparePipelineRecord(record, record.index, cfg.entries, cfg.sourceLang));
    stats.speakers.extracted += prepared.filter((item) => item.speaker).length;
    stats.homophones += prepared.filter((item) => item.homophoneFixed).length;
    const promptRecords = prepared.map((item) => ({ ...item, source: item.maskedBody, pivot: item.bodyEn }));
    const raw = await cfg.generate(cfg.buildPrompt(promptRecords), cfg.model, cfg.host);
    stats.calls++;
    const lines = parseNumbered(raw, prepared.length);
    if (!lines) throw new Error(`Tradução fora do formato: ${raw.slice(0, 300)}`);
    for (let k = 0; k < prepared.length; k++) {
      const item = prepared[k];
      let value = lines[k];
      // Blindagem 2: toda linha com <color=...> passa pelo polimento.
      if (item.hasColorTag) {
        try {
          const rawPolish = await cfg.generate(
            buildSegmentPrompt(item.maskedBody, { pivot: item.bodyEn, glossary: selectGlossaryTerms(cfg.entries, item.bodyZh, item.bodyEn) }),
            cfg.polishModel, cfg.host,
            { temperature: cfg.polishTemperature, num_ctx: cfg.polishNumCtx, num_predict: 600, system: POLISH_SYSTEM_PROMPT },
          );
          stats.calls++;
          const polished = parsePipedLines(rawPolish, 1).get(1) || "";
          if (polished && structureStatus(polished, item.tokens).ok) {
            value = polished;
            stats.forcedPolish++;
          }
        } catch { /* mantém o rascunho */ }
      }
      if (item.tokens.length && !structureStatus(value, item.tokens).ok) {
        const repairCfg = { ...cfg, stats: { polishCalls: 0, repairs: { attempted: 0, fixed: 0, failed: 0, segmentSplit: 0 } } };
        const repaired = await repairPipelineItem(item, repairCfg);
        stats.calls += repairCfg.stats.polishCalls;
        if (repaired) { value = repaired; stats.repaired++; }
      }
      const out = finalizePipelineItem(item, value, cfg.entries);
      stats.cjkResidual += out.cjk;
      if (!out.structureOk) stats.structureFailed++;
      if (item.speaker) stats.speakers.normalized++;
      results.set(item.index, out.text);
    }
  }
  return { results, stats };
}

/**
 * Translate em lote com suporte a registros estruturados.
 *
 * - `texts`: strings soltas (modo clássico) OU `records` [{table,id,field,source,pivot}].
 * - Pareamento primário + pivô: o original (ex.: zh) manda no sentido, o inglês
 *   serve de apoio estrutural. Campos irmãos do mesmo id nunca se separam.
 * - Retomada automática: 03_translated/translate_resume.json guarda o que já foi
 *   aprovado; reexecutar continua de onde parou (sem regastar tokens).
 */
export async function toolTranslateTexts(texts, opts = {}) {
  const sourceLang = opts.sourceLang || "en";
  if (!SUPPORTED_SOURCE_LANGS.includes(sourceLang)) {
    throw new Error(`sourceLang inválido: ${sourceLang} (use ${SUPPORTED_SOURCE_LANGS.join("|")}).`);
  }
  const tone = SUPPORTED_TONES.includes(opts.tone) ? opts.tone : "neutro";
  const records = normalizeTranslateInput(opts.records ? { records: opts.records } : texts);
  if (!records.length) throw new Error("texts/records vazio.");
  const pivotLang = opts.pivotLang || (records.some((r) => r.pivot) ? "en" : "");
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const { entries: projectEntries } = loadGlossary(opts.glossaryPath || ctx.dirs.glossary);
  // Base canônica ZH (controles + entidades) sem sobrescrever o glossário do projeto.
  const entries = mergeGlossaryDefaults(projectEntries, sourceLang);
  const glossary = entries.filter((e) => e.source).map((e) => ({
    source: e.source, target: e.target, translate: e.translate !== false, aliases: e.aliases || [],
  }));
  const glossaryMap = new Map(entries.map((e) => [String(e.source).toLowerCase(), e]));
  const host = opts.host || CONFIG.ollamaHost;
  const customGenerate = typeof opts.generate === "function";
  const generate = opts.generate || ollamaGenerate;
  const unload = opts.unload || ollamaUnload;
  // Pipeline em 2 fases é o padrão. Um gerador injetado (testes/offline) não
  // distingue modelos, então degrada para passe único salvo pedido explícito.
  const pipelineMode = opts.pipelineMode === "2phase" ? "2phase"
    : opts.pipelineMode === "single" ? "single"
      : (customGenerate ? "single" : "2phase");
  const draftModel = opts.draftModel || CONFIG.translateDraftModel || DRAFT_MODEL;
  const polishModel = opts.polishModel || opts.model || CONFIG.translateModel || TRANSLATE_MODEL;
  const model = polishModel;
  const windowSize = Math.max(1, Number(opts.windowSize ?? POLISH_WINDOW_SIZE));
  const polishNumCtx = Number(opts.polishNumCtx ?? POLISH_NUM_CTX);
  const polishTemperature = Number(opts.polishTemperature ?? POLISH_TEMPERATURE);
  const memory = ctx.legacy ? new Map() : loadTranslationMemory(ctx.dirs.translationMemory);
  const resumeFile = opts.resume === false ? null : resumeFileFor(ctx);
  const resume = loadResume(resumeFile);

  const translations = new Array(records.length).fill(null);
  const source = new Array(records.length).fill(null);
  records.forEach((r, i) => {
    const key = translationRecordKey(r);
    if (resume.has(key)) { translations[i] = resume.get(key); source[i] = "resume"; return; }
    const hit = memory.get(translationMemoryKey(r.source, r)) || memory.get(translationMemoryKey(r.source));
    if (hit?.translation) { translations[i] = hit.translation; source[i] = "memory"; }
  });

  const pending = records.map((r, i) => i).filter((i) => translations[i] === null);
  const batches = planTranslationBatches(pending.map((i) => records[i]), { batchSize: opts.batchSize ?? 40 });
  let translated = 0;
  let pipeline = null;
  if (pending.length && pipelineMode === "2phase") {
    pipeline = await runTwoPhasePipeline(records, pending, {
      entries, sourceLang, host, generate, unload,
      draftModel, polishModel, windowSize, polishNumCtx, polishTemperature,
      onProgress: (finalized) => {
        if (!resumeFile) return;
        for (const [idx, text] of finalized) resume.set(translationRecordKey(records[idx]), text);
        saveResume(resumeFile, resume);
      },
    });
    for (const [idx, value] of pipeline.results) { translations[idx] = value; translated++; }
  } else if (pending.length) {
    const buildPrompt = (batch) => (pivotLang || batch.some((b) => b.table || b.id || b.field))
      ? buildStructuredTranslationPrompt(batch, { sourceLang, pivotLang: pivotLang || "en", glossary, tone })
      : buildTranslationPrompt(batch.map((b) => b.source), { sourceLang, glossary, tone });
    pipeline = await runSinglePass(records, batches, {
      entries, sourceLang, host, generate, polishModel, model,
      polishNumCtx, polishTemperature, buildPrompt,
    });
    for (const [idx, value] of pipeline.results) { translations[idx] = value; translated++; }
  }

  const pairs = records.map((r, i) => ({
    source: r.source, translation: translations[i], table: r.table, id: r.id, field: r.field, kind: r.kind,
    pivot: r.pivot, index: i,
  }));
  const review = reviewPairs(pairs, {
    sourceLang, glossary, glossaryMap,
    qaRules: loadQaRules(engineOf(ctx), ctx.slug).rules,
    qaSlots: loadQaLimits(engineOf(ctx), ctx.slug).slots,
  });
  const errorIdx = new Set();
  for (const f of review.flagged) {
    if ((f.issues || []).some((i) => i.severity === "error")) errorIdx.add(f.index);
  }

  let savedTo = null;
  let remembered = { added: 0, updated: 0, total: memory.size };
  let resumePath = null;
  if (!ctx.legacy) {
    savedTo = path.join(ctx.dirs.translated, "translations.jsonl");
    const ts = new Date().toISOString();
    fs.appendFileSync(savedTo, pairs.map((p) => JSON.stringify({
      ts, model, sourceLang, pivotLang: pivotLang || null, tone,
      table: p.table, id: p.id, field: p.field, kind: p.kind,
      source: p.source, pivot: p.pivot || undefined, translation: p.translation,
    })).join("\n") + "\n", "utf8");
    remembered = rememberApproved(ctx.dirs.translationMemory, pairs, errorIdx, { model, sourceLang, tone });
    for (const p of pairs) {
      if (!p.translation || errorIdx.has(p.index)) continue;
      resume.set(translationRecordKey(records[p.index]), p.translation);
    }
    resumePath = saveResume(resumeFile, resume);
    saveQaReport(ctx, review.flagged, { model, sourceLang, tone, checked: pairs.length, severity: review.summary });
    const queued = [
      ...review.flagged.flatMap((f) => (f.issues || []).filter((i) => i.severity !== "info").map((i) => ({
        type: "text", reason: i.kind, path: savedTo,
        original: f.source, current: f.translation, issues: [i], severity: i.severity,
        table: i.table || f.table, id: i.id || f.id, field: i.field || f.field,
      }))),
      ...review.structural.filter((i) => i.severity !== "info").map((i) => ({
        type: "text", reason: i.kind, path: savedTo,
        original: i.detail, current: "", issues: [i], severity: i.severity,
        table: i.table, id: i.id, field: i.field,
      })),
    ];
    if (queued.length) addNeedsReview(ctx.slug, queued);
    touchProject(ctx.slug);
    const pipelineNote = pipeline?.stats
      ? (pipelineMode === "2phase"
        ? ` · 2 fases (${draftModel} -> ${polishModel}, unload ${pipeline.stats.unload?.ok ? "ok" : "falhou"}, ${pipeline.stats.windows} janela(s), ${pipeline.stats.repairs.fixed} reparo(s))`
        : ` · passe único (${model}, ${pipeline.stats.forcedPolish} polimento(s) forçado(s) de <color>)`)
      : "";
    logEvent(ctx.slug, {
      stage: "03_translate",
      severity: review.ok ? "info" : "warning",
      code: review.ok ? "I_TRANSLATE_BATCH" : "W_TRANSLATE_QA",
      target: { file: savedTo },
      message: `${translated} traduzido(s) · ${records.length - pending.length} reutilizado(s) (memória/resume) · ${batches.length} lote(s)${pipelineNote} · QA: ${review.summary.errors} erro(s) / ${review.summary.warnings} aviso(s)`,
      suggested_action: review.ok ? "" : "apply_patches -> review_translation -> promote_fix",
    });
    writeProjectStatus(ctx.slug);
  }
  return {
    ok: review.ok,
    model, sourceLang, pivotLang: pivotLang || null, tone, project: ctx.slug,
    pipelineMode,
    draftModel: pipelineMode === "2phase" ? draftModel : null,
    polishModel: pipelineMode === "2phase" ? polishModel : model,
    pipeline: pipeline?.stats ? { mode: pipelineMode, ...pipeline.stats } : null,
    glossaryApplied: glossary.length,
    translations: pairs.map((p) => p.translation),
    records: pairs.map((p) => ({
      table: p.table, id: p.id, field: p.field, source: p.source, pivot: p.pivot || "", translation: p.translation,
    })),
    qa: review.flagged.slice(0, 50),
    qaSummary: review.summary,
    structural: review.structural.slice(0, 50),
    savedTo, resumePath,
    batches: batches.length,
    reused: records.length - pending.length,
    reusedFrom: source.reduce((acc, s) => { if (s) acc[s] = (acc[s] || 0) + 1; return acc; }, {}),
    translated,
    memoryAdded: remembered.added, memoryUpdated: remembered.updated,
  };
}

/**
 * QA pós-tradução (melhoria 1): checks puros + back-translation amostral opcional.
 * Sem `backTranslate`, não usa rede e já aponta calques/PT-PT/inglês residual.
 * Com `backTranslate: true`, retraduz amostra (N=data.sample) PT->origem via Ollama
 * e sinaliza divergência forte de sentido (comparação por similaridade de tokens).
 */
export async function toolReviewTranslation(pairs, opts = {}) {
  const sourceLang = opts.sourceLang || "en";
  const given = opts.records ? opts.records : (Array.isArray(pairs) ? pairs : []);
  const withTranslation = given.map((p, index) => ({
    index,
    table: String(p.table ?? ""),
    id: String(p.id ?? ""),
    field: String(p.field ?? ""),
    kind: String(p.kind ?? ""),
    source: String(p.source ?? p.text ?? p.original ?? ""),
    translation: String(p.translation ?? p.target ?? ""),
  })).filter((p) => p.source || p.translation);
  if (!withTranslation.length) throw new Error("pairs vazio (esperava [{source, translation}]).");
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const { entries } = loadGlossary(opts.glossaryPath || ctx.dirs.glossary);
  const glossary = entries.filter((e) => e.source).map((e) => ({
    source: e.source, target: e.target, translate: e.translate !== false, aliases: e.aliases || [],
  }));
  const glossaryMap = new Map(entries.map((e) => [String(e.source).toLowerCase(), e]));
  // Cascata declarativa antes do QA: corrige o que já é regra conhecida.
  const patches = ctx.legacy ? null : applyPatches(ctx.slug);
  const qaRules = loadQaRules(engineOf(ctx), ctx.slug);
  const review = reviewPairs(withTranslation, {
    sourceLang, glossary, glossaryMap, maxGrowth: opts.maxGrowth, qaRules: qaRules.rules,
    qaSlots: loadQaLimits(engineOf(ctx), ctx.slug).slots,
  });
  const result = {
    ok: review.ok, sourceLang, project: ctx.slug, checked: withTranslation.length,
    summary: review.summary,
    flagged: review.flagged.slice(0, 100),
    structural: review.structural.slice(0, 100),
    suppressed: (review.suppressed || []).slice(0, 50),
    patches: patches ? { applied: patches.applied, hits: patches.hits, stale: patches.stale } : null,
    qaRules: { rules: qaRules.rules.length, files: qaRules.files, suppressed: (review.suppressed || []).length },
  };
  if (!ctx.legacy) {
    result.qaReport = saveQaReport(ctx, review.flagged, {
      sourceLang, step: "review_translation", checked: withTranslation.length, severity: review.summary,
    });
    const queue = review.issues.filter((i) => i.severity !== "info");
    if (queue.length) {
      addNeedsReview(ctx.slug, queue.map((i) => ({
        type: "text", reason: i.kind, path: ctx.dirs.translated,
        original: i.table || i.id ? `${i.table || "?"}:${i.id || "?"}:${i.field || "?"}` : i.detail,
        current: "", issues: [i], severity: i.severity, table: i.table, id: i.id, field: i.field,
      })));
    }
    // Telemetria: cada achado vira um evento com código padronizado.
    for (const issue of review.issues.slice(0, 200)) {
      logEvent(ctx.slug, {
        stage: "05_review",
        severity: issue.severity || "warning",
        code: codeForIssue(issue.kind, issue.severity),
        target: { table: issue.table || "", id: issue.id || "", field: issue.field || "" },
        message: issue.detail || issue.kind,
        suggested_action: issue.severity === "error"
          ? "Corrigir a string (translate_texts) ou promover a regra: promote_fix (qa_rule | normalizer_patch | glossary_alias)."
          : "",
      });
    }
    logEvent(ctx.slug, {
      stage: "05_review",
      severity: review.summary.errors ? "error" : review.summary.warnings ? "warning" : "info",
      code: review.summary.errors ? "E_QA_BLOCKED" : "I_QA_PASSED",
      target: { file: ctx.dirs.translated },
      message: `${withTranslation.length} par(es) revisado(s): ${review.summary.errors} erro(s) / ${review.summary.warnings} aviso(s) / ${review.summary.infos} info · ${(review.suppressed || []).length} suprimido(s) por qa_rules`,
      suggested_action: review.summary.errors ? "Corrigir erros antes do build (validate_patch audita o artefato)." : "",
    });
    // Itens já aprovados na fila podem ser limpos numa tacada (resolve_review).
    if (opts.resolve === true) {
      const bad = new Set(review.flagged.map((f) => f.index));
      const approved = new Set(withTranslation
        .filter((_p, i) => !bad.has(i))
        .map((p) => (p.table || p.id || p.field ? `${p.table || "?"}:${p.id || "?"}:${p.field || "?"}` : String(p.source))));
      const ids = readNeedsReview(ctx.slug).items
        .filter((i) => i.type === "text" && (approved.has(String(i.original)) || approved.has(String(i.current))))
        .map((i) => i.id);
      if (ids.length) result.resolved = resolveNeedsReview(ctx.slug, ids);
    }
    touchProject(ctx.slug);
    writeProjectStatus(ctx.slug);
  }
  const sampleN = Number(opts.backTranslateSample ?? 0);
  if (!opts.backTranslate || sampleN <= 0) return result;
  const model = opts.model || CONFIG.translateModel || TRANSLATE_MODEL;
  const host = opts.host || CONFIG.ollamaHost;
  // Amostra: os primeiros N com maior nº de issues, ou os N primeiros se tudo limpo.
  const pool = (review.flagged.length ? review.flagged : withTranslation.map((p) => ({ ...p, issues: [] })))
    .slice(0, Math.min(sampleN, 5));
  const back = [];
  for (const f of pool) {
    const prompt =
      `Back-translate this Brazilian Portuguese game text to ${sourceLang} LITERALLY, ` +
      `to check meaning preservation. Reply with ONLY the back-translation, no commentary.\n\n${f.translation}`;
    try {
      const bt = await ollamaGenerate(prompt, model, host);
      const sim = tokenSimilarity(String(f.source), bt);
      back.push({ index: f.index, backTranslation: bt, similarity: sim, confirm: sim >= 0.35 ? "sentido preservado" : "SENTIDO DIVERGIU — revisar" });
    } catch (e) {
      back.push({ index: f.index, error: String(e.message || e).slice(0, 200) });
    }
  }
  return { ...result, backTranslation: back };
}

function tokenSimilarity(a, b) {
  const tok = (s) => new Set(String(s).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((w) => w.length > 2));
  const A = tok(a), B = tok(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / Math.max(A.size, B.size);
}
