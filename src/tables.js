/**
 * Tabelas XML do jogo (o que o build realmente injeta): leitura sem parser
 * externo, pareamento ZH + EN por (id, field, ocorrência), write-back do texto
 * aprovado e auditoria contra `translation_memory.json`.
 *
 * Por que isto existe (v0.28.0): o `build_offset_patch`/`build_translation_patch`
 * injetam `03_translated/tables/<Tabela>.xml` inteiro (o TextAsset), não os
 * valores do `translations.jsonl`. Sem write-back, texto aprovado na memória
 * nunca chegava ao pacote e o build empacotava a versão pré-revisão.
 */
import fs from "node:fs";
import path from "node:path";

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/** Atributos que nunca são texto exibido (id, valor numérico, ícone, caminho). */
const SKIP_ATTRS = new Set(["id", "value", "key", "icon", "path", "url", "type", "num", "count", "level", "quality", "index", "prefab", "anim", "tag", "guid"]);

/** `Dialog_en` -> { base: "Dialog", lang: "en" }; `Dialog` -> { base: "Dialog", lang: "" }. */
export function tableNameParts(name) {
  const raw = String(name ?? "").replace(/\.xml$/i, "");
  const m = raw.match(/^(.*?)_([a-z]{2}(?:-[A-Za-z]{2,4})?)$/);
  if (m) return { base: m[1], lang: m[2].toLowerCase() };
  return { base: raw, lang: "" };
}

const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

export function decodeXml(text) {
  return String(text ?? "").replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, body) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? m;
  });
}

export function escapeXml(text, { attribute = false } = {}) {
  const base = String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return attribute ? base.replace(/"/g, "&quot;") : base;
}

/**
 * Nós de texto de uma tabela, na ordem do documento.
 * Cada nó: { id, field, occurrence, text, start, end, kind: "attr"|"element" }.
 * `occurrence` é o índice do nó dentro do grupo (id, field) — é o que permite
 * reescrever a 2ª `<content>` do mesmo `dialog id` sem ambiguidade.
 */
export function parseTableXml(xml) {
  const raw = String(xml ?? "");
  const nodes = [];
  const stack = [];
  const tagRe = /<[^>]*>/g;
  let lastEnd = 0;
  let match;
  const currentId = () => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].id) return stack[i].id;
    return "";
  };
  while ((match = tagRe.exec(raw))) {
    const gapStart = lastEnd;
    const gap = raw.slice(gapStart, match.index);
    lastEnd = tagRe.lastIndex;
    const tag = match[0];
    if (/^<!--/.test(tag) || /^<\?/.test(tag) || /^<!/.test(tag)) continue;

    if (/^<\//.test(tag)) {
      const name = tag.replace(/^<\//, "").replace(/>$/, "").trim().toLowerCase();
      const frame = stack.length ? stack[stack.length - 1] : null;
      if (frame && frame.name === name) {
        const text = decodeXml(gap);
        if (text.trim()) {
          const lead = gap.length - gap.replace(/^\s+/, "").length;
          const tail = gap.length - gap.replace(/\s+$/, "").length;
          nodes.push({
            id: frame.ownerId,
            field: name,
            text,
            kind: "element",
            start: gapStart + lead,
            end: match.index - tail,
          });
        }
        stack.pop();
      }
      continue;
    }

    const selfClosing = /\/>$/.test(tag);
    const nameMatch = tag.match(/^<\s*([^\s/>]+)/);
    if (!nameMatch) continue;
    const name = nameMatch[1].toLowerCase();
    const attrsStart = match.index + nameMatch[0].length;
    const attrsText = tag.slice(nameMatch[0].length, selfClosing ? -2 : -1);
    const frame = { name, id: "", ownerId: currentId() };
    const attrRe = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*"([^"]*)"/g;
    let attr;
    while ((attr = attrRe.exec(attrsText))) {
      const attrName = attr[1];
      const start = attrsStart + attr.index + attr[0].lastIndexOf(`"${attr[2]}"`) + 1;
      if (attrName === "id") {
        frame.id = decodeXml(attr[2]);
        frame.ownerId = frame.id;
        continue;
      }
      if (SKIP_ATTRS.has(attrName.toLowerCase())) continue;
      const text = decodeXml(attr[2]);
      if (!text.trim()) continue;
      nodes.push({ id: frame.ownerId, field: attrName, text, kind: "attr", start, end: start + attr[2].length });
    }
    if (!selfClosing) stack.push(frame);
  }
  // occurrence por (id, field), na ordem do documento
  const counters = new Map();
  for (const node of nodes) {
    const key = `${node.id}\u0000${node.field}`;
    node.occurrence = counters.get(key) || 0;
    counters.set(key, node.occurrence + 1);
  }
  return nodes;
}

/**
 * Aplica traduções na tabela e devolve o XML novo + o que casou/não casou.
 * `updates`: [{id, field, occurrence, source, translation}]. Sem `occurrence`,
 * tenta casar pelo texto de origem e cai no primeiro nó do grupo.
 */
export function applyTableUpdates(xml, updates = []) {
  const raw = String(xml ?? "");
  const nodes = parseTableXml(raw);
  const groups = new Map();
  for (const node of nodes) {
    const key = `${node.id}\u0000${node.field}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  }
  const edits = [];
  const missed = [];
  const applied = [];
  for (const update of updates) {
    const translation = String(update?.translation ?? "");
    if (!translation.trim()) continue;
    const list = groups.get(`${update.id ?? ""}\u0000${update.field ?? ""}`) || [];
    let node = null;
    if (Number.isInteger(update.occurrence) && list[update.occurrence]) node = list[update.occurrence];
    else if (update.source) node = list.find((n) => n.text === update.source) || null;
    if (!node) {
      missed.push({ id: String(update.id ?? ""), field: String(update.field ?? ""), occurrence: update.occurrence ?? null });
      continue;
    }
    if (node.text === translation) continue;
    edits.push({ node, translation });
    applied.push({ id: node.id, field: node.field, occurrence: node.occurrence, kind: node.kind });
  }
  edits.sort((a, b) => b.node.start - a.node.start);
  let out = raw;
  for (const edit of edits) {
    const encoded = escapeXml(edit.translation, { attribute: edit.node.kind === "attr" });
    out = out.slice(0, edit.node.start) + encoded + out.slice(edit.node.end);
  }
  return { xml: out, updated: applied.length, applied, missed };
}

/** Escreve as traduções nas tabelas de `tablesDir` (uma passada por arquivo). */
export function syncTranslationsToTables(tablesDir, pairs = []) {
  const report = { tablesDir: tablesDir || "", files: [], updated: 0, missed: [] };
  if (!tablesDir || !fs.existsSync(tablesDir)) return { ...report, skipped: true, reason: "sem 03_translated/tables" };
  const byFile = new Map();
  for (const pair of pairs || []) {
    const table = String(pair?.table ?? "");
    if (!table || !String(pair?.translation ?? "").trim()) continue;
    if (!byFile.has(table)) byFile.set(table, []);
    byFile.get(table).push(pair);
  }
  for (const [table, updates] of byFile) {
    const file = path.join(tablesDir, `${table}.xml`);
    if (!fs.existsSync(file)) continue;
    const before = fs.readFileSync(file, "utf8");
    const result = applyTableUpdates(before, updates);
    if (result.updated) fs.writeFileSync(file, result.xml, "utf8");
    report.files.push({ table, file, updated: result.updated, missed: result.missed.length });
    report.updated += result.updated;
    report.missed.push(...result.missed.map((m) => ({ table, ...m })));
  }
  return report;
}

/** Nomes de tabela disponíveis em um diretório (sem o `.xml`). */
function listTables(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => /\.xml$/i.test(f))
    .map((f) => f.replace(/\.xml$/i, ""));
}

/**
 * Detecta os pares `<Tabela>.xml` (origem ZH) + `<Tabela>_en.xml` (pivô EN) das
 * tabelas extraídas e devolve os registros `{table,id,field,occurrence,source,pivot}`
 * prontos para `translate_texts(pairTables: true)`. O ZH manda no sentido; o EN
 * só apoia a estrutura — mesmo em projeto criado com `sourceLang: "en"`.
 */
export function loadParallelTableRecords(extractedDir, opts = {}) {
  const pivotLang = String(opts.pivotLang || "en").toLowerCase();
  const wanted = normalizeFilter(opts.tableFilter);
  const wantedIds = new Set((Array.isArray(opts.ids) ? opts.ids : opts.ids ? [opts.ids] : []).map((id) => String(id)));
  const names = listTables(extractedDir);
  const groups = new Map();
  for (const name of names) {
    const { base, lang } = tableNameParts(name);
    if (!groups.has(base)) groups.set(base, {});
    groups.get(base)[lang || "base"] = name;
  }
  const records = [];
  const tables = [];
  for (const [base, variants] of groups) {
    const pivotName = variants[pivotLang];
    if (!pivotName) continue;
    const primaryName = variants.zh && variants.zh !== pivotName
      ? variants.zh
      : (variants.base && variants.base !== pivotName ? variants.base : "");
    if (!primaryName) continue;
    if (wanted && !wanted.some((w) => w === base.toLowerCase() || w === pivotName.toLowerCase() || w === primaryName.toLowerCase())) continue;
    const primaryNodes = parseTableXml(fs.readFileSync(path.join(extractedDir, `${primaryName}.xml`), "utf8"));
    const pivotNodes = parseTableXml(fs.readFileSync(path.join(extractedDir, `${pivotName}.xml`), "utf8"));
    const pivotIndex = indexNodes(pivotNodes);
    let used = 0;
    for (const node of primaryNodes) {
      const key = `${node.id}\u0000${node.field}\u0000${node.occurrence}`;
      const twin = pivotIndex.get(key);
      const source = node.text.trim();
      if (!source) continue;
      if (wantedIds.size && !wantedIds.has(String(node.id))) continue;
      records.push({
        index: records.length,
        table: pivotName,
        id: node.id,
        field: node.field,
        occurrence: node.occurrence,
        node: `${node.field}[${node.occurrence}]`,
        kind: node.kind,
        source,
        pivot: twin ? twin.text.trim() : "",
        translate: null,
      });
      used++;
    }
    tables.push({ table: pivotName, primary: primaryName, pivot: pivotName, records: used });
  }
  return { records, tables };
}

function indexNodes(nodes) {
  const map = new Map();
  for (const node of nodes) map.set(`${node.id}\u0000${node.field}\u0000${node.occurrence}`, node);
  return map;
}

function normalizeFilter(filter) {
  const list = Array.isArray(filter) ? filter : filter ? [filter] : [];
  const out = list.map((f) => String(f).replace(/\.xml$/i, "").toLowerCase()).filter(Boolean);
  return out.length ? out : null;
}

/** Filtra registros por tabela e/ou ids (usado por `translate_texts`). */
export function filterRecords(records = [], opts = {}) {
  const wanted = normalizeFilter(opts.tableFilter);
  const ids = new Set((Array.isArray(opts.ids) ? opts.ids : opts.ids ? [opts.ids] : []).map((id) => String(id)));
  return (records || []).filter((record) => {
    if (wanted) {
      const table = String(record?.table ?? "").replace(/\.xml$/i, "").toLowerCase();
      const base = tableNameParts(table).base;
      if (!wanted.some((w) => w === table || w === base)) return false;
    }
    if (ids.size && !ids.has(String(record?.id ?? ""))) return false;
    return true;
  });
}

/** Memória de tradução no formato que a auditoria lê (`entries` por chave). */
function readMemoryEntries(memoryPath) {
  if (!memoryPath || !fs.existsSync(memoryPath)) return [];
  try {
    const doc = JSON.parse(fs.readFileSync(memoryPath, "utf8"));
    return Object.values(doc?.entries || {}).filter((e) => e && e.source && e.translation);
  } catch {
    return [];
  }
}

/**
 * Auditoria memória x tabela: para cada entrada da memória com `table/id/field`
 * (e `occurrence` quando a superfície repete o campo), o texto no XML tem de ser
 * exatamente a tradução aprovada. Divergência = o pacote empacotaria texto
 * pré-revisão.
 */
export function auditTableSync(tablesDir, memoryPath) {
  const entries = readMemoryEntries(memoryPath);
  const result = { checked: 0, diverged: [], skipped: false };
  if (!tablesDir || !fs.existsSync(tablesDir)) return { ...result, skipped: true, reason: "sem 03_translated/tables" };
  const nodesByTable = new Map();
  for (const entry of entries) {
    const table = String(entry.table ?? "");
    const field = String(entry.field ?? "");
    if (!table || !field) continue;
    if (!nodesByTable.has(table)) {
      const file = path.join(tablesDir, `${table}.xml`);
      if (!fs.existsSync(file)) { nodesByTable.set(table, null); continue; }
      const groups = new Map();
      for (const node of parseTableXml(fs.readFileSync(file, "utf8"))) {
        const key = `${node.id}\u0000${node.field}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(node);
      }
      nodesByTable.set(table, { file, groups });
    }
    const info = nodesByTable.get(table);
    if (!info) continue;
    const list = info.groups.get(`${entry.id ?? ""}\u0000${field}`) || [];
    const node = Number.isInteger(entry.occurrence) ? list[entry.occurrence] : list[0];
    if (!node) continue;
    result.checked++;
    if (String(node.text).trim() !== String(entry.translation).trim()) {
      result.diverged.push({
        table, id: String(entry.id ?? ""), field,
        occurrence: node.occurrence,
        tableText: String(node.text).slice(0, 160),
        memoryText: String(entry.translation).slice(0, 160),
      });
    }
  }
  return result;
}

/** Nós com CJK residual dentro de uma tabela (para o pré-build falar). */
export function tableCjkResidual(tablesDir) {
  const out = [];
  if (!tablesDir || !fs.existsSync(tablesDir)) return out;
  for (const name of listTables(tablesDir)) {
    for (const node of parseTableXml(fs.readFileSync(path.join(tablesDir, `${name}.xml`), "utf8"))) {
      if (CJK_RE.test(node.text)) out.push({ table: name, id: node.id, field: node.field, text: node.text.slice(0, 120) });
    }
  }
  return out;
}
