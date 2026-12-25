/**
 * promote_fix: transforma uma correção pontual em regra permanente.
 *
 * Em vez de editar uma string à mão (que volta no próximo lote) ou criar um
 * script descartável, o agente promove o defeito para uma das camadas do repo:
 *
 *   glossary_alias   -> 02_glossaries/glossary.json  (ou core/glossary.base.json)
 *   normalizer_patch -> core|engines/<engine>|05_review/patches.jsonl
 *   qa_rule          -> core/qa_rules.json | engines/<engine>/qa_rules.json
 *   engine_adapter   -> tests/fixtures/<engine>/ + entrada no ROADMAP.md
 *
 * Toda chamada grava `I_FIX_PROMOTED` em logs/events.jsonl e regenera o STATUS.
 */
import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "./config.js";
import { projectContext, readProject, writeProjectStatus } from "./project-manager.js";
import { logEvent, CODES } from "./logger.js";
import { countPatchHits, loadPatchRules } from "./patcher.js";
import { normalizeGlossaryEntry } from "./translation-guide.js";
import { check, preflight } from "./preflight.js";

export const FIX_TYPES = ["glossary_alias", "normalizer_patch", "qa_rule", "engine_adapter"];
export const TARGET_SCOPES = ["global", "engine", "project"];

const CORE = path.join(PROJECT_ROOT, "core");
const ENGINES = path.join(PROJECT_ROOT, "engines");
const FIXTURES = path.join(PROJECT_ROOT, "tests", "fixtures");
const ROADMAP_START = "<!-- engine-adapters:start -->";
const ROADMAP_END = "<!-- engine-adapters:end -->";

function nowIso() {
  return new Date().toISOString();
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, doc) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(doc, null, 1)}\n`, "utf8");
}

function ensureJsonl(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, "", "utf8");
}

function appendJsonl(file, doc) {
  ensureJsonl(file);
  fs.appendFileSync(file, `${JSON.stringify(doc)}\n`, "utf8");
}

function nextRuleId(file, prefix = "P") {
  let max = 0;
  try {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/"id"\s*:\s*"([A-Za-z]*)(\d+)"/);
      if (m) max = Math.max(max, Number(m[2]));
    }
  } catch { /* arquivo novo */ }
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

function resolveEngine(input, meta) {
  return String(input.engine || input.rule?.engine || meta?.engine || "generic").trim() || "generic";
}

function layerTargets(scope, engine, ctx) {
  switch (scope) {
    case "global": return { glossary: path.join(CORE, "glossary.base.json"), patches: path.join(CORE, "patches.global.jsonl"), qaRules: path.join(CORE, "qa_rules.json") };
    case "engine": return { glossary: "", patches: path.join(ENGINES, engine, "patches.engine.jsonl"), qaRules: path.join(ENGINES, engine, "qa_rules.json") };
    default: return { glossary: ctx.dirs.glossary, patches: ctx.dirs.patches, qaRules: path.join(ctx.dirs.review, "qa_rules.json") };
  }
}

/** Mescla um termo (e aliases) no glossário, sem duplicar `source`. */
export function mergeGlossaryAlias(file, rule = {}, options = {}) {
  const dryRun = options.dryRun === true;
  const source = String(rule.source || rule.term || "").trim();
  if (!source) throw new Error("glossary_alias precisa de `rule.source`.");
  const doc = readJson(file, { meta: { status: "approved" }, entries: [] });
  const entries = Array.isArray(doc) ? doc : (Array.isArray(doc.entries) ? doc.entries : []);
  const normalized = normalizeGlossaryEntry({
    source,
    target: rule.target ?? source,
    aliases: Array.isArray(rule.aliases) ? rule.aliases : (rule.aliases ? [String(rule.aliases)] : []),
    domain: rule.domain || "term",
    translate: rule.translate !== false,
  });
  const idx = entries.findIndex((e) => String(e?.source || "").toLowerCase() === source.toLowerCase());
  let merged;
  if (idx >= 0) {
    const prev = normalizeGlossaryEntry(entries[idx]);
    merged = normalizeGlossaryEntry({
      ...prev,
      ...normalized,
      aliases: [...new Set([...(prev.aliases || []), ...(normalized.aliases || [])].filter(Boolean))],
      domain: normalized.domain || prev.domain,
    });
    entries[idx] = merged;
  } else {
    entries.push(normalized);
    merged = normalized;
  }
  if (!dryRun) {
    writeJson(file, {
      meta: { ...(Array.isArray(doc) ? {} : doc.meta || {}), status: "approved", updatedAt: nowIso() },
      entries,
    });
  }
  return { file, entry: merged, updated: idx >= 0, wouldCreate: idx < 0, entries: entries.length, dryRun };
}

function appendAdapterToRoadmap(entry) {
  const file = path.join(PROJECT_ROOT, "ROADMAP.md");
  const bullet = `- \`${entry.engine}\` · ${entry.id} — ${entry.reason || "adaptador pendente"}` +
    `${entry.fixture ? ` (fixture: ${path.relative(PROJECT_ROOT, entry.fixture).replace(/\\/g, "/")})` : ""}`;
  let body = "";
  try { body = fs.readFileSync(file, "utf8"); } catch { body = "# Roadmap AutoLocalize-MCP\n"; }
  if (body.includes(ROADMAP_START) && body.includes(ROADMAP_END)) {
    body = body.replace(ROADMAP_END, `${bullet}\n${ROADMAP_END}`);
  } else {
    body = `${body.replace(/\s+$/, "")}\n\n## ⏳ Adaptadores de engine promovidos\n\n${ROADMAP_START}\n${bullet}\n${ROADMAP_END}\n`;
  }
  fs.writeFileSync(file, body, "utf8");
  return file;
}

/**
 * promote_fix(projectSlug, fixType, targetScope, engine?, rule, reason, fixtureSample?)
 * Grava a regra na camada escolhida e devolve os arquivos tocados.
 */
export function toolPromoteFix(input = {}) {
  const fixType = String(input.fixType || "").trim();
  if (!FIX_TYPES.includes(fixType)) throw new Error(`fixType inválido: ${fixType} (use ${FIX_TYPES.join("|")}).`);
  const scope = String(input.targetScope || "project").trim();
  if (!TARGET_SCOPES.includes(scope)) throw new Error(`targetScope inválido: ${scope} (use ${TARGET_SCOPES.join("|")}).`);
  const ctx = projectContext(input.projectSlug ?? input.project);
  if (ctx.legacy) throw new Error("promote_fix precisa de um projeto (projectSlug).");
  const meta = (() => { try { return readProject(ctx.slug); } catch { return {}; } })();
  const engine = resolveEngine(input, meta);
  const rule = input.rule && typeof input.rule === "object" ? input.rule : {};
  const reason = String(input.reason || "").trim();
  const dryRun = input.dryRun === true;
  const targets = layerTargets(scope, engine, ctx);
  const files = [];
  let saved = null;
  const checks = [
    check("projeto", !ctx.legacy && Boolean(ctx.slug), ctx.slug || "sem projeto"),
    check("fixType", FIX_TYPES.includes(fixType), fixType),
    check("targetScope", TARGET_SCOPES.includes(scope), scope),
    check("rule informada", Object.keys(rule).length > 0, `${Object.keys(rule).length} campo(s)`),
  ];
  if (scope === "global" || scope === "engine") {
    checks.push(check("altera arquivos versionados do MCP", true, scope === "global" ? "core/" : `engines/${engine}/`));
  }

  if (fixType === "glossary_alias") {
    if (!targets.glossary) throw new Error("targetScope=engine não tem camada de glossário: use global ou project.");
    if (!String(rule.source || rule.term || "").trim()) throw new Error("glossary_alias precisa de `rule.source`.");
    saved = mergeGlossaryAlias(targets.glossary, rule, { dryRun });
    files.push(saved.file);
  } else if (fixType === "normalizer_patch") {
    const match = rule.match && typeof rule.match === "object" ? rule.match : null;
    if (!match || !match.regex) throw new Error("normalizer_patch precisa de `rule.match.regex`.");
    try { new RegExp(String(match.regex), String(match.flags || "")); }
    catch (e) { throw new Error(`normalizer_patch com regex inválida: ${e.message}`); }
    const prunedMatch = { ...match };
    const prefix = scope === "global" ? "GLOBAL_P" : scope === "engine" ? "ENGINE_P" : "P";
    const id = String(rule.id || nextRuleId(targets.patches, prefix));
    const draft = {
      id, scope, engine: scope === "engine" ? engine : "",
      match: prunedMatch, replace: rule.replace === undefined ? "" : String(rule.replace),
      expected_hits: 0, reason, created_at: nowIso(),
    };
    draft.expected_hits = Number(rule.expected_hits ?? countPatchHits(ctx.slug, draft) ?? 0);
    const actual = countPatchHits(ctx.slug, draft);
    files.push(targets.patches);
    if (!dryRun) {
      appendJsonl(targets.patches, draft);
      // Confere imediatamente o que está gravado (a cascata inteira).
      const after = loadPatchRules(ctx.slug, { engine }).rules.filter((r) => r.id === id && r.file === targets.patches);
      saved = { ...draft, actual_hits: actual, registered: after.length };
    } else {
      saved = { ...draft, actual_hits: actual, registered: 0, dryRun: true };
    }
  } else if (fixType === "qa_rule") {
    if (!rule.checkType && !rule.pattern) throw new Error("qa_rule precisa de `rule.checkType` e/ou `rule.pattern`.");
    const doc = readJson(targets.qaRules, { meta: { kind: "qa-rules" }, rules: [] });
    const rules = Array.isArray(doc) ? doc : (Array.isArray(doc.rules) ? doc.rules : []);
    const id = String(rule.id || nextRuleId(targets.qaRules, "QA"));
    const entry = {
      id,
      pattern: String(rule.pattern || ""),
      checkType: String(rule.checkType || "custom"),
      severity: ["error", "warning", "info"].includes(rule.severity) ? rule.severity : "warning",
      suppress: rule.suppress === true,
      when: rule.when && typeof rule.when === "object" ? rule.when : {},
      reason,
      created_at: nowIso(),
    };
    const idx = rules.findIndex((r) => r?.id === id);
    if (idx >= 0) rules[idx] = entry; else rules.push(entry);
    if (!dryRun) {
      writeJson(targets.qaRules, {
        meta: { kind: "qa-rules", ...(Array.isArray(doc) ? {} : doc.meta || {}), updatedAt: nowIso() },
        rules,
      });
    }
    files.push(targets.qaRules);
    saved = entry;
  } else {
    const id = String(rule.id || `ADAPTER${String(Date.now()).slice(-6)}`);
    let fixture = "";
    if (input.fixtureSample !== undefined && input.fixtureSample !== null) {
      const dir = path.join(FIXTURES, engine);
      fixture = path.join(dir, `${id}.json`);
      if (!dryRun) {
        fs.mkdirSync(dir, { recursive: true });
        writeJson(fixture, {
          engine, project: ctx.slug, fixId: id, reason,
          rule, sample: input.fixtureSample, createdAt: nowIso(),
        });
      }
      files.push(fixture);
    }
    const adapter = { id, engine, project: ctx.slug, reason, rule, fixture };
    if (!dryRun) appendAdapterToRoadmap(adapter);
    files.push(path.join(PROJECT_ROOT, "ROADMAP.md"));
    saved = adapter;
  }

  const report = preflight("promote_fix", checks);
  if (dryRun) {
    return {
      ok: report.ok, dryRun: true, project: ctx.slug, fixType, targetScope: scope, engine,
      rule: saved, files, plannedFiles: files, preflight: report,
      message: `dry-run: ${fixType} seria promovido para ${scope}${scope === "engine" ? `/${engine}` : ""}; nada foi gravado.`,
    };
  }

  const event = logEvent(ctx.slug, {
    stage: "promote",
    severity: "info",
    code: CODES.FIX_PROMOTED,
    target: { scope, rule: saved?.id || rule.id || "", table: rule?.match?.table || "", field: rule?.match?.field || "" },
    message: `${fixType} promovido (${scope}${scope === "engine" ? `/${engine}` : ""}): ${reason || "sem motivo informado"}`,
    auto_fixed: true,
    suggested_action: fixType === "engine_adapter"
      ? `Implementar suporte a ${engine} no extrator/injetor e usar a fixture como regressão.`
      : "Rodar apply_patches + review_translation para confirmar que o defeito sumiu.",
  });
  writeProjectStatus(ctx.slug);

  return {
    ok: true, dryRun: false, project: ctx.slug, fixType, targetScope: scope, engine,
    rule: saved, files, event, preflight: report,
    message: `${fixType} promovido para ${scope}${scope === "engine" ? `/${engine}` : ""}.`,
  };
}
