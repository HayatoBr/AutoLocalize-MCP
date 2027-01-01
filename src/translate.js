/**
 * Tradução de texto via Ollama local (modelo único qwen3-vl-8b-gpu) com fluxo glossário-primeiro.
 * Prompts e regras vêm de translation-guide.js (fonte única de verdade).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { CONFIG } from "./config.js";
import {
  TRANSLATE_MODEL,
  UI_MODEL,
  GLOSSARY_MODEL,
  SUPPORTED_SOURCE_LANGS,
  SUPPORTED_TONES,
  DRAFT_MODEL,
  DRAFT_TEMPERATURE,
  DRAFT_SYSTEM_PROMPT,
  POLISH_MODEL,
  COMPLEX_MODEL,
  isComplexSource,
  POLISH_SYSTEM_PROMPT,
  POLISH_NUM_CTX,
  POLISH_TEMPERATURE,
  POLISH_WINDOW_SIZE,
  REPAIR_SYSTEM_PROMPT,
  classifyTranslationTask,
  buildTranslationPrompt,
  buildStructuredTranslationPrompt,
  buildGlossaryPrompt,
  buildGlossaryCandidates,
  buildDraftPrompt,
  buildPolishPrompt,
  buildRepairPrompt,
  buildSegmentPrompt,
  buildCondensePrompt,
  canonicalSpeaker,
  pivotSpeakerName,
  CONDENSE_SYSTEM_PROMPT,
  cleanTagEdges,
  fixHighlightTags,
  hasResidualCjk,
  glossaryMisses,
  joinSpeakerLine,
  loadLanguagePack,
  maskStructure,
  mergeGlossaryDefaults,
  normalizeAliases,
  normalizeGlossaryEntry,
  normalizeSourceText,
  planPolishWindows,
  restoreStructure,
  selectGlossaryTerms,
  shrinkToBudget,
  splitSpeakerLine,
  structureStatus,
  validateTranslations,
  visibleWidth,
  visibleWidthRaw,
} from "./translation-guide.js";
import { columnBudget, loadGlossary, loadQaLimits, loadQaRules, reviewPairs } from "./textkit.js";
import { auditTableSync, filterRecords, loadParallelTableRecords, syncTranslationsToTables } from "./tables.js";
import { projectContext, addNeedsReview, readNeedsReview, resolveNeedsReview, readProject, touchProject, writeProjectStatus } from "./project-manager.js";
import { logEvent, codeForIssue } from "./logger.js";
import { applyPatches } from "./patcher.js";
import { createProgressTracker, progressSummary } from "./progress-tracker.js";

/** engine do projeto (qa_rules por engine) sem quebrar no modo legado. */
function engineOf(ctx) {
  if (!ctx?.slug) return "";
  try { return String(readProject(ctx.slug).engine || ""); } catch { return ""; }
}

export { TRANSLATE_MODEL, UI_MODEL, GLOSSARY_MODEL, SUPPORTED_SOURCE_LANGS, SUPPORTED_TONES, buildGlossaryCandidates, validateTranslations, classifyTranslationTask };


/** Tick assíncrono: durante pausa o event loop continua livre (servidor MCP responde). */
async function progressTick(progress, payload) {
  if (!progress) return;
  if (typeof progress.tickAsync === "function") return progress.tickAsync(payload);
  return progress.tick(payload);
}
export async function ollamaGenerate(prompt, model, host, options = {}) {
  const payload = { model, prompt, stream: false, think: options.think === true };
  if (options.system) payload.system = options.system;
  const tuned = {};
  for (const key of ["temperature", "num_ctx", "num_predict"]) {
    if (options[key] !== undefined && options[key] !== null) tuned[key] = options[key];
  }
  if (Object.keys(tuned).length) payload.options = tuned;
  const post = (body) => fetch(`${host.replace(/\/$/, "")}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let res = await post(payload);
  // Rotas/modelos sem suporte ao campo `think` respondem 400: reenvia sem a chave.
  if (res.status === 400 && Object.prototype.hasOwnProperty.call(payload, "think")) {
    const { think: _think, ...rest } = payload;
    res = await post(rest);
  }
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
      return { index, table: "", id: "", field: "", node: "", kind: "", occurrence: null, source: item, pivot: "" };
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
      occurrence: Number.isInteger(record.occurrence) ? record.occurrence : null,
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
    // Eco de prompt nunca vira memória (senão se autoperpetua em todo lote).
    if (PROMPT_ECHO_RE.test(String(translation))) continue;
    if (pairs[i]?.translate !== false && hasResidualCjk(translation)) continue;
    const key = translationMemoryKey(source, pairs[i]);
    const cur = mem.get(key);
    if (cur && cur.translation === translation) continue;
    mem.set(key, {
      source, translation, at: ts, ...meta,
      ...(pairs[i]?.table ? { table: pairs[i].table } : {}),
      ...(pairs[i]?.field ? { field: pairs[i].field } : {}),
      ...(pairs[i]?.id ? { id: pairs[i].id } : {}),
      // Ocorrência é o que permite auditar a n-ésima `<content>` do mesmo id
      // contra o XML injetado (write-back memória x tabela, v0.28.0).
      ...(Number.isInteger(pairs[i]?.occurrence) ? { occurrence: pairs[i].occurrence } : {}),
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
    const m = line.trim().match(/^\[?(\d+)\]?[|).:\-]*\s*(.*)$/);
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
  // Glossário é tarefa curta e estruturada: modelo único (CONFIG.llmModel).
  const model = opts.model || CONFIG.translateGlossaryModel || GLOSSARY_MODEL;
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
function preparePipelineRecord(record, index, entries, sourceLang, pack = {}) {
  const parsed = splitSpeakerLine(record.source);
  const pivot = splitSpeakerLine(record.pivot || "");
  const normalized = normalizeSourceText(parsed.body, sourceLang, { homophones: pack.homophones || [] });
  const { masked, tokens } = maskStructure(normalized.text);
  // [PIVOT_EN] sai mascarado como [ZH]: tag crua x __PH_n__ fazia o modelo copiar markup.
  const pivotMasked = maskStructure(pivot.body || "").masked;
  return {
    index,
    table: record.table || "",
    id: record.id || "",
    field: record.field || "",
    source: record.source,
    bodyZh: normalized.text,
    bodyEn: pivotMasked,
    maskedBody: masked,
    tokens,
    // Origem ZH com falante => o prefixo do pivô é nome de personagem mesmo com
    // mais de 24 chars ("Seriously injured disciple:"); sem isso o nome sumia da fala.
    speaker: canonicalSpeaker(parsed.speaker, pivot.speaker || (parsed.speaker ? pivotSpeakerName(record.pivot || "") : ""), entries, { speakers: pack.speakers || {} }),
    homophoneFixed: normalized.changed,
    hasColorTag: /<color=/i.test(String(record.source ?? "")),
    // Literal preservado: a marca precisa chegar a usableTranslationBody/QA
    // (sem isso o CJK permitido em translate:false era recusado e a fala saía vazia).
    ...(record.translate === false ? { translate: false } : {}),
    draft: "",
    polished: "",
  };
}

const PROMPT_ECHO_RE = /\[(ZH|PIVOT_EN|RASCUNHO_MT|LIMITE|ATUAL)\]|^\s*#{2,3}\s*\d+\s*$/m;
const PH_LEFTOVER_RE = /__PH_\d+__/g;

const GLOSSARY_REPAIR_SYSTEM_PROMPT =
  "Você revisa uma tradução pt-BR de um jogo. Reescreva a linha INTEIRA mantendo o prefixo "
  + "de quem fala, as tags <color=...>...</color> (com o nome da habilidade traduzido lá dentro) "
  + "e as quebras de linha. Nomes de item/sistema do original NUNCA são resumidos nem "
  + "colocados dentro da tag. Responda só a linha traduzida, sem comentários.";

/**
 * Dica de posição do termo na origem: `嗜血印主动技能<color>借酒浇愁</color>` qualifica o
 * que está dentro da tag, então o alvo entra ANTES dela (o modelo tende a colocar no
 * lugar errado quando só recebe `origem => alvo`).
 */
function termPlacementHint(bodyZh, source) {
  const zh = String(bodyZh ?? "");
  const at = zh.indexOf(String(source ?? ""));
  if (at < 0) return "";
  const nextColor = zh.indexOf("<color", at + String(source).length);
  if (nextColor >= 0 && nextColor - (at + String(source).length) <= 8) {
    return "vem imediatamente ANTES da tag <color> e qualifica o nome dentro dela; não coloque o termo dentro da tag";
  }
  const prevClose = zh.lastIndexOf("</color>", at);
  if (prevClose >= 0 && at - prevClose <= 8) return "vem logo DEPOIS do fechamento de uma tag <color>";
  return "";
}

/**
 * Reparo dirigido por glossário: uma chamada por fala que perdeu termo obrigatório.
 * É a causa (o modelo ignorou o glossário), não a string: o termo entra pela
 * instrução e a linha só é aceita se o QA determinístico concordar.
 */
async function repairGlossaryText(item, text, misses, cfg) {
  if (!cfg?.generate || !text) return "";
  const terms = misses.map((m) => {
    const hint = termPlacementHint(item.bodyZh, m.source);
    return `- ${m.source} => ${m.target}${hint ? ` (${hint})` : ""}`;
  }).join("\n");
  const prompt = `ORIGINAL (ZH): ${item.bodyZh}\nPIVÔ (EN): ${item.bodyEn || "(sem pivô)"}\n`
    + `TRADUÇÃO ATUAL: ${text}\nTERMOS OBRIGATÓRIOS:\n${terms}`;
  let out = "";
  try {
    const raw = await cfg.generate(prompt, cfg.polishModel, cfg.host, {
      temperature: 0.1, num_ctx: cfg.polishNumCtx, num_predict: 600, system: GLOSSARY_REPAIR_SYSTEM_PROMPT,
    });
    if (cfg.stats) cfg.stats.polishCalls = (cfg.stats.polishCalls || 0) + 1;
    // Fala com \n é multi-linha: mantém as linhas até o modelo começar a comentar.
    const kept = [];
    for (const line of String(raw ?? "").replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean)) {
      if (/^(nota|observa[çc][ãa]o|explica[çc][ãa]o|corre[çc][ãa]o)\s*[:\-]/i.test(line)) break;
      kept.push(line.replace(/^\s*\d+\s*[|.]\s*/, ""));
    }
    out = kept.join("\n").replace(/^Falante:\s*/i, "").replace(/^["“']([\s\S]*)["”']$/, "$1").trim();
  } catch { return ""; }
  if (!out || PROMPT_ECHO_RE.test(out)) return "";
  if (hasResidualCjk(out)) return "";
  return out;
}

/** Aplica o reparo de glossário numa linha finalizada (sem tocar no que já está ok). */
async function applyGlossaryRepair(item, text, cfg, stats) {
  if (!text || !cfg.entries?.length || !cfg.generate) return text;
  const miss = (value) => glossaryMisses({ source: item.source, pivot: item.bodyEn, translation: value, translate: item.translate }, cfg.entries);
  const misses = miss(text);
  if (!misses.length) return text;
  stats.glossaryRepairs ||= { attempted: 0, fixed: 0 };
  stats.glossaryRepairs.attempted++;
  const fixed = await repairGlossaryText(item, text, misses, { ...cfg, stats });
  if (fixed && !miss(fixed).length) {
    stats.glossaryRepairs.fixed++;
    return fixed;
  }
  return text;
}
/**
 * Teto de caracteres do CORPO da fala para superfícies de uma linha só
 * (`qa_limits.singleLine`): o prefixo `<Falante>: ` já ocupa parte das colunas.
 * Sem slot assim, devolve 0 (nenhum limite extra no prompt).
 */
function dialogBudget(items, qaSlots) {
  if (!Array.isArray(qaSlots) || !qaSlots.length) return;
  for (const item of items) {
    const slot = columnBudget(qaSlots, item.table, item.field);
    if (!slot || slot.singleLine !== true || !(Number(slot.maxColumns) > 0)) continue;
    const prefix = item.speaker ? visibleWidthRaw(`${item.speaker}: `) : 0;
    item.maxChars = Math.max(16, Number(slot.maxColumns) - prefix);
  }
}

/**
 * Condensação determinística do resultado: se a fala passou do teto de UMA
 * linha, uma chamada com o limite exato e só é aceito o texto que couber, sem
 * eco de prompt/CJK, com tokens preservados e sem perder termo do glossário.
 */
const TAG_SIG_RE = /<color=[^>]*>|<\/color>/gi;

async function enforceLineBudget(item, text, cfg, stats) {
  const maxChars = Number(item?.maxChars) || 0;
  // `maxChars` é o orçamento do CORPO (102 − "Falante: "), por isso a conta é
  // `visibleWidth` (sem prefixo) e não `visibleWidthRaw` (com prefixo): comparar
  // com o prefixo reprovava toda fala e só 3 condensações passavam.
  if (!maxChars || !text || visibleWidth(text) <= maxChars) return text;
  stats.dialogOverBudget = (stats.dialogOverBudget || 0) + 1;
  const prefix = item.speaker ? `${item.speaker}: ` : "";
  const rawBody = prefix && String(text).startsWith(prefix) ? String(text).slice(prefix.length) : String(text);
  const miss = (value) => glossaryMisses({ source: item.source, pivot: item.bodyEn, translation: value, translate: item.translate }, cfg.entries || []);
  // Tags viram marcadores `__CT_n__`: o gemma 12B quebrava `<color=...>` ao
  // condensar e a comparação de assinatura rejeitava o resultado.
  const tags = String(text).match(TAG_SIG_RE) || [];
  let masked = rawBody;
  tags.forEach((tag, i) => { masked = masked.replace(tag, `__CT_${i}__`); });
  const restore = (value) => {
    let out = String(value || "");
    for (let i = 0; i < tags.length; i++) {
      const marker = `__CT_${i}__`;
      if (!out.includes(marker)) return null;
      out = out.replace(marker, tags[i]);
    }
    return /__CT_\d+__/.test(out) ? null : out;
  };
  const accept = (body) => {
    if (!body) return null;
    const highlighted = fixHighlightTags(item.source, cleanTagEdges(body), cfg.entries || []);
    const normalized = normalizeAliases(highlighted.text, cfg.entries || [], { ignoreCase: true });
    const finalText = joinSpeakerLine(item.speaker, normalized.text);
    if (visibleWidth(finalText) > maxChars) return null;
    if (miss(finalText).length) return null;
    return finalText;
  };
  const escSpeaker = item.speaker ? String(item.speaker).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "";
  const stripSpeaker = (l) => {
    let v = l.replace(/^\s*\d+\s*[|.]\s*/, "");
    if (escSpeaker) v = v.replace(new RegExp(`^${escSpeaker}\\s*[:：]\\s*`, "i"), "");
    return v.replace(/^Falante:\s*/i, "");
  };
  const parse = (raw) => String(raw || "").replace(/\r/g, "")
    .split("\n").map((l) => l.trim()).filter(Boolean)
    .map(stripSpeaker)
    .join(" ")
    .replace(/^["“']([\s\S]*)["”']$/, "$1").trim();
  // Até três tentativas, cada uma pedindo menos e partindo da fala anterior:
  // o 12B não conta caracteres, mas encolhe quando vê o próprio resultado no
  // `[ATUAL]` e um alvo menor.
  let candidate = masked;
  let best = "";
  let bestWidth = Infinity;
  const attempts = [maxChars, Math.floor(maxChars * 0.9), Math.floor(maxChars * 0.8)];
  for (let a = 0; a < attempts.length + 1; a++) {
    const last = a === attempts.length;
    // Última tentativa: diz exatamente quantos caracteres faltam cortar da
    // melhor versão obtida (o modelo erra o alvo em ~5, mas corta o que sobra).
    const target = last ? maxChars : attempts[a];
    if (target < 16 || (last && !best)) break;
    const promptText = last ? best : candidate;
    let raw = "";
    try {
      raw = await cfg.generate(buildCondensePrompt(item, promptText, target, last ? { missing: bestWidth - maxChars } : {}), cfg.polishModel, cfg.host, {
        temperature: 0.2, num_ctx: Math.max(1024, Number(cfg.polishNumCtx) || 2048), num_predict: 400,
        system: CONDENSE_SYSTEM_PROMPT,
      });
      if (cfg.stats) cfg.stats.polishCalls = (cfg.stats.polishCalls || 0) + 1;
    } catch { break; }
    const cleaned = parse(raw);
    // `__PH_n__` no texto final é eco do marcador da origem: não pode vazar.
    if (!cleaned || /__PH_\d+__/.test(cleaned)) continue;
    if (!usableTranslationBody(cleaned, { ...item, tokens: [] }, cfg.sourceLang)) continue;
    const restored = restore(cleaned);
    if (!restored) continue;
    const finalText = accept(restored);
    if (finalText) {
      stats.dialogCondensed = (stats.dialogCondensed || 0) + 1;
      return finalText;
    }
    const width = visibleWidth(restored);
    if (width < bestWidth) { best = cleaned; bestWidth = width; }
    candidate = cleaned;
  }
  // Último recurso determinístico: o 12B errou o alvo por poucos caracteres.
  // Corta em fronteira de palavra/frase, preservando tags e glossário.
  const bodyOnly = rawBody;
  const shrunk = shrinkToBudget(bodyOnly, maxChars, {
    source: item.source, pivot: item.bodyEn, entries: cfg.entries || [],
  });
  const shrunkFinal = shrunk ? accept(shrunk) : null;
  if (shrunkFinal) {
    stats.dialogShrunk = (stats.dialogShrunk || 0) + 1;
    return shrunkFinal;
  }
  return text;
}

/**
 * O corpo devolvido pelo modelo é usável como tradução?
 * Rejeita eco do prompt (`[ZH]…[PIVOT_EN]…[RASCUNHO_MT]`) e CJK residual num
 * projeto cuja origem NÃO é CJK — o gemma 12B às vezes devolve o bloco inteiro,
 * e sem esta guarda o texto ia para o QA (que não vê CJK quando a origem tem).
 */
function usableTranslationBody(text, item, sourceLang) {
  const body = String(text ?? "");
  if (!body.trim()) return false;
  if (PROMPT_ECHO_RE.test(body)) return false;
  if (item?.translate === false) return true;
  if (hasResidualCjk(body)) return false;
  if (item?.tokens?.length && !structureStatus(body, item.tokens).ok) return false;
  return true;
}

/** Restaura markup, limpa bordas de tag e recoloca o falante canônico. */
function finalizePipelineItem(item, body, entries) {
  const restored = restoreStructure(body, item.tokens);
  // Sobra `__PH_n__` que não existe na origem é alucinação do polimento (o modelo
  // vê os marcadores no prompt): sai do texto em vez de ir para o XML.
  const stray = (restored.text.match(PH_LEFTOVER_RE) || []);
  // Vira espaço (não some) para não colar palavras: `Finalmente__PH_3__saí`.
  const cleaned = stray.length
    ? restored.text.replace(/[ \t]*__PH_\d+__[ \t]*/g, " ").replace(/[ \t]{2,}/g, " ").replace(/\s+([,.;:!?…])/g, "$1").trim()
    : restored.text;
  const highlighted = fixHighlightTags(item.source, cleanTagEdges(cleaned), entries);
  const normalized = normalizeAliases(highlighted.text, entries, { ignoreCase: true });
  return joinSpeakerLine(item.speaker, normalized.text);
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
  const stats = { dialogShrunk: 0,
    draftCalls: 0, polishCalls: 0, windows: 0, retries: 0,
    // Itens com tag/placeholder ou termo do glossário: polimento no modelo complexo.
    complexRouted: 0,
    repairs: { attempted: 0, fixed: 0, failed: 0, segmentSplit: 0 },
    speakers: { extracted: 0, normalized: 0 },
    homophones: 0, cjkResidual: 0, structureFailed: 0, unload: null, seconds: 0,
    // Candidato recusado (eco de prompt/CJK) e linha que ficou sem tradução.
    rejected: 0, rejectedOut: 0,
    // Reparo dirigido por glossário (termo obrigatório ausente na linha).
    glossaryRepairs: { attempted: 0, fixed: 0 },
    // Teto de UMA linha (Dialog): quantas passaram e quantas foram condensadas.
    dialogOverBudget: 0, dialogCondensed: 0,
  };
  const started = Date.now();
  const items = pending.map((index) => preparePipelineRecord(records[index], index, cfg.entries, cfg.sourceLang, cfg.langPack || {}));
  stats.speakers.extracted = items.filter((item) => item.speaker).length;
  stats.homophones = items.filter((item) => item.homophoneFixed).length;
  const results = new Map();
  const repairCfg = { ...cfg, stats };
  const progress = cfg.progress || null;
  dialogBudget(items, cfg.qaSlots);
  // Roteamento do polimento: complexo (tag/placeholder/glossário) -> complexModel;
  // limpo -> polishModel do task (gemma 12B no literário, qwen3-vl na UI).
  const complexModel = cfg.complexModel || cfg.polishModel;
  const complexItems = new Set(items.filter((it) => isComplexSource(it.bodyZh, cfg.entries)).map((it) => it.index));
  stats.complexRouted = complexItems.size;
  progress?.setStage({
    stage: "Fase 1 — Rascunho fiel (ZH → PT)", activeModel: cfg.draftModel, total: items.length,
  });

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
    // Fase 1 vale metade do lote: o item só está pronto depois do polimento.
    await progressTick(progress, {
      current: Math.round((start + chunk.length) * 0.5),
      previewSource: chunk[chunk.length - 1].bodyZh,
      previewTarget: chunk[chunk.length - 1].draft,
    });
  }

  // ---- Descarga explícita: a Fase 2 precisa de VRAM livre
  try {
    const down = await cfg.unload(cfg.draftModel, cfg.host);
    stats.unload = { ok: true, model: cfg.draftModel, ...(down && typeof down === "object" ? down : {}) };
  } catch (e) {
    stats.unload = { ok: false, model: cfg.draftModel, error: String(e?.message || e).slice(0, 200) };
  }

  // ---- Fase 2: polimento contexto, sempre dentro do mesmo (tabela, id)
  progress?.setStage({ stage: "Descarregando VRAM (keep_alive: 0)", activeModel: "" });
  progress?.setStage({
    stage: "Fase 2 — Polimento Literário PT-BR", activeModel: cfg.polishModel,
  });
  let finalizedCount = 0;
  for (const window of planPolishWindows(items, cfg.windowSize)) {
    const glossary = selectGlossaryTerms(cfg.entries, window.map((w) => w.bodyZh).join(""), window.map((w) => w.bodyEn).join(" "));
    // Uma janela mista usa o modelo complexo: a janela é do mesmo (tabela,id).
    const windowModel = window.some((w) => complexItems.has(w.index)) ? complexModel : cfg.polishModel;
    let raw = "";
    try {
      raw = await cfg.generate(buildPolishPrompt(window, glossary), windowModel, cfg.host, {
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
            windowModel, cfg.host,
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
      // Candidato válido = sem eco de prompt, sem CJK e com todos os tokens.
      // Reparos da linha seguem o modelo da janela (roteado), não o do task.
      const itemCfg = { ...repairCfg, polishModel: windowModel };
      let body = "";
      if (usableTranslationBody(item.polished, item, cfg.sourceLang)) {
        body = item.polished;
      } else {
        stats.rejected++;
        if (usableTranslationBody(item.draft, item, cfg.sourceLang)) {
          body = item.draft;
        } else {
          const repaired = await repairPipelineItem(item, itemCfg);
          if (repaired && usableTranslationBody(repaired, item, cfg.sourceLang)) body = repaired;
        }
      }
      if (!body) stats.rejectedOut++;
      let finalText = finalizePipelineItem(item, body, cfg.entries);
      const repairedGlossary = await applyGlossaryRepair(item, finalText, itemCfg, stats);
      finalText = await enforceLineBudget(item, repairedGlossary, itemCfg, stats);
      // Recalcula pós-reparo: o reparo de glossário/teto pode ter corrigido (ou
      // criado) CJK/estrutura; a telemetria tem de refletir o texto final.
      // Literal preservado (translate:false) pode conter CJK de propósito.
      stats.cjkResidual += (item.translate !== false && hasResidualCjk(finalText)) ? 1 : 0;
      if (!finalText || /__PH_\d+__/.test(finalText) || (item.tokens || []).some((t) => !finalText.includes(t))) stats.structureFailed++;
      if (item.speaker) stats.speakers.normalized++;
      results.set(item.index, finalText);
      finalized.push([item.index, finalText]);
    }
    if (cfg.onProgress) cfg.onProgress(finalized);
    finalizedCount += finalized.length;
    // Fase 2 preenche a outra metade: 50% no início, 100% só na última janela
    // (sem o fator 0.5 o HUD marcava 100% na metade do polimento).
    await progressTick(progress, {
      current: Math.min(items.length, Math.round(items.length * 0.5 + finalizedCount * 0.5)),
      previewSource: window[window.length - 1].bodyZh,
      previewTarget: finalized.length ? finalized[finalized.length - 1][1] : "",
    });
  }

  stats.seconds = Number(((Date.now() - started) / 1000).toFixed(2));
  return { results, stats };
}

/** Passe único (fallback): mesmo tratamento de falante/markup, sem Fase 2 em lote. */
async function runSinglePass(records, batches, cfg) {
  const stats = { dialogShrunk: 0,
    calls: 0, retries: 0, repaired: 0, forcedPolish: 0,
    speakers: { extracted: 0, normalized: 0 }, homophones: 0, cjkResidual: 0, structureFailed: 0,
  };
  const results = new Map();
  const totalItems = batches.reduce((n, b) => n + b.length, 0);
  let done = 0;
  cfg.progress?.setStage({ stage: "Passe único — Tradução", activeModel: cfg.polishModel, total: totalItems });
  for (const batch of batches) {
    const prepared = batch.map((record) => preparePipelineRecord(record, record.index, cfg.entries, cfg.sourceLang, cfg.langPack || {}));
    dialogBudget(prepared, cfg.qaSlots);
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
      if (!usableTranslationBody(value, item, cfg.sourceLang)) value = "";
      if (!value) {
        const repairCfg = { ...cfg, stats: { polishCalls: 0, repairs: { attempted: 0, fixed: 0, failed: 0, segmentSplit: 0 } } };
        const repaired = await repairPipelineItem(item, repairCfg);
        stats.calls += repairCfg.stats.polishCalls;
        if (repaired) { value = repaired; stats.repaired++; }
      }
      let finalText = finalizePipelineItem(item, value, cfg.entries);
      const repairedGlossary = await applyGlossaryRepair(item, finalText, cfg, stats);
      finalText = await enforceLineBudget(item, repairedGlossary, { ...cfg, stats }, stats);
      // Literal preservado (translate:false) pode conter CJK de propósito.
      stats.cjkResidual += (item.translate !== false && hasResidualCjk(finalText)) ? 1 : 0;
      if (!finalText || /__PH_\d+__/.test(finalText) || (item.tokens || []).some((t) => !finalText.includes(t))) stats.structureFailed++;
      if (item.speaker) stats.speakers.normalized++;
      results.set(item.index, finalText);
    }
    done += prepared.length;
    const last = prepared[prepared.length - 1];
    await progressTick(cfg.progress, {
      current: done,
      previewSource: last ? last.bodyZh : "",
      previewTarget: last ? (results.get(last.index) || "") : "",
    });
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
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  // Pareamento ZH (origem) + EN (pivô): o `<Tabela>.xml` extraído manda no
  // sentido mesmo em projeto criado com sourceLang "en"; o `_en` só apoia a
  // estrutura. Sem os dois arquivos, os `records` informados valem como estão.
  const pairing = (opts.pairTables || opts.tablesDir)
    ? loadParallelTableRecords(opts.tablesDir || path.join(ctx.dirs.extracted, "tables"), {
      tableFilter: opts.tableFilter, ids: opts.ids, pivotLang: opts.pivotLang || "en",
    })
    : null;
  const inputRecords = normalizeTranslateInput(
    pairing && pairing.records.length
      ? { records: pairing.records }
      : (opts.records ? { records: opts.records } : texts),
  );
  // Retradução seletiva: só as tabelas/ids pedidos entram no lote.
  const records = filterRecords(inputRecords, { tableFilter: opts.tableFilter, ids: opts.ids });
  if (!records.length) {
    throw new Error(opts.pairTables
      ? "nenhum par ZH+EN encontrado em 01_extracted/tables para este tableFilter/ids."
      : "texts/records vazio (ou tableFilter/ids não casaram).");
  }
  const pivotLang = opts.pivotLang || (records.some((r) => r.pivot) ? "en" : "");
  const { entries: projectEntries } = loadGlossary(opts.glossaryPath || ctx.dirs.glossary);
  // Base canônica ZH (controles + entidades) sem sobrescrever o glossário do projeto.
  const langPack = ctx.legacy ? { speakers: {}, defaultGlossary: [], homophones: [] } : loadLanguagePack(path.dirname(path.dirname(ctx.dirs.glossary)));
  const entries = mergeGlossaryDefaults(projectEntries, sourceLang, { pack: langPack });
  const glossary = entries.filter((e) => e.source).map((e) => ({
    source: e.source, target: e.target, translate: e.translate !== false, aliases: e.aliases || [],
    ...(e.mandatory === true ? { mandatory: true } : {}),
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
  // Roteamento do polimento: texto com tag/placeholder ou termo do glossário
  // (complexo) vai para este modelo; o texto limpo segue o task (ui/literary).
  const complexModel = opts.complexModel || CONFIG.translateComplexModel || COMPLEX_MODEL;
  // Roteamento: UI curta/controles usam o modelo único (qwen3-vl-8b);
  // diálogo, lore e itens pedem voz (gemma3 12B quantizado).
  const task = opts.task === "ui" || opts.task === "literary" ? opts.task : classifyTranslationTask(records);
  const polishDefault = task === "ui"
    ? (CONFIG.translateUiModel || UI_MODEL)
    : (CONFIG.translatePolishModel || POLISH_MODEL);
  const polishModel = opts.polishModel || opts.model || polishDefault;
  const model = polishModel;
  const windowSize = Math.max(1, Number(opts.windowSize ?? POLISH_WINDOW_SIZE));
  const polishNumCtx = Number(opts.polishNumCtx ?? POLISH_NUM_CTX);
  const polishTemperature = Number(opts.polishTemperature ?? POLISH_TEMPERATURE);
  const memory = ctx.legacy ? new Map() : loadTranslationMemory(ctx.dirs.translationMemory);
  const resumeFile = opts.resume === false ? null : resumeFileFor(ctx);
  const resume = loadResume(resumeFile);

  const translations = new Array(records.length).fill(null);
  const source = new Array(records.length).fill(null);
  // `forceRetranslate` ignora memória E retomada para os registros pedidos: é
  // assim que um texto ruim herdado do passe antigo deixa de se autoperpetuar.
  const forceRetranslate = opts.forceRetranslate === true;
  records.forEach((r, i) => {
    const key = translationRecordKey(r);
    if (forceRetranslate) { resume.delete(key); return; }
    // Retomada com CJK residual/eco de prompt não conta como pronta: reprocessa.
    if (resume.has(key) && !hasResidualCjk(resume.get(key)) && !PROMPT_ECHO_RE.test(String(resume.get(key)))) {
      translations[i] = resume.get(key); source[i] = "resume"; return;
    }
    const hit = memory.get(translationMemoryKey(r.source, r)) || memory.get(translationMemoryKey(r.source));
    if (hit?.translation && !PROMPT_ECHO_RE.test(String(hit.translation))) {
      translations[i] = hit.translation;
      source[i] = "memory";
    }
  });

  const pending = records.map((r, i) => i).filter((i) => translations[i] === null);
  const batches = planTranslationBatches(pending.map((i) => records[i]), { batchSize: opts.batchSize ?? 40 });
  // HUD (janela nativa fora do stdio): só quando há trabalho novo — lote 100%
  // em memória/retomada não abre janela; falha da UI nunca derruba a tradução.
  const tableNames = [...new Set(records.map((r) => r.table).filter(Boolean))];
  const progress = pending.length ? createProgressTracker({
    ctx,
    taskType: "text_batch",
    title: tableNames.length
      ? `Tradução de Textos (${tableNames.slice(0, 2).join(", ")}${tableNames.length > 2 ? ` +${tableNames.length - 2}` : ""})`
      : "Tradução de Textos",
    stage: pipelineMode === "2phase" ? "Preparando lote" : "Passe único — Tradução",
    activeModel: pipelineMode === "2phase" ? draftModel : polishModel,
    total: pending.length,
  }) : null;
  let translated = 0;
  let pipeline = null;
  try {
    if (pending.length && pipelineMode === "2phase") {
      pipeline = await runTwoPhasePipeline(records, pending, {
        entries, sourceLang, langPack, host, generate, unload,
        draftModel, polishModel, complexModel, windowSize, polishNumCtx, polishTemperature,
        qaSlots: loadQaLimits(engineOf(ctx), ctx.slug).slots,
        progress,
        onProgress: (finalized) => {
          if (!resumeFile) return;
          for (const [idx, text] of finalized) {
            if (!text || hasResidualCjk(text) || PROMPT_ECHO_RE.test(String(text))) { resume.delete(translationRecordKey(records[idx])); continue; }
            resume.set(translationRecordKey(records[idx]), text);
          }
          saveResume(resumeFile, resume);
        },
      });
      for (const [idx, value] of pipeline.results) { translations[idx] = value; translated++; }
    } else if (pending.length) {
      const buildPrompt = (batch) => (pivotLang || batch.some((b) => b.table || b.id || b.field))
        ? buildStructuredTranslationPrompt(batch, { sourceLang, pivotLang: pivotLang || "en", glossary, tone })
        : buildTranslationPrompt(batch.map((b) => b.source), { sourceLang, glossary, tone });
      pipeline = await runSinglePass(records, batches, {
        entries, sourceLang, langPack, host, generate, polishModel, model,
        polishNumCtx, polishTemperature, buildPrompt, progress,
        qaSlots: loadQaLimits(engineOf(ctx), ctx.slug).slots,
      });
      for (const [idx, value] of pipeline.results) { translations[idx] = value; translated++; }
    }
    // `finish` fica para o fim (depois de QA/memória/tabelas): se algo falhar
    // no meio do caminho, o HUD tem de ver `error`, não "completed".
  } catch (e) {
    progress?.fail(e);
    throw e;
  }

  try {
  const pairs = records.map((r, i) => ({
    source: r.source, translation: translations[i], table: r.table, id: r.id, field: r.field, kind: r.kind,
    pivot: r.pivot, occurrence: r.occurrence, index: i,
    ...(r.translate === false ? { translate: false } : {}),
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
  let tableSync = null;
  if (!ctx.legacy) {
    savedTo = path.join(ctx.dirs.translated, "translations.jsonl");
    const ts = new Date().toISOString();
    fs.appendFileSync(savedTo, pairs.map((p) => JSON.stringify({
      ts, model, sourceLang, pivotLang: pivotLang || null, tone,
      table: p.table, id: p.id, field: p.field, kind: p.kind,
      source: p.source, pivot: p.pivot || undefined, translation: p.translation,
    })).join("\n") + "\n", "utf8");
    remembered = rememberApproved(ctx.dirs.translationMemory, pairs, errorIdx, { model, sourceLang, tone });
    // QA error NÃO barra o write-back: o texto antigo (estourado, com gíria) é
    // pior que o novo; a linha vai para `needs_review` de qualquer forma.
    // Erro bloqueante de QA não entra no `translate_resume.json` — senão a
    // retomada reprovaria a mesma string boa como se já estivesse aprovada.
    for (const idx of errorIdx) resume.delete(translationRecordKey(records[idx]));
    for (const p of pairs) {
      if (!p.translation || errorIdx.has(p.index)) continue;
      resume.set(translationRecordKey(records[p.index]), p.translation);
    }
    resumePath = saveResume(resumeFile, resume);
    // Write-back memória -> tabela: `03_translated/tables/*.xml` é o que o build
    // injeta (TextAsset inteiro), então o texto aprovado tem de estar lá.
    const tablesDir = path.join(ctx.dirs.translated, "tables");
    if (opts.writeTables !== false && fs.existsSync(tablesDir)) {
      tableSync = syncTranslationsToTables(
        tablesDir,
        pairs.filter((p) => p.translation),
      );
    }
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
      message: `${translated} traduzido(s) · ${records.length - pending.length} reutilizado(s) (memória/resume) · ${batches.length} lote(s)${pipelineNote}${forceRetranslate ? " · força-retradução" : ""} · QA: ${review.summary.errors} erro(s) / ${review.summary.warnings} aviso(s)`
        + (tableSync ? ` · tabelas: ${tableSync.updated} escrita(s)${tableSync.missed.length ? `, ${tableSync.missed.length} sem nó` : ""}` : ""),
      suggested_action: review.ok ? "" : "apply_patches -> review_translation -> promote_fix",
    });
    writeProjectStatus(ctx.slug);
  }
  progress?.finish({ current: translated, stage: "Concluído" });
  return {
    ok: review.ok,
    model, sourceLang, pivotLang: pivotLang || null, tone, project: ctx.slug,
    pipelineMode,
    task,
    routing: { task, draftModel, polishModel, uiModel: CONFIG.translateUiModel || UI_MODEL },
    tableFilter: opts.tableFilter ?? null,
    ids: opts.ids ?? null,
    forceRetranslate,
    pairing: pairing ? pairing.tables : null,
    tableSync,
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
    progress: progressSummary(progress),
    memoryAdded: remembered.added, memoryUpdated: remembered.updated,
    nextReminder: "Rode apply_patches e review_translation; tradução aprovada já foi para 03_translated/tables/*.xml; "
      + "a revisão é manual (agente) e o HUD/continue.json/continuar_traducao.bat ficam no projeto.",
  };
  } catch (e) {
    progress?.fail(e);
    throw e;
  }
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
    pivot: String(p.pivot ?? ""),
    translation: String(p.translation ?? p.target ?? ""),
    ...(p.translate === false ? { translate: false } : {}),
  })).filter((p) => p.source || p.translation);
  if (!withTranslation.length) throw new Error("pairs vazio (esperava [{source, translation}]).");
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const { entries } = loadGlossary(opts.glossaryPath || ctx.dirs.glossary);
  const glossary = entries.filter((e) => e.source).map((e) => ({
    source: e.source, target: e.target, translate: e.translate !== false, aliases: e.aliases || [],
    mandatory: e.mandatory === true,
  }));
  const glossaryMap = new Map(entries.map((e) => [String(e.source).toLowerCase(), e]));
  // Cascata declarativa antes do QA: por padrão em dry-run (não altera
  // 03_translated/); para gravar, rode apply_patches ou passe autoPatches:true.
  const autoPatches = opts.autoPatches === true;
  const patches = ctx.legacy ? null : applyPatches(ctx.slug, { dryRun: !autoPatches });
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
    patches: patches ? {
      mode: autoPatches ? "apply" : "dry-run",
      dryRun: !autoPatches,
      applied: autoPatches ? patches.applied : 0,
      wouldChange: patches.applied,
      hits: patches.hits,
      stale: patches.stale,
      changedFiles: patches.changedFiles,
      note: autoPatches ? "correções gravadas em 03_translated" : "dry-run: nada foi gravado; rode apply_patches (ou autoPatches:true) para aplicar",
    } : null,
    qaRules: { rules: qaRules.rules.length, files: qaRules.files, suppressed: (review.suppressed || []).length },
  };
  if (!ctx.legacy) {
    // Auditoria memória x tabela: o build injeta `03_translated/tables/*.xml`
    // inteiro, então um valor só na memória nunca chega ao jogo.
    const tableAudit = auditTableSync(path.join(ctx.dirs.translated, "tables"), ctx.dirs.translationMemory);
    if (!tableAudit.skipped) {
      result.tableSync = tableAudit;
      if (tableAudit.diverged.length) {
        logEvent(ctx.slug, {
          stage: "05_review",
          severity: "warning",
          code: "W_TABLE_SYNC_DIVERGENCE",
          target: { file: path.join(ctx.dirs.translated, "tables") },
          message: `${tableAudit.diverged.length} de ${tableAudit.checked} registro(s) divergem entre translation_memory.json e as tabelas XML (ex.: ${tableAudit.diverged.slice(0, 3).map((d) => `${d.table}:${d.id}:${d.field}`).join(", ")}).`,
          suggested_action: "Retraduzir com translate_texts (forceRetranslate + writeTables) ou corrigir o XML: o build empacotaria texto pré-revisão.",
        });
      }
    }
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
