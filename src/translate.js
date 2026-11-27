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
  buildTranslationPrompt,
  buildGlossaryPrompt,
  buildGlossaryCandidates,
  validateTranslations,
} from "./translation-guide.js";
import { loadGlossary } from "./textkit.js";
import { projectContext, addNeedsReview, touchProject, writeProjectStatus } from "./project-manager.js";

export { TRANSLATE_MODEL, SUPPORTED_SOURCE_LANGS, SUPPORTED_TONES, buildGlossaryCandidates, validateTranslations };

async function ollamaGenerate(prompt, model, host) {
  const res = await fetch(`${host.replace(/\/$/, "")}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt, stream: false, think: false }),
  });
  if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  const text = (body.response || "").trim();
  if (!text) throw new Error("Ollama retornou resposta vazia.");
  return text.replace(/^\s*```json\s*|\s*```\s*$/g, "").trim();
}

/** Chave estável da memória de tradução: sha1 da string original. */
export function translationMemoryKey(source) {
  return crypto.createHash("sha1").update(String(source), "utf8").digest("hex");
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

/** Tradução já aprovada para uma string, se existir (reuso sem gastar tokens). */
export function lookupTranslation(file, source) {
  return loadTranslationMemory(file).get(translationMemoryKey(source))?.translation ?? null;
}

/** Grava SÓ pares aprovados; chave = sha1(original), então reenvio não duplica. */
export function rememberApproved(file, pairs, rejected = new Set(), meta = {}) {
  const mem = loadTranslationMemory(file);
  let added = 0, updated = 0;
  const ts = new Date().toISOString();
  for (let i = 0; i < pairs.length; i++) {
    if (rejected.has(i)) continue;
    const { source, translation } = pairs[i] || {};
    if (!source || !translation) continue;
    const key = translationMemoryKey(source);
    const cur = mem.get(key);
    if (cur && cur.translation === translation) continue;
    mem.set(key, { source, translation, at: ts, ...meta });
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
  const list = Array.isArray(texts) ? texts.map(String) : [String(texts)];
  const candidates = buildGlossaryCandidates(list, { minCount: opts.minCount ?? 2, limit: opts.limit ?? 200 });
  if (!candidates.length) {
    return { ok: true, model: TRANSLATE_MODEL, sourceLang, candidates: [], entries: [], message: "Nenhum candidato (textos curtos/dispersos)." };
  }
  const model = opts.model || CONFIG.translateModel || TRANSLATE_MODEL;
  const host = opts.host || CONFIG.ollamaHost;
  const raw = await ollamaGenerate(
    buildGlossaryPrompt(candidates.map((c) => c.term), { sourceLang }),
    model, host
  );
  const m = raw.match(/\[.*\]/s);
  let entries;
  try {
    entries = JSON.parse(m ? m[0] : raw);
  } catch {
    throw new Error(`Glossário fora de JSON: ${raw.slice(0, 300)}`);
  }
  if (!Array.isArray(entries)) throw new Error("Glossário fora do formato (esperava array).");
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const draftPath = opts.glossaryPath || ctx.dirs.glossaryDraft;
  fs.mkdirSync(path.dirname(draftPath), { recursive: true });
  fs.writeFileSync(draftPath, JSON.stringify(entries, null, 1), "utf8");
  if (!ctx.legacy) {
    touchProject(ctx.slug);
    writeProjectStatus(ctx.slug);
  }
  return { ok: true, model, sourceLang, project: ctx.slug, candidates: candidates.slice(0, 50), entries, draftPath };
}

/**
 * Fase 2: traduz lote com glossário + regras anti-literal + tom do jogo.
 * glossaryPath default: glossary.json do projeto (aprovado pelo humano).
 * Roda QA puro no resultado e devolve `qa` (amostra p/ back-translation opcional).
 */
export async function toolTranslateTexts(texts, opts = {}) {
  const sourceLang = opts.sourceLang || "en";
  if (!SUPPORTED_SOURCE_LANGS.includes(sourceLang)) {
    throw new Error(`sourceLang inválido: ${sourceLang} (use ${SUPPORTED_SOURCE_LANGS.join("|")}).`);
  }
  const tone = SUPPORTED_TONES.includes(opts.tone) ? opts.tone : "neutro";
  const list = (Array.isArray(texts) ? texts : [texts]).map(String);
  if (!list.length) throw new Error("texts vazio.");
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const { entries } = loadGlossary(opts.glossaryPath || ctx.dirs.glossary);
  const glossary = entries.filter((e) => e.translate && e.source).map((e) => ({ source: e.source, target: e.target }));
  const model = opts.model || CONFIG.translateModel || TRANSLATE_MODEL;
  const host = opts.host || CONFIG.ollamaHost;
  // Reuso: strings já aprovadas na memória (sha1 da original) não vão ao Ollama.
  const memory = ctx.legacy ? new Map() : loadTranslationMemory(ctx.dirs.translationMemory);
  const translations = list.map((s) => memory.get(translationMemoryKey(s))?.translation ?? null);
  const pending = [];
  for (let i = 0; i < list.length; i++) if (translations[i] === null) pending.push(i);
  if (pending.length) {
    const prompt = buildTranslationPrompt(pending.map((i) => list[i]), { sourceLang, glossary, tone });
    const raw = await ollamaGenerate(prompt, model, host);
    const lines = parseNumbered(raw, pending.length);
    if (!lines) throw new Error(`Tradução fora do formato: ${raw.slice(0, 300)}`);
    pending.forEach((idx, k) => { translations[idx] = lines[k]; });
  }
  const pairs = list.map((s, i) => ({ source: s, translation: translations[i] }));
  const qa = validateTranslations(pairs, { sourceLang, glossary });
  const rejected = new Set(qa.map((f) => f.index));
  let savedTo = null;
  let remembered = { added: 0, updated: 0, total: memory.size };
  if (!ctx.legacy) {
    savedTo = path.join(ctx.dirs.translated, "translations.jsonl");
    const ts = new Date().toISOString();
    fs.appendFileSync(savedTo, pairs.map((p) => JSON.stringify({ ts, model, sourceLang, tone, ...p })).join("\n") + "\n", "utf8");
    remembered = rememberApproved(ctx.dirs.translationMemory, pairs, rejected, { model, sourceLang, tone });
    saveQaReport(ctx, qa, { model, sourceLang, tone, checked: pairs.length });
    if (qa.length) {
      addNeedsReview(ctx.slug, qa.map((f) => ({
        type: "text",
        reason: (f.issues || []).map((i) => i.kind).join(",") || "qa",
        path: savedTo,
        original: f.source,
        current: f.translation,
        issues: f.issues || [],
      })));
    }
    touchProject(ctx.slug);
    writeProjectStatus(ctx.slug);
  }
  return {
    ok: qa.length === 0, model, sourceLang, tone, project: ctx.slug, glossaryApplied: glossary.length,
    translations, qa: qa.slice(0, 50), savedTo,
    reused: list.length - pending.length, translated: pending.length,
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
  const list = Array.isArray(pairs) ? pairs : [];
  if (!list.length) throw new Error("pairs vazio (esperava [{source, translation}]).");
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const { entries } = loadGlossary(opts.glossaryPath || ctx.dirs.glossary);
  const glossary = entries.filter((e) => e.translate && e.source).map((e) => ({ source: e.source, target: e.target }));
  const flagged = validateTranslations(list, { sourceLang, glossary });
  const result = { ok: flagged.length === 0, sourceLang, project: ctx.slug, checked: list.length, flagged: flagged.slice(0, 100) };
  if (!ctx.legacy) {
    result.qaReport = saveQaReport(ctx, flagged, { sourceLang, step: "review_translation", checked: list.length });
    if (flagged.length) {
      addNeedsReview(ctx.slug, flagged.map((f) => ({
        type: "text",
        reason: (f.issues || []).map((i) => i.kind).join(",") || "qa",
        path: ctx.dirs.translated,
        original: f.source,
        current: f.translation,
        issues: f.issues || [],
      })));
    }
    touchProject(ctx.slug);
    writeProjectStatus(ctx.slug);
  }
  const sampleN = Number(opts.backTranslateSample ?? 0);
  if (!opts.backTranslate || sampleN <= 0) return result;
  const model = opts.model || CONFIG.translateModel || TRANSLATE_MODEL;
  const host = opts.host || CONFIG.ollamaHost;
  // Amostra: os primeiros N com maior nº de issues, ou os N primeiros se tudo limpo.
  const pool = (flagged.length ? flagged : list.map((p, i) => ({ index: i, ...p, issues: [] })))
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
