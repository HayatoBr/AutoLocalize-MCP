/**
 * Motor de patches declarativos e idempotentes.
 *
 * Três camadas, aplicadas sempre na mesma ordem:
 *   1. `core/patches.global.jsonl`                (regras universais de PT-BR)
 *   2. `engines/<engine>/patches.engine.jsonl`    (estruturais/controles da engine)
 *   3. `projects/<slug>/05_review/patches.jsonl`  (lore, personagens, itens)
 *
 * Cada linha é uma regra declarativa (JSONL) — nada de script descartável:
 *   {id, scope, engine, match:{table,id,field,regex,flags}, replace,
 *    expected_hits, reason, created_at}
 *
 * `applyPatches` roda automaticamente antes de `review_translation` e de
 * `build_translation_patch`; `expected_hits > 0` e 0 ocorrências =
 * `W_STALE_PATCH` em `logs/events.jsonl` (a menos que a substituição já esteja
 * no texto, caso em que a regra é considerada aplicada — idempotência).
 */
import fs from "node:fs";
import path from "node:path";
import { CONFIG, PROJECT_ROOT } from "./config.js";
import { projectContext, writeProjectStatus } from "./project-manager.js";
import { logEvent, CODES } from "./logger.js";
import { applyTableUpdates, parseTableXml } from "./tables.js";

export const PATCH_LAYERS = ["global", "engine", "project"];

// `translations.jsonl` é o log do modelo (histórico), não uma superfície: reescrevê-lo
// fazia o build contar `hits`/`applied` em registros que nunca vão para o jogo.
const SKIP_FILES = /^(translation_memory\.json|translations\.jsonl|qa_report\.json|qa_history\.jsonl|translate_resume\.json|patches\.jsonl|build_.*)$/i;

function engineFor(projectSlug) {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(CONFIG.projectsDir, projectSlug, "project.json"), "utf8"));
    return String(meta.engine || "");
  } catch {
    return "";
  }
}

/** Arquivos das três camadas (as inexistentes entram como `missing`). */
export function patchLayerFiles(projectSlug, opts = {}) {
  const slug = String(projectSlug || "").trim();
  const engine = String(opts.engine || (slug ? engineFor(slug) : "") || "");
  const layers = [
    { scope: "global", file: path.join(PROJECT_ROOT, "core", "patches.global.jsonl") },
    { scope: "engine", engine, file: engine ? path.join(PROJECT_ROOT, "engines", engine, "patches.engine.jsonl") : "" },
    { scope: "project", file: slug ? path.join(CONFIG.projectsDir, slug, "05_review", "patches.jsonl") : "" },
  ];
  return layers.map((l) => ({ ...l, exists: Boolean(l.file) && fs.existsSync(l.file) }));
}

function parseJsonl(file) {
  let raw = "";
  try { raw = fs.readFileSync(file, "utf8"); } catch { return { rules: [], invalid: [] }; }
  const rules = [], invalid = [];
  raw.split(/\r?\n/).forEach((line, index) => {
    const s = line.trim();
    if (!s) return;
    try {
      const rule = JSON.parse(s);
      if (rule && typeof rule === "object") rules.push({ ...rule, __line: index + 1 });
      else invalid.push({ line: index + 1, error: "não é objeto JSON" });
    } catch (e) {
      invalid.push({ line: index + 1, error: String(e?.message || e).slice(0, 120) });
    }
  });
  return { rules, invalid };
}

/** Regras carregadas em cascata (global -> engine -> projeto). */
export function loadPatchRules(projectSlug, opts = {}) {
  const files = patchLayerFiles(projectSlug, opts);
  const rules = [];
  const invalid = [];
  for (const layer of files) {
    if (!layer.exists) continue;
    const parsed = parseJsonl(layer.file);
    for (const rule of parsed.rules) {
      rules.push({
        id: String(rule.id || `${layer.scope.toUpperCase()}${String(rule.__line).padStart(3, "0")}`),
        scope: String(rule.scope || layer.scope),
        engine: String(rule.engine || layer.engine || ""),
        match: rule.match && typeof rule.match === "object" ? rule.match : {},
        replace: rule.replace === undefined ? "" : String(rule.replace),
        expected_hits: Number(rule.expected_hits ?? 0),
        reason: String(rule.reason || ""),
        created_at: String(rule.created_at || ""),
        layer: layer.scope,
        file: layer.file,
        line: rule.__line,
      });
    }
    for (const bad of parsed.invalid) {
      invalid.push({ scope: layer.scope, engine: layer.engine || "", file: layer.file, line: bad.line, error: bad.error });
    }
  }
  return { files, rules, invalid };
}

function escapeRegex(text) {
  return String(text ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compile(pattern, flags = "g") {
  try {
    return new RegExp(String(pattern ?? ""), String(flags || "").replace(/[^gimsuy]/g, ""));
  } catch {
    return null;
  }
}

function withGlobal(flags = "") {
  const f = String(flags || "").replace(/[^gimsuy]/g, "");
  return f.includes("g") ? f : `${f}g`;
}

function targetMatches(rec, match = {}) {
  for (const key of ["table", "id", "field"]) {
    const want = match[key];
    if (want === undefined || want === null || want === "" || want === "*") continue;
    if (String(rec?.[key] ?? "") !== String(want)) return false;
  }
  return true;
}

/** Ocorrências de `regex` no texto (sempre global). */
export function countMatches(text, rule) {
  const re = compile(rule?.match?.regex ?? "", withGlobal(rule?.match?.flags));
  if (!re) return 0;
  const hits = String(text ?? "").match(re);
  return hits ? hits.length : 0;
}

/** Aplica uma regra a um texto (primeiro match se a flag `g` não estiver presente). */
export function applyRuleToText(text, rule) {
  const flags = String(rule?.match?.flags || "").replace(/[^gimsuy]/g, "");
  const re = compile(rule?.match?.regex ?? "", flags);
  if (!re) return { text: String(text ?? ""), hits: 0 };
  const hits = countMatches(text, rule);
  if (!hits) return { text: String(text ?? ""), hits: 0 };
  return { text: String(text ?? "").replace(re, rule.replace ?? ""), hits };
}

// Chave única de regra: o mesmo id em camadas diferentes não colide.
const ruleKey = (rule) => `${rule.layer || rule.scope || "?"}:${rule.engine || ""}:${rule.id}`;

/**
 * Ocorrências do texto literal de `replace` — só prova "já aplicado" se o
 * texto for específico (>=3 chars, sem backreference). Replace curto como "do"
 * não pode esconder regra obsoleta por coincidência.
 */
function replacementEvidence(text, rule) {
  const replace = String(rule?.replace ?? "");
  if (replace.length < 3 || /\$\d|\$&|\$`|\$'/.test(replace)) return 0;
  return countMatches(text, { match: { regex: escapeRegex(replace), flags: "g" } });
}

function readTranslationFiles(dir) {
  const files = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return files; }
  for (const name of names.sort()) {
    if (!name.endsWith(".jsonl") || SKIP_FILES.test(name)) continue;
    const file = path.join(dir, name);
    let raw = "";
    try { raw = fs.readFileSync(file, "utf8"); } catch { continue; }
    const lines = raw.split(/\r?\n/);
    const parsed = lines.map((line) => {
      const s = line.trim();
      if (!s) return null;
      try {
        const rec = JSON.parse(s);
        return rec && typeof rec === "object" ? rec : null;
      } catch {
        return null;
      }
    });
    files.push({ name, file, lines, parsed });
  }
  return files;
}

/** Quantas ocorrências a regra teria hoje nos dados do projeto. */
export function countPatchHits(projectSlug, rule) {
  const ctx = projectContext(projectSlug);
  if (ctx.legacy) return 0;
  let total = 0;
  for (const f of readTranslationFiles(ctx.dirs.translated)) {
    for (const rec of f.parsed) {
      if (!rec || rec.translation === undefined || rec.translation === null) continue;
      if (!targetMatches(rec, rule.match)) continue;
      total += countMatches(rec.translation, rule);
    }
  }
  return total;
}

/**
 * Aplica a cascata global -> engine -> projeto nos `03_translated/*.jsonl`.
 * Idempotente: rodar de novo não altera texto e não acusa staleness quando a
 * substituição já está presente.
 */
export function applyPatches(projectSlug, opts = {}) {
  const ctx = projectContext(projectSlug);
  if (ctx.legacy) {
    return { ok: true, legacy: true, dryRun: opts.dryRun === true, rules: 0, hits: 0, applied: 0, files: [], stale: [], message: "Modo legado (sem projeto): nada a aplicar." };
  }
  const dryRun = opts.dryRun === true;
  const { files: layerFiles, rules, invalid } = loadPatchRules(ctx.slug, opts);
  const translationFiles = readTranslationFiles(ctx.dirs.translated);
  const touched = new Set();
  const results = [];
  const stale = [];
  const alreadyById = new Map();
  const tableMatched = new Set();
  let hits = 0;
  const keyCounts = new Map();
  for (const rule of rules) keyCounts.set(ruleKey(rule), (keyCounts.get(ruleKey(rule)) || 0) + 1);
  const duplicateRules = [...keyCounts.entries()].filter(([, n]) => n > 1).map(([key]) => key);
  const idLayers = new Map();
  for (const rule of rules) {
    const id = String(rule.id);
    if (!idLayers.has(id)) idLayers.set(id, new Set());
    idLayers.get(id).add(rule.layer || "?");
  }
  const duplicateIds = [...idLayers.entries()].filter(([, layers]) => layers.size > 1)
    .map(([id, layers]) => ({ id, layers: [...layers] }));

  for (const rule of rules) {
    const key = ruleKey(rule);
    const re = compile(rule.match.regex, withGlobal(rule.match.flags));
    if (!re) {
      results.push({ key, id: rule.id, scope: rule.layer, error: "regex-invalida", actual_hits: 0, expected_hits: rule.expected_hits });
      continue;
    }
    let actual = 0;
    let changed = 0;
    let already = 0;
    for (const f of translationFiles) {
      for (let i = 0; i < f.parsed.length; i++) {
        const rec = f.parsed[i];
        if (!rec || rec.translation === undefined || rec.translation === null) continue;
        if (!targetMatches(rec, rule.match)) continue;
        const text = String(rec.translation);
        const n = countMatches(text, rule);
        if (n) {
          actual += n;
          const { text: next } = applyRuleToText(text, rule);
          if (next !== text) {
            rec.translation = next;
            changed++;
            touched.add(f.name);
            if (!dryRun) {
              f.lines[i] = JSON.stringify(rec);
            }
          }
        } else {
          // Já aplicado antes? (idempotência não deve virar W_STALE_PATCH)
          already += replacementEvidence(text, rule);
        }
      }
    }
    hits += actual;
    alreadyById.set(key, (alreadyById.get(key) || 0) + already);
    // A staleness é decidida depois da passagem das tabelas: uma regra que já
    // vive no XML (`03_translated/tables/*.xml`, o que o build injeta) não pode
    // ser acusada só porque a memória `.jsonl` já não tem o texto antigo.
    results.push({
      key, id: rule.id, scope: rule.layer, engine: rule.engine || "", reason: rule.reason,
      actual_hits: actual, expected_hits: Number(rule.expected_hits || 0), changed,
      regex: rule.match.regex, replace: rule.replace,
    });
  }

  if (!dryRun) {
    for (const name of touched) {
      const f = translationFiles.find((x) => x.name === name);
      if (!f) continue;
      const body = f.lines.join("\n").replace(/\n+$/, "");
      fs.writeFileSync(f.file, `${body}\n`, "utf8");
    }
  }

  // Tabelas XML (`03_translated/tables/*.xml`) são o que o build injeta: a
  // mesma cascata precisa valer no corpo de <content> e no valor de atributo,
  // senão o normalizador muda só a memória e o jogo continua com o texto velho.
  const tablesDir = path.join(ctx.dirs.translated, "tables");
  const tableReport = { files: [], updated: 0, hits: 0 };
  let tableNames = [];
  try { tableNames = fs.readdirSync(tablesDir).filter((n) => n.endsWith(".xml")).sort(); } catch { tableNames = []; }
  for (const name of tableNames) {
    const file = path.join(tablesDir, name);
    let xml = "";
    try { xml = fs.readFileSync(file, "utf8"); } catch { continue; }
    const table = name.replace(/\.xml$/i, "");
    const updates = [];
    let tableHits = 0;
    for (const node of parseTableXml(xml)) {
      const record = { table, id: node.id, field: node.field, translation: node.text };
      let text = node.text;
      let changedByRule = false;
      for (const rule of rules) {
        if (!targetMatches(record, rule.match)) continue;
        const key = ruleKey(rule);
        const n = countMatches(text, rule);
        if (!n) {
          // Idempotência também no XML: se o texto novo já está no nó, a regra
          // cumpriu o papel e não vira W_STALE_PATCH.
          const seen = replacementEvidence(text, rule);
          if (seen) alreadyById.set(key, (alreadyById.get(key) || 0) + seen);
          continue;
        }
        tableMatched.add(key);
        tableHits += n;
        text = applyRuleToText(text, rule).text;
        changedByRule = true;
      }
      if (changedByRule && text !== node.text) {
        updates.push({ id: node.id, field: node.field, occurrence: node.occurrence, translation: text });
      }
    }
    if (!updates.length) continue;
    const result = applyTableUpdates(xml, updates);
    if (result.updated) {
      tableReport.updated += result.updated;
      tableReport.hits += tableHits;
      tableReport.files.push({ table, file, updated: result.updated });
      if (!dryRun) fs.writeFileSync(file, result.xml, "utf8");
    }
  }

  // Staleness: só depois de contabilizar .jsonl + tabelas XML. Em dry-run não
  // escreve eventos de escrita/aviso (dry-run não pode sujar logs/errors.jsonl).
  for (const r of results) {
    if (r.error) continue;
    const key = r.key || `${r.scope || "?"}:${r.engine || ""}:${r.id}`;
    const seen = (alreadyById.get(key) || 0) > 0 || tableMatched.has(key);
    r.already_applied = r.actual_hits === 0 && seen;
    if (r.expected_hits > 0 && r.actual_hits === 0 && !r.already_applied) {
      stale.push(r.id);
      if (dryRun) continue;
      const rule = rules.find((x) => ruleKey(x) === key);
      logEvent(ctx.slug, {
        stage: "05_review",
        severity: "warning",
        code: CODES.STALE_PATCH,
        target: { rule: r.id, scope: r.scope, table: (rule?.match?.table) || "" },
        message: `Patch ${r.id} não encontrou nenhuma ocorrência (expected_hits=${r.expected_hits}). Regra obsoleta para este build.`,
        suggested_action: `Revisar/remover a regra em ${path.relative(PROJECT_ROOT, rule?.file || "05_review/patches.jsonl")} ou atualizar expected_hits.`,
      });
    }
  }

  const rulesByLayer = layerFiles.filter((l) => l.exists).map((l) => ({
    scope: l.scope, engine: l.engine || "", file: l.file,
    rules: rules.filter((r) => r.file === l.file).length,
  }));
  const layerSummary = rulesByLayer.map((l) => `${l.scope} ${l.rules}`).join(" · ") || "nenhuma camada";

  const applied = results.reduce((n, r) => n + (r.changed || 0), 0);
  if (!dryRun) {
    logEvent(ctx.slug, {
      stage: "05_review",
      severity: "info",
      code: "I_PATCHES_APPLIED",
      target: { scope: "cascade" },
      message: `${rules.length} regra(s) (${layerSummary}) · ${hits} ocorrência(s) · ${applied} registro(s) alterado(s)`
        + (tableReport.updated ? ` · tabelas: ${tableReport.updated} nó(s) em ${tableReport.files.length} arquivo(s)` : "")
        + (invalid.length ? ` · ${invalid.length} linha(s) JSONL inválida(s) ignorada(s)` : ""),
      auto_fixed: applied > 0,
      suggested_action: stale.length ? `Corrigir regra(s) obsoleta(s): ${stale.join(", ")}` : "",
    });
    writeProjectStatus(ctx.slug);
  }

  return {
    ok: true, project: ctx.slug, dryRun, layers: layerFiles.map((l) => ({ scope: l.scope, engine: l.engine, file: l.file, exists: l.exists })),
    rules: rules.length, rulesByLayer, hits, applied,
    changedFiles: [...touched], stale,
    tables: tableReport,
    results: results.slice(0, 200),
    invalidRules: invalid,
    duplicateIds,
    duplicateRules,
    message: `${applied} registro(s) alterado(s) em ${touched.size} arquivo(s) · ${hits} ocorrência(s) de ${rules.length} regra(s)${dryRun ? " (dry-run: nada gravado)" : ""}`
      + `${invalid.length ? ` · ${invalid.length} linha(s) JSONL inválida(s) ignorada(s)` : ""}.`,
  };
}

// ---- Tool MCP ----

/** apply_patches(projectSlug, dryRun): cascata declarativa sobre 03_translated/. */
export function toolApplyPatches(input = {}) {
  const slug = input.projectSlug ?? input.project;
  return applyPatches(slug, { dryRun: input.dryRun === true });
}
