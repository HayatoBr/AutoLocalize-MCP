/** P0 — placeholders + glossario + QA estrutural + validate_patch do artefato. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PROJECT_ROOT } from "./config.js";
import { projectContext, addNeedsReview, writeProjectStatus } from "./project-manager.js";
import { logEvent, CODES } from "./logger.js";
import { tableNameParts } from "./tables.js";
import {
  CJK_RESIDUAL_RE,
  checkLiteralness,
  classifyFieldDomain,
  glossaryMisses,
  isKeyField,
  isVisualField,
  issueSeverity,
  normalizeAliases,
  normalizeGlossaryEntry,
  wordBoundaryRegex,
} from "./translation-guide.js";

const TOKEN_RES = [
  /\{[0-9]+\}/g,                    // {0} {1} (C#/Unity/Unreal)
  /%[sdif]/g,                       // %s %d
  /%[0-9]+\$[sdif]/g,               // %1$s
  /<[a-z/][^<>]*>/gi,               // <color> <b> </size>
  /\\n|\\t/g,                       // quebras escapadas
  /\[[^\[\]]{1,30}\]/g,             // [NAME] tags curtas
];

export function protectPlaceholders(text) {
  const tokens = [];
  let out = String(text ?? "");
  // Colisao: o texto de entrada pode ja trazer o marcador \u0001; ele vira
  // token para nao ser confundido com um placeholder gerado aqui.
  if (out.includes("\u0001")) {
    tokens.push("\u0001");
    out = out.split("\u0001").join(`\u0001${tokens.length - 1}\u0001`);
  }
  for (const re of TOKEN_RES) {
    re.lastIndex = 0;
    out = out.replace(re, (m) => { tokens.push(m); return `\u0001${tokens.length - 1}\u0001`; });
  }
  return { protected: out, tokens };
}

/** Restauracao em passe unico: token com marcador ou aninhado nao e reexpandido. */
export function restorePlaceholders(text, tokens) {
  return String(text ?? "").replace(/(\d+)/g, (_, i) => {
    const idx = Number(i);
    return Array.isArray(tokens) && idx >= 0 && idx < tokens.length && tokens[idx] != null ? String(tokens[idx]) : "";
  });
}

function readGlossaryFile(file) {
  if (!file || !fs.existsSync(file)) return null;
  try {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    const entries = Array.isArray(doc) ? doc : doc.entries;
    return { ...doc, file, entries: (Array.isArray(entries) ? entries : []).map(normalizeGlossaryEntry) };
  } catch {
    return null;
  }
}

/**
 * Glossário efetivo = base global (`core/glossary.base.json`, alimentada por
 * promote_fix) + glossário aprovado do projeto (este vence).
 */
export function loadGlossary(glossaryPath) {
  const p = glossaryPath || path.join(PROJECT_ROOT, "glossary.json");
  const own = readGlossaryFile(p);
  const base = path.resolve(p) === path.resolve(PROJECT_ROOT, "core", "glossary.base.json")
    ? null
    : readGlossaryFile(path.join(PROJECT_ROOT, "core", "glossary.base.json"));
  const merged = new Map();
  for (const e of [...(base?.entries || []), ...(own?.entries || [])]) {
    if (e?.source) merged.set(String(e.source).toLowerCase(), e);
  }
  const entries = [...merged.values()];
  return { ...(own || { entries: [] }), baseFile: base?.file || null, entries };
}

/**
 * Regras de QA em cascata: `core/qa_rules.json` -> `engines/<engine>/qa_rules.json`
 * -> `projects/<slug>/05_review/qa_rules.json` (promovidas por `promote_fix`).
 * Regras sem `suppress` adicionam checagem; com `suppress:true` silenciam falso
 * positivo de um `checkType` (opcionalmente só quando `pattern` casa).
 */
export function loadQaRules(engine = "", projectSlug = "") {
  const files = [path.join(PROJECT_ROOT, "core", "qa_rules.json")];
  if (engine) files.push(path.join(PROJECT_ROOT, "engines", engine, "qa_rules.json"));
  if (projectSlug) files.push(path.join(PROJECT_ROOT, "projects", projectSlug, "05_review", "qa_rules.json"));
  const rules = [];
  const used = [];
  for (const file of files) {
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(file, "utf8")); } catch { doc = null; }
    if (!doc) continue;
    const list = Array.isArray(doc) ? doc : doc.rules;
    if (!Array.isArray(list)) continue;
    used.push(file);
    for (const rule of list) {
      if (!rule || typeof rule !== "object") continue;
      rules.push({ ...rule, id: String(rule.id || `QA${rules.length + 1}`), file });
    }
  }
  return { rules, files: used };
}

/**
 * Orçamento de largura por superfície: `core/qa_limits.json` -> engine -> projeto.
 * O número vem da medição do jogo (painel em px / avanço de glifo), não de um
 * fator de crescimento estimado; ver `meta.measuredFrom` no arquivo.
 */
export function loadQaLimits(engine = "", projectSlug = "") {
  const files = [path.join(PROJECT_ROOT, "core", "qa_limits.json")];
  if (engine) files.push(path.join(PROJECT_ROOT, "engines", engine, "qa_limits.json"));
  if (projectSlug) files.push(path.join(PROJECT_ROOT, "projects", projectSlug, "05_review", "qa_limits.json"));
  const slots = [];
  const used = [];
  for (const file of files) {
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(file, "utf8")); } catch { doc = null; }
    if (!doc) continue;
    const list = Array.isArray(doc) ? doc : doc.slots;
    if (!Array.isArray(list)) continue;
    used.push(file);
    for (const slot of list) {
      if (slot && slot.table && slot.field && Number(slot.maxColumns) > 0) slots.push(slot);
    }
  }
  return { slots, files: used };
}

/**
 * Orçamento do campo; a camada mais específica (gravada por último) vence.
 * `Dialog_en` e `Dialog` são a mesma superfície (`_en` é o idioma do TextAsset),
 * então o teto medido em `Dialog` vale para os registros de `Dialog_en`.
 */
export function columnBudget(slots = [], table = "", field = "") {
  const base = tableNameParts(table).base;
  const ltable = String(table ?? "").toLowerCase();
  const lbase = String(base ?? "").toLowerCase();
  const lfield = String(field ?? "").toLowerCase();
  for (let i = slots.length - 1; i >= 0; i--) {
    const s = slots[i];
    const st = String(s.table ?? "").toLowerCase();
    const sameTable = s.table === "*" || st === ltable || st === lbase;
    if (sameTable && (s.field === "*" || String(s.field ?? "").toLowerCase() === lfield)) return s;
  }
  return null;
}

const ruleRegex = (rule, flags = "iu") => {
  try { return rule?.pattern ? new RegExp(String(rule.pattern), flags) : null; } catch { return null; }
};

function ruleAppliesToRecord(rule, record) {
  const when = rule?.when || {};
  if (when.fieldIsKey === true && !isKeyField(String(record?.field ?? ""))) return false;
  if (when.translateFalse === true && record?.translate !== false) return false;
  if (when.field && String(record?.field ?? "").toLowerCase() !== String(when.field).toLowerCase()) return false;
  if (when.table) {
    // `Dialog` cobre também `Dialog_en`/`Dialog_ja` (o idioma é o TextAsset, a
    // superfície é a mesma) — regra de projeto não depende do sufixo de idioma.
    // Comparação sem caixa: `Dialog_EN` também casa `Dialog`.
    const table = String(record?.table ?? "").replace(/\.xml$/i, "").toLowerCase();
    const base = tableNameParts(table).base.toLowerCase();
    const want = String(when.table).replace(/\.xml$/i, "").toLowerCase();
    if (table !== want && base !== want) return false;
  }
  const re = ruleRegex(rule);
  if (!re) return true;
  return re.test(String(record?.source ?? "")) || re.test(String(record?.translation ?? ""));
}

/** Remove issues silenciados por regras `suppress` (falsos positivos conhecidos). */
export function suppressQaIssues(issues = [], records = [], rules = []) {
  const suppressors = rules.filter((r) => r && r.suppress === true);
  if (!suppressors.length) return { issues, suppressed: [] };
  const kept = [];
  const suppressed = [];
  for (const issue of issues) {
    const occ = issue.occurrence ?? 0;
    const candidates = records.filter((r) => String(r?.table ?? "") === String(issue.table ?? "")
      && String(r?.id ?? "") === String(issue.id ?? "")
      && String(r?.field ?? "") === String(issue.field ?? ""));
    const record = candidates.find((r) => Number(r?.occurrence ?? 0) === Number(occ)) || null;
    // Regra de supressão só vale para a ocorrência certa: se existe registro do
    // mesmo (table,id,field) com outra ocorrência, não suprime.
    const otherOccurrence = !record && candidates.length > 0;
    const hit = otherOccurrence ? null : suppressors.find((rule) => (String(rule.checkType || "*") === "*" || rule.checkType === issue.kind)
      && ruleAppliesToRecord(rule, record || {}));
    if (hit) suppressed.push({ ...issue, suppressed_by: hit.id });
    else kept.push(issue);
  }
  return { issues: kept, suppressed };
}

/** Checagens extras declaradas em qa_rules (checkType + pattern, sem suppress). */
export function runExtraQaRules(records = [], rules = []) {
  const issues = [];
  for (const rule of rules) {
    if (!rule || rule.suppress === true) continue;
    const re = ruleRegex(rule);
    if (!re) continue;
    for (const record of records) {
      const text = String(record?.translation ?? "");
      if (!text) continue;
      if (!ruleAppliesToRecord(rule, record)) continue;
      if (!re.test(text)) continue;
      issues.push({
        kind: String(rule.checkType || "custom"),
        severity: ["error", "warning", "info"].includes(rule.severity) ? rule.severity : "warning",
        table: String(record.table ?? ""), id: String(record.id ?? ""), field: String(record.field ?? ""),
        detail: `Regra ${rule.id}: ${rule.reason || "padrão proibido"}`,
        rule: rule.id,
      });
    }
  }
  return issues;
}

/**
 * Aplica glossario com protecao de placeholders e normalizacao de aliases.
 * Respeita `translate:false` (LB, Shift, nomes invariáveis) e escopo por campo/dominio.
 * Retorna { text, applied, normalized }.
 */
export function applyGlossary(text, glossaryPath, opts = {}) {
  const projectGlossary = !glossaryPath && opts.projectSlug
    ? projectContext(opts.projectSlug).dirs.glossary
    : glossaryPath;
  const { entries } = loadGlossary(projectGlossary);
  const field = String(opts.field ?? "");
  const domain = opts.domain || classifyFieldDomain(field, opts.table || "");
  const scoped = entries.filter((e) => {
    if (!e.scopeDomain) return true;
    return e.scopeDomain === domain;
  });
  const { protected: prot, tokens } = protectPlaceholders(text);
  let out = prot, applied = [];
  const targets = [];
  // Alvo vira marcador temporário: um termo traduzido não pode ser casado de
  // novo pelo termo seguinte (substituição encadeada).
  for (const e of scoped) {
    if (e.translate === false || !e.source) continue;
    const re = wordBoundaryRegex(e.source, "gu");
    if (re.test(out)) {
      out = out.replace(re, () => { targets.push(e.target); return `\u0002${targets.length - 1}\u0002`; });
      applied.push(e.source);
    }
  }
  const withTokens = restorePlaceholders(out, tokens);
  const plain = withTokens.replace(/\u0002(\d+)\u0002/g, (_, i) => targets[Number(i)] ?? "");
  const aliased = normalizeAliases(plain, scoped.filter((e) => e.translate !== false));
  return { text: aliased.text, applied, normalized: aliased.replaced };
}

// ---------------- QA estrutural (Etapa 5) ----------------

const DESC_FIELD_RE = /(desc|detail|tooltip|effect|flavor|descri)/i;
const NUM_RE = /-?\d+(?:[.,]\d+)?%?/g;

const normText = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const tokensOf = (s) => new Set(normText(s).replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter((w) => w.length > 2));

function tokenOverlap(a, b) {
  const A = tokensOf(a), B = tokensOf(b);
  if (!A.size || !B.size) return 1;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.max(A.size, B.size);
}

/**
 * Checks estruturais obrigatorios (independem de LLM):
 *  1. CJK/pontuacao chinesa residual no texto traduzido;
 *  2. divergencia numerica/semantica entre description e detail do mesmo id;
 *  3. descricao traduzida duplicada entre ids distintos com originais diferentes;
 *  4. formato inconsistente nas colunas de teclas (keys/keys2).
 * `records`: [{table, id, field, source, translation, kind}]
 */
export function checkStructural(records = [], opts = {}) {
  const issues = [];
  const groups = new Map();
  // Literal preservado (`translate: false`) segue a mesma exceção de
  // usableTranslationBody/rememberApproved/syncTranslationsToTables.
  const rows = (records || []).filter((r) => r && r.translate !== false);
  for (const r of rows) {
    if (r.translation == null) continue;
    if (r.skipQa === true) continue;
    const table = String(r.table ?? "");
    const id = String(r.id ?? "");
    const field = String(r.field ?? "");
    const source = String(r.source ?? "");
    const translation = String(r.translation ?? "");
    if (!translation.trim()) continue;
    // Guarda sem isenção de idioma: ideograma, kana ou pontuação CJK nunca é
    // PT-BR final, mesmo quando a origem também tem CJK (aspas curvas como
    // “ ” ‘ ’ não contam como pontuação chinesa).
    if (CJK_RESIDUAL_RE.test(translation)) {
      issues.push({ kind: "cjk-residual", severity: "error", table, id, field, occurrence: r.occurrence ?? 0, detail: "CJK/pontuação chinesa sobrou na string traduzida." });
    }
    const key = `${table}\u0000${id}`;
    if (!groups.has(key)) groups.set(key, { table, id, fields: [] });
    groups.get(key).fields.push({ field, source, translation, kind: r.kind || "", occurrence: r.occurrence ?? 0 });
  }

  // 2) descricao x detalhe do mesmo registro
  for (const g of groups.values()) {
    const descs = g.fields.filter((f) => DESC_FIELD_RE.test(f.field) && isVisualField(f.field, f.kind));
    if (descs.length < 2) continue;
    const nums = descs.map((d) => ({ field: d.field, occurrence: d.occurrence, values: (d.translation.match(NUM_RE) || []).sort().join("|") }));
    for (let i = 1; i < nums.length; i++) {
      if (nums[i].values !== nums[0].values) {
        issues.push({
          kind: "numeric-divergence", severity: "warning", table: g.table, id: g.id, field: nums[i].field, occurrence: nums[i].occurrence ?? 0,
          detail: `Números divergem entre '${nums[0].field}' (${nums[0].values || "—"}) e '${nums[i].field}' (${nums[i].values || "—"}).`,
        });
      }
    }
    for (let i = 1; i < descs.length; i++) {
      const short = descs[0].translation, long = descs[i].translation;
      if (short.length > 20 && long.length > 20 && tokenOverlap(short, long) < 0.15) {
        issues.push({
          kind: "semantic-divergence", severity: "warning", table: g.table, id: g.id, field: descs[i].field, occurrence: descs[i].occurrence ?? 0,
          detail: `'${descs[0].field}' e '${descs[i].field}' do mesmo id falam de coisas diferentes.`,
        });
      }
    }
  }

  // 3) mesma traducao de descricao em ids diferentes com originais diferentes
  const byTranslation = new Map();
  for (const r of rows) {
    if (r.translation == null) continue;
    if (r.skipQa === true) continue;
    if (!DESC_FIELD_RE.test(String(r.field ?? ""))) continue;
    const t = normText(r.translation);
    if (t.length < 12) continue;
    if (!byTranslation.has(t)) byTranslation.set(t, []);
    byTranslation.get(t).push({ table: String(r.table ?? ""), id: String(r.id ?? ""), field: String(r.field ?? ""), occurrence: r.occurrence ?? 0, source: normText(r.source) });
  }
  for (const [translation, rows] of byTranslation) {
    const ids = new Set(rows.map((r) => `${r.table}\u0000${r.id}`));
    if (ids.size < 2) continue;
    const sources = new Set(rows.map((r) => r.source));
    if (sources.size < 2) continue;
    issues.push({
      kind: "duplicate-description", severity: "error", table: rows[0].table, id: rows[0].id, field: rows[0].field, occurrence: rows[0].occurrence,
      detail: `Mesma descrição traduzida em ${ids.size} ids diferentes (ex.: ${[...ids].slice(0, 3).map((k) => k.split("\u0000")[1]).join(", ")}): "${translation.slice(0, 60)}"`,
    });
  }

  // 4) colunas de teclas: formato tem de ser consistente
  const keyGroups = new Map();
  for (const r of rows) {
    if (!isKeyField(String(r.field ?? ""))) continue;
    if (r.translation == null) continue;
    if (r.skipQa === true) continue;
    const gkey = `${r.table ?? ""}\u0000${r.field ?? ""}`;
    if (!keyGroups.has(gkey)) keyGroups.set(gkey, []);
    keyGroups.get(gkey).push({ table: String(r.table ?? ""), id: String(r.id ?? ""), field: String(r.field ?? ""), occurrence: r.occurrence ?? 0, source: String(r.source ?? ""), translation: String(r.translation ?? "") });
  }
  for (const rows of keyGroups.values()) {
    const shapes = new Set();
    for (const r of rows) {
      const t = r.translation.trim();
      if (!t) continue;
      const shape = /^[A-Z0-9+/#\-]{1,8}(\s?[/+]\s?[A-Z0-9]{1,8})?$/.test(t) ? "token"
        : /^[A-Za-zÀ-ÿ0-9 ]{1,16}$/.test(t) ? "label" : "prose";
      shapes.add(shape);
      if (shape === "prose" || /[áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ]/.test(t) || t.length > 24) {
        issues.push({
          kind: "keys-format", severity: "warning", table: rows[0].table, id: r.id, field: r.field, occurrence: r.occurrence,
          detail: `Coluna de teclas com valor fora do padrão: "${t.slice(0, 40)}" (origem "${r.source.slice(0, 40)}").`,
        });
      }
    }
    if (shapes.has("token") && shapes.has("label")) {
      issues.push({
        kind: "keys-format", severity: "warning", table: rows[0].table, id: rows[0].id, field: rows[0].field, occurrence: rows[0].occurrence,
        detail: `Mescla tokens crus e rótulos traduzidos na mesma coluna de teclas (${[...shapes].join(", ")}).`,
      });
    }
  }

  return summarizeIssues(issues);
}

/** Contagem por severidade + `ok` (só erro bloqueia). */
export function summarizeIssues(issues = []) {
  const withSeverity = issues.map((i) => ({ ...i, severity: i.severity || issueSeverity(i.kind) }));
  const summary = { errors: 0, warnings: 0, infos: 0 };
  for (const i of withSeverity) {
    if (i.severity === "error") summary.errors++;
    else if (i.severity === "info") summary.infos++;
    else summary.warnings++;
  }
  return { ok: summary.errors === 0, issues: withSeverity, summary };
}

/** QA de pares com metadados: literalidade (por campo) + checks estruturais. */
export function reviewPairs(pairs = [], opts = {}) {
  const literal = [];
  pairs.forEach((p, index) => {
    const entry = opts.glossaryMap?.get(String(p.source ?? "").toLowerCase());
    const slot = opts.qaSlots ? columnBudget(opts.qaSlots, p.table, p.field) : null;
    const issues = checkLiteralness(p.source, p.translation, {
      ...opts,
      field: p.field,
      kind: p.kind,
      maxColumns: slot ? slot.maxColumns : opts.maxColumns,
      maxLineColumns: slot ? slot.maxLineColumns : opts.maxLineColumns,
      slot: slot || opts.slot,
      translate: p.translate ?? entry?.translate,
    });
    // Trava do glossário (v0.28.0): termo obrigatório presente na origem/pivô
    // tem de reaparecer na tradução numa forma autorizada. Erro, não aviso.
    for (const miss of glossaryMisses({
      source: p.source, pivot: p.pivot, translation: p.translation,
      translate: p.translate ?? entry?.translate,
    }, opts.glossary || [])) issues.push(miss);
    if (issues.length) literal.push({ index, source: p.source, translation: p.translation, field: p.field, id: p.id, table: p.table, issues: issues.map((i) => ({ ...i, severity: i.severity || issueSeverity(i.kind) })) });
  });
  const structuralPairs = pairs.map((p) => ({
    ...p,
    translate: p.translate ?? opts.glossaryMap?.get(String(p.source ?? "").toLowerCase())?.translate,
  }));
  const structural = checkStructural(structuralPairs, opts);
  let flat = [
    ...literal.flatMap((f) => f.issues.map((i) => ({ ...i, table: f.table, id: f.id, field: f.field, occurrence: pairs[f.index]?.occurrence ?? 0 }))),
    ...structural.issues,
  ];
  // Regras declarativas (core/engines/projeto): silenciam falso positivo ou
  // adicionam checagem sem alterar o código do MCP.
  const rules = opts.qaRules || [];
  let suppressed = [];
  let flagged = literal;
  if (rules.length) {
    const applied = suppressQaIssues(flat, pairs, rules);
    flat = applied.issues;
    suppressed = applied.suppressed;
    const gone = new Set(applied.suppressed.map((i) => `${i.table}\u0000${i.id}\u0000${i.field}\u0000${i.occurrence ?? 0}\u0000${i.kind}`));
    flagged = literal
      .map((f) => {
        const occ = pairs[f.index]?.occurrence ?? 0;
        return { ...f, issues: f.issues.filter((i) => !gone.has(`${f.table}\u0000${f.id}\u0000${f.field}\u0000${occ}\u0000${i.kind}`)) };
      })
      .filter((f) => f.issues.length);
    flat = [...flat, ...runExtraQaRules(pairs, rules)];
  }
  const keyOf = (s) => [s.table, s.id, s.field, s.occurrence ?? 0, s.kind, s.detail].join("\u0000");
  const flatKeys = new Set(flat.map(keyOf));
  const structuralKept = (structural.issues || []).filter((s) => flatKeys.has(keyOf(s)));
  return { flagged, structural: structuralKept, suppressed, ...summarizeIssues(flat) };
}

/**
 * Licao do Gedonia: identificadores tecnicos NUNCA devem ser traduzidos
 * (nomes de cena com coordenadas quebraram o Streamer; estados de animacao,
 * paths e dados de editor poluem o mapa). Port de scripts/clean-map.py.
 */
const SCENE_RE = /__x-?\d+_z-?\d+/;
const EXT_RE = /\.(unity|prefab|asset|controller|anim|mat|shader|png|wav|mp3|fbx|ttf)$/i;

export function isTechnical(text) {
  const t = String(text ?? "");
  if (SCENE_RE.test(t)) return "scene-coords";
  if (EXT_RE.test(t)) return "file-ext";
  if (t.includes("/") || t.includes("\\")) return "path";
  if (t.includes("__")) return "generated-name";
  if (t.startsWith("AnimationPlayableAsset of ")) return "anim-state";
  if (t.includes("StyledMessage(") || t.includes("StyledRemapSlider(")) return "editor-only";
  return "";
}

/** Filtra mapa EN->PT removendo identificadores. Retorna { clean, dropped }. */
export function cleanMap(map) {
  const clean = {}, dropped = {};
  for (const [k, v] of Object.entries(map || {})) {
    const why = isTechnical(k);
    if (why) dropped[k] = why;
    else clean[k] = v;
  }
  return { clean, dropped };
}

/** Tipos Unity que podem conter texto exibido — varredura NUNCA deve filtrar so MonoBehaviour. */
export const UNITY_TEXT_TYPES = ["MonoBehaviour", "TextAsset", "GameObject", "TextMesh", "Font"];

/**
 * validate_patch: confere pasta traduzida antes de gerar o mod.
 * Checa: placeholders preservados, crescimento de tamanho, acentos sem glifo
 * comum, arquivos vazios, DIVERGÊNCIA DE GLOSSÁRIO (melhoria 3) e calques.
 * Com checkGlossary:false a checagem de glossário é pulada.
 */
export function toolValidatePatch(workDir, opts = {}) {
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const dir = workDir || ctx.dirs.translated;
  const maxGrowth = Number(opts.maxGrowth ?? 1.6);
  const glossaryPath = opts.glossaryPath || ctx.dirs.glossary;
  const { entries } = loadGlossary(glossaryPath);
  const fixed = entries.filter((e) => e.translate && e.source && e.target);
  if (!dir || !fs.existsSync(dir)) throw new Error(`Pasta nao encontrada: ${dir}`);
  // Varredura recursiva: `03_translated/` tem `tables/*.xml`, que e o que o
  // build injeta de verdade — antes so o topo da pasta entrava na validacao.
  const files = [];
  const collect = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) collect(full);
      else if (e.isFile()) files.push(full);
    }
  };
  collect(dir);
  const internalArtifact = (name) => /^(translation_memory|qa_report|translate_resume|artifact_audit)\.json$/i.test(name)
    || /\.control\.json$/i.test(name) || /\.(tmp|lock)$/i.test(name);
  const issues = [];
  let checked = 0;
  for (const f of files) {
    if (!/\.(txt|json|csv|po|srt|xml)$/i.test(f)) continue;
    // Artefatos internos do pipeline (memoria de traducao, relatorio de QA,
    // retomada, auditoria) nao sao texto entregavel: nao entram na validacao.
    if (internalArtifact(path.basename(f))) continue;
    const rel = path.relative(dir, f).replace(/\\/g, "/");
    checked++;
    const raw = fs.readFileSync(f, "utf8");
    // 0. CJK/pontuacao chinesa (ideograma, kana, pontuacao CJK) sobrando
    if (CJK_RESIDUAL_RE.test(raw)) {
      issues.push({ file: rel, kind: "cjk-residual", detail: "Caractere CJK/pontuação chinesa no texto traduzido." });
    }
    // 1. tags de destaque sem par (autofechada */> nao conta como abertura)
    const openTags = raw.match(/<(color|b|i|size)(?=[\s>=/])[^>]*>/gi) || [];
    const opens = openTags.filter((t) => !/\/>\s*$/.test(t)).length;
    const closes = (raw.match(/<\/(color|b|i|size)\s*>/gi) || []).length;
    if (opens !== closes) issues.push({ file: rel, kind: "tag-mismatch", detail: `tags abertas=${opens} fechadas=${closes}` });
    // 1b. marcador de placeholder residual / __PH_n__ sem restaurar
    if (raw.replace(/\u0001\d+\u0001/g, "").includes("\u0001") || /__PH_\d+__/.test(raw)) {
      issues.push({ file: rel, kind: "placeholder-mismatch", detail: "Placeholder sem par ou marcador residual no texto." });
    }
    // 2. linhas vazias suspeitas
    const lines = raw.split(/\r?\n/);
    const empty = lines.filter((l) => !l.trim()).length;
    if (empty > lines.length * 0.5 && lines.length > 3) issues.push({ file: rel, kind: "mostly-empty", detail: `${empty}/${lines.length} linhas vazias` });
    // 3. acentos: alerta se fonte do jogo pode nao ter glifo (checagem leve, so avisa)
    if (/[çãõáéíóúâêôàüÇÃÕ]/u.test(raw) && opts.strictAccents) {
      issues.push({ file: rel, kind: "accents-need-font", detail: "Contém acentos — confira patch_font / fonte do jogo" });
    }
    // 4. divergencia de glossario: termo EN que deveria estar traduzido sobreviveu
    if (opts.checkGlossary !== false) {
      for (const e of fixed) {
        const re = wordBoundaryRegex(e.source, "gu");
        const hits = (raw.match(re) || []).length;
        if (hits && !raw.includes(e.target)) {
          issues.push({ file: rel, kind: "glossary-divergence", detail: `'${e.source}' deveria ser '${e.target}' (${hits}x)`, count: hits });
          if (issues.length > 200) break;
        }
      }
    }
    // 5. calques classicos de traducao literal
    if (/\bfazer sentido\b/i.test(raw)) issues.push({ file: rel, kind: "calque", detail: "'fazer sentido' — suspeita de calque de 'make sense', reformule" });
    for (const w of ["ecrã", "autocarro", "telemóvel", "fixe"]) {
      // Fronteira Unicode (\b falha em ã/é): lookarounds com \p{L}.
      if (new RegExp(`(?<![\\p{L}])${w}(?![\\p{L}])`, "iu").test(raw)) {
        issues.push({ file: rel, kind: "pt-pt", detail: `'${w}' é de Portugal — use o equivalente BR` });
        break;
      }
    }
  }
  // Severidade obrigatória: erro bloqueia, aviso informa, info contextualiza.
  const typed = issues.map((i) => ({ severity: issueSeverity(i.kind), ...i }));
  const errors = typed.filter((i) => i.severity === "error");
  const warnings = typed.filter((i) => i.severity === "warning");
  // 7. artefato final: reextrai o .assets empacotado em 06_build (contagem, CJK, fonte)
  const artifact = opts.auditBuild === false
    ? { skipped: true, reason: "auditBuild=false" }
    : auditBuiltPackage(ctx, opts);
  let fontRecommendation = null;
  if (artifact?.fontCoverage && ["partial", "missing"].includes(artifact.fontCoverage.status)) {
    const font = artifact.fontCoverage;
    fontRecommendation = fontPatchHint(font, ctx.slug);
    typed.push({
      file: "fonte-do-jogo", kind: "font-glyph-missing", severity: "error",
      detail: font.blankGlyphs
        ? `Glifo no cmap mas sem contorno (a letra sai em branco): ${font.blankGlyphs} (${font.font})`
        : font.status === "partial"
          ? `Fonte sem glifos para: ${font.missing} (${font.font})`
          : `Nenhuma fonte do jogo cobre acentos PT-BR (${font.chars})`,
      suggestedAction: fontRecommendation,
    });
    errors.push(typed[typed.length - 1]);
  }
  // Métrica de acento: o glifo existe, mas com avanço/bearing de célula CJK — é
  // o que abre espaço no meio da palavra ("Ess ê ncia", "atr ó s"). Aviso com
  // receita: o texto está certo, o desenho não.
  let metricRecommendation = null;
  if (artifact?.fontMetricDrift?.status === "drift") {
    const md = artifact.fontMetricDrift;
    metricRecommendation = md.suggestedAction || "rode patch_font (rebuildAccents)";
    const amostra = (md.sample || []).map((s) => `${s.char} ${s.advance}/${s.baseAdvance}`).join(", ");
    typed.push({
      file: "fonte-do-jogo", kind: "font-metric-drift", severity: "warning",
      detail: `Acento com métrica de célula CJK: ${md.drift} glifo(s) em ${md.fonts} fonte(s)`
        + (amostra ? ` (${amostra})` : ""),
      suggestedAction: metricRecommendation,
    });
    warnings.push(typed[typed.length - 1]);
  }
  // Superfície do manifesto que a auditoria ainda não sabe reler: aviso, nunca
  // bloqueio — mas fica visível (antes derrubava o veredito sem dizer o porquê).
  const struct = artifact?.checks?.structure || {};
  // Extraído mas nunca injetado (`injected: false` no manifesto): dívida declarada,
  // não perda do pacote — aviso com contagem, nunca bloqueio silencioso.
  if ((struct.pendingNotInjectedTotal || 0) > 0) {
    typed.push({
      file: "build_manifest.json", kind: "manifest-pending", severity: "warning",
      detail: `${struct.pendingNotInjectedTotal} registro(s) extraídos sem injeção no pacote (${(struct.pendingTables || []).join(", ")})`,
      suggestedAction: "injetar essa superfície no build (ex.: rótulos UILabel de prefab no .assets) ou removê-la do manifesto",
    });
    warnings.push(typed[typed.length - 1]);
  }
  if ((struct.unverifiedTotal || 0) > 0) {
    typed.push({
      file: "build_manifest.json", kind: "manifest-unverified", severity: "warning",
      detail: `${struct.unverifiedTotal} registro(s) em tabela sem leitor na auditoria: ${(struct.unverifiedTables || []).join(", ")}`,
      suggestedAction: "adicione a superfície em unity-validate-build.py ou remova a tabela do manifesto",
    });
    warnings.push(typed[typed.length - 1]);
  }
  // Revalidação fecha erro de slot que sobrou de um build antigo: a auditoria
  // reabriu o `.assets` do pacote e achou todas as strings injetadas inteiras
  // (sem divergência e sem CJK residual). Sem isso o `E_INJECT_SIZE_MISMATCH`
  // de um build já corrigido continuaria bloqueando o gate de release.
  const auditClean = artifact && artifact.skipped === false && artifact.ok === true
    && (artifact.checks?.structure?.mismatchedTotal || 0) === 0
    && (artifact.checks?.cjk?.count || 0) === 0;
  if (auditClean && !ctx.legacy && (artifact.injectedFound || 0) > 0) {
    logEvent(ctx.slug, {
      stage: "06_build", severity: "info", code: CODES.INJECT_SIZE_MISMATCH,
      target: { file: artifact.auditFile || "" },
      message: `revalidação sem overflow: ${artifact.injectedFound || 0} registro(s) injetado(s) inteiro(s),`
        + " 0 divergência(s) no .assets — erro de slot anterior fechado.",
      auto_fixed: true,
    });
  }
  // Fila unificada: entra o que exige ação humana (não informação).
  const queueable = typed.filter((i) => ["tag-mismatch", "placeholder-mismatch", "glossary-divergence", "calque", "pt-pt", "cjk-residual", "font-glyph-missing"].includes(i.kind));
  if (!ctx.legacy && queueable.length) {
    addNeedsReview(ctx.slug, queueable.map((i) => ({
      type: "text", reason: i.kind, path: i.file ? path.join(dir, i.file) : dir,
      original: i.detail, current: i.file,
    })));
    writeProjectStatus(ctx.slug);
  }
  const artifactFailed = artifact?.ok === false;
  const passou = errors.length === 0 && !artifactFailed;
  return {
    ok: passou,
    nextReminder: passou
      ? "Build validado com syncManifest=false; registre a correção com project_journal e só gere build_nsis_installer após confirmação explícita do usuário."
      : "Corrija os erros, promova a causa com promote_fix, refaça o build e rode validate_patch de novo.",
    project: ctx.slug,     checkedFiles: checked, maxGrowth, growthChecked: false, overflowClosed: Boolean(auditClean),
    message: errors.length || artifactFailed
      ? `${errors.length} erro(s)${artifactFailed ? " + artefato reprovado" : ""} em ${checked} arquivos.`
      : `OK: ${checked} arquivos de texto validados (${warnings.length} aviso(s)).`,
    summary: { errors: errors.length, warnings: warnings.length, infos: typed.length - errors.length - warnings.length },
    issues: typed.slice(0, 50),
    queued: queueable.length,
    artifact: artifact ? {
      ran: !artifact.skipped,
      ok: artifact.ok,
      skipped: artifact.skipped,
      reason: artifact.reason,
      expectedRecords: artifact.expectedRecords,
      injectedFound: artifact.injectedFound,
      cjk: artifact.checks?.cjk?.count,
      missing: artifact.checks?.structure?.missingTotal,
      mismatched: artifact.checks?.structure?.mismatchedTotal,
      unverified: artifact.checks?.structure?.unverifiedTotal,
      unverifiedTables: artifact.checks?.structure?.unverifiedTables,
      pendingNotInjected: artifact.checks?.structure?.pendingNotInjectedTotal,
      pendingTables: artifact.checks?.structure?.pendingTables,
      syncedManifest: artifact.checks?.structure?.syncedManifestTotal,
      ignoredReference: artifact.checks?.cjk?.ignoredReference ?? artifact.ignoredReference ?? 0,
      syncedInjected: artifact.checks?.structure?.syncedInjectedTotal ?? artifact.checks?.structure?.syncedInjected ?? artifact.syncedInjected ?? 0,
      uiTableWidth: artifact.uiTableWidth ?? null,
      scannedTables: artifact.checks?.structure?.scannedTables,
      fontCoverage: artifact.fontCoverage,
      fontMetricDrift: artifact.fontMetricDrift,
      fontMetricRecommendation: metricRecommendation,
      fontRecommendation,
      auditFile: artifact.auditFile,
    } : null,
    glossary: loadGlossary(glossaryPath).entries?.length ?? 0,
  };
}

/** Ação recomendada quando o validate_patch acusa glifos PT-BR ausentes na fonte. */
export function fontPatchHint(font, slug) {
  const what = font?.missing || font?.chars || "os acentos PT-BR";
  const project = slug ? `"${slug}"` : "projectSlug";
  return `Rodar patch_font(${project}) para injetar ${what} na fonte do jogo e repetir validate_patch.`;
}

/** Python do projeto (venv ou PATH) — mesma escolha dos scripts de textura. */
function pickPython() {
  for (const p of [
    path.join(PROJECT_ROOT, "tools", "env", "Scripts", "python.exe"),
    path.join(PROJECT_ROOT, "tools", "env", "bin", "python"),
  ]) if (fs.existsSync(p)) return p;
  return process.platform === "win32" ? "python" : "python3";
}

/**
 * validate_patch do artefato: roda scripts/unity-validate-build.py no 06_build.
 * Reextrai as tabelas do .assets patchado e confere manifesto, CJK, estrutura e
 * cobertura de glifos acentuados da fonte do jogo. Sem .assets, apenas pula.
 */
export function auditBuiltPackage(ctx, opts = {}) {
  const buildDir = ctx.dirs.build;
  if (!buildDir || !fs.existsSync(buildDir)) return { skipped: true, reason: "sem 06_build" };
  const found = [];
  const walk = (dir, depth = 4) => {
    if (depth < 0) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && !/^(_backup|_old$|backups?$)/i.test(e.name)) walk(p, depth - 1);
      else if (e.name.endsWith(".assets") || e.name === "globalgamemanagers") found.push(p);
    }
  };
  try { walk(buildDir); } catch { /* pasta ilegível */ }
  if (!found.length) return { skipped: true, reason: "sem .assets em 06_build" };
  const manifest = path.join(buildDir, "build_manifest.json");
  const outJson = path.join(ctx.dirs.review, "artifact_audit.json");
  const args = [path.join(PROJECT_ROOT, "scripts", "unity-validate-build.py"),
    "--build", buildDir, "--json", outJson];
  // O binário é a verdade: entrada do manifesto cujo texto empacotado já mudou é
  // sincronizada (e reportada) em vez de reprovar o pacote.
  if (fs.existsSync(manifest)) { args.push("--manifest", manifest); if (opts.syncManifest === true) args.push("--sync-manifest"); }
  if (opts.uiLang) args.push("--ui-lang", String(opts.uiLang));
  // Fonte: pasta do jogo por padrão (TTF/OTF em StreamingAssets) + Font assets.
  let fontDir = opts.fontDir;
  if (!fontDir) {
    try { fontDir = JSON.parse(fs.readFileSync(ctx.dirs.projectJson, "utf8")).gameDir || ""; } catch { fontDir = ""; }
  }
  if (fontDir) args.push("--font-dir", String(fontDir));
  const r = spawnSync(pickPython(), args, { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
  const outFile = fs.existsSync(outJson) ? outJson : null;
  let parsed = null;
  if (outFile) {
    try { parsed = JSON.parse(fs.readFileSync(outFile, "utf8")); } catch { /* saída ilegível */ }
  }
  if (!parsed) {
    return { skipped: false, ok: false, reason: `auditoria falhou (exit ${r.status ?? "?"}): ${((r.stderr || "") + (r.stdout || "")).slice(-400)}` };
  }
  parsed.skipped = false;
  parsed.auditFile = outFile;
  // Largura da tabela de UI: o build grava o relatório ao lado do patch de
  // offsets. Aqui ele entra na auditoria com o mesmo código do build — o slot do
  // prefab não cresce, então string mais larga que a original sai cortada na tela.
  const uiWidthFile = path.join(buildDir, "offset_patch", "ui_width_report.json");
  if (fs.existsSync(uiWidthFile)) {
    try {
      const uw = JSON.parse(fs.readFileSync(uiWidthFile, "utf8"));
      parsed.uiTableWidth = { ok: uw.ok !== false, violations: uw.violations || 0,
        compared: uw.compared || 0, limits: uw.limits || null,
        worst: (uw.worst || []).slice(0, 8) };
      if (uw.ok === false) {
        parsed.ok = false;
        parsed.checks = parsed.checks || {};
        parsed.checks.uiTableWidth = parsed.uiTableWidth;
      }
    } catch { /* relatório ilegível: vale a auditoria do binário */ }
  }
  return parsed;
}

/** Checagem de cobertura: alerta sobre superficies de texto que o plano atual ignora. */
export function coverageCheck(plan = {}) {
  const types = plan.types || ["MonoBehaviour"];
  const warns = [];
  for (const t of ["TextAsset", "GameObject"]) {
    if (!types.includes(t)) warns.push(`tipo '${t}' fora da varredura — tabelas oficiais (CSV) e nomes de UI podem ficar em ingles`);
  }
  if (!plan.levelFiles) warns.push("arquivos de fase (level*) fora da varredura — textos de UI das cenas ficam em ingles");
  if (!plan.cleanMap) warns.push("sem filtro de identificadores — nomes de cena/animacao podem corromper o jogo");
  if (!plan.smokeTest) warns.push("sem smoke test — crashes so serao vistos pelo jogador");
  return { ok: warns.length === 0, warns };
}
