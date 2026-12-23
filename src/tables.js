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
import { hasResidualCjk } from "./translation-guide.js";

/** Atributos que nunca são texto exibido (id, valor numérico, ícone, caminho). */
const SKIP_ATTRS = new Set(["id", "value", "key", "icon", "path", "url", "type", "num", "count", "level", "quality", "index", "prefab", "anim", "tag", "guid"]);

/** Códigos de idioma aceitos como sufixo de tabela (`Dialog_en`, `Dialog_zh-cn`). */
const LANG_CODES = new Set([
  "en", "zh", "ja", "jp", "ko", "kr", "pt", "es", "fr", "de", "it", "ru", "tw", "cn",
  "pt-br", "zh-cn", "zh-tw", "zh-hans", "zh-hant", "en-us",
]);

/** `Dialog_en` -> { base: "Dialog", lang: "en" }; `Dialog` -> { base: "Dialog", lang: "" }. */
export function tableNameParts(name) {
  const raw = String(name ?? "").replace(/\.xml$/i, "");
  const m = raw.match(/^(.*?)_([A-Za-z]{2}(?:-[A-Za-z]{2,4})?)$/);
  if (m && LANG_CODES.has(m[2].toLowerCase())) return { base: m[1], lang: m[2].toLowerCase() };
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

/** Tags rich-text internas do texto (não abrem um campo de tabela). */
const RICH_TAGS = new Set(["color", "b", "i", "u", "s", "size", "font", "br", "img", "sprite", "quad", "link", "mark", "sub", "sup", "nobr", "style", "c"]);

/** Tokeniza `<...>` respeitando comentário, CDATA, PI e aspas dentro de atributos. */
function scanTags(raw) {
  const tokens = [];
  let i = 0;
  const n = raw.length;
  while (i < n) {
    const lt = raw.indexOf("<", i);
    if (lt < 0) break;
    if (raw.startsWith("<!--", lt)) {
      const end = raw.indexOf("-->", lt + 4);
      const stop = end < 0 ? n : end + 3;
      tokens.push({ type: "comment", start: lt, end: stop });
      i = stop;
      continue;
    }
    if (raw.startsWith("<![CDATA[", lt)) {
      const end = raw.indexOf("]]>", lt + 9);
      const stop = end < 0 ? n : end + 3;
      tokens.push({ type: "cdata", start: lt, end: stop, innerStart: lt + 9, innerEnd: end < 0 ? n : end });
      i = stop;
      continue;
    }
    if (raw.startsWith("<?", lt)) {
      const end = raw.indexOf("?>", lt + 2);
      const stop = end < 0 ? n : end + 2;
      tokens.push({ type: "pi", start: lt, end: stop });
      i = stop;
      continue;
    }
    if (raw.startsWith("<!", lt)) {
      const end = raw.indexOf(">", lt + 2);
      const stop = end < 0 ? n : end + 1;
      tokens.push({ type: "decl", start: lt, end: stop });
      i = stop;
      continue;
    }
    let j = lt + 1;
    let quote = "";
    while (j < n) {
      const ch = raw[j];
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === "\"" || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      j++;
    }
    if (j >= n) break;
    tokens.push({ type: "tag", start: lt, end: j + 1, raw: raw.slice(lt, j + 1) });
    i = j + 1;
  }
  return tokens;
}

/**
 * Nós de texto de uma tabela, na ordem do documento.
 * Cada nó: { id, field, occurrence, text, start, end, kind: "attr"|"element" }.
 * `occurrence` é o índice do nó dentro do grupo (id, field) — é o que permite
 * reescrever a 2ª `<content>` do mesmo `dialog id` sem ambiguidade.
 * `opts.skipAttrs` substitui a lista de atributos técnicos ignorados.
 */
export function parseTableXml(xml, opts = {}) {
  const raw = String(xml ?? "");
  const nodes = [];
  const stack = [];
  const skip = opts.skipAttrs ? new Set(opts.skipAttrs) : SKIP_ATTRS;
  const currentId = () => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].id) return stack[i].id;
    return "";
  };
  const emitElement = (frame, closeStart) => {
    if (frame.hasChild || frame.contentStart == null) return;
    const content = raw.slice(frame.contentStart, closeStart);
    let text;
    let start;
    let end;
    const cdataOnly = content.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
    if (cdataOnly) {
      text = cdataOnly[1];
      if (!text.trim()) return;
      const cdOffset = frame.contentStart + content.indexOf("<![CDATA[") + 9;
      start = cdOffset;
      end = cdOffset + text.length;
    } else {
      if (!decodeXml(content).trim()) return;
      const lead = content.length - content.replace(/^\s+/, "").length;
      const tail = content.length - content.replace(/\s+$/, "").length;
      start = frame.contentStart + lead;
      end = closeStart - tail;
      if (end <= start) return;
      text = decodeXml(raw.slice(start, end));
    }
    nodes.push({ id: frame.ownerId, field: frame.name, text, kind: "element", start, end });
  };
  for (const tok of scanTags(raw)) {
    if (tok.type !== "tag") continue;
    const tag = tok.raw;
    if (/^<\//.test(tag)) {
      const name = tag.replace(/^<\//, "").replace(/>$/, "").trim().toLowerCase();
      if (RICH_TAGS.has(name)) continue;
      let idx = -1;
      for (let i = stack.length - 1; i >= 0; i--) if (stack[i].name === name) { idx = i; break; }
      if (idx < 0) continue;
      const frame = stack[idx];
      stack.length = idx; // descarta o frame e filhos nao fechados orfaos
      emitElement(frame, tok.start);
      continue;
    }
    const selfClosing = /\/\s*>$/.test(tag);
    const nameMatch = tag.match(/^<\s*([^\s/>]+)/);
    if (!nameMatch) continue;
    const name = nameMatch[1].toLowerCase();
    // Rich-text estilo Unity (`<color=red>`) carrega o valor no proprio nome.
    const richName = name.includes("=") ? name.split("=")[0] : name;
    const attrsStart = tok.start + nameMatch[0].length;
    const bodyEnd = selfClosing ? tag.replace(/\/\s*>$/, "").length : tag.length - 1;
    const attrsText = tag.slice(nameMatch[0].length, bodyEnd);
    const attrs = [];
    const attrRe = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let attr;
    while ((attr = attrRe.exec(attrsText))) {
      const value = attr[2] !== undefined ? attr[2] : attr[3];
      const quotePos = attr[0].length - value.length - 2;
      const start = attrsStart + attr.index + quotePos + 1;
      attrs.push({ name: attr[1], value, start, end: start + value.length });
    }
    if (RICH_TAGS.has(richName)) continue;
    // Qualquer filho (inclusive autofechado) torna o pai um container.
    if (stack.length) stack[stack.length - 1].hasChild = true;
    // Todos os atributos são lidos antes de emitir: `<item name=... id=.../>`
    // precisa do `id` (mesmo vindo depois) para ser dono do próprio `name`.
    const idAttr = attrs.find((a) => a.name.toLowerCase() === "id");
    const ownId = idAttr ? decodeXml(idAttr.value) : "";
    const frame = { name, id: ownId, ownerId: ownId || currentId(), contentStart: tok.end, hasChild: false };
    for (const a of attrs) {
      const lname = a.name.toLowerCase();
      if (lname === "id" || skip.has(lname)) continue;
      const text = decodeXml(a.value);
      if (!text.trim()) continue;
      nodes.push({ id: frame.ownerId, field: a.name, text, kind: "attr", start: a.start, end: a.end });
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
 * casa pelo texto de origem; sem origem, usa o primeiro nó do grupo.
 * `field` é comparado sem caixa (`Name` casa `name`); a grafia original do XML
 * é preservada na resposta.
 */
export function applyTableUpdates(xml, updates = []) {
  const raw = String(xml ?? "");
  const nodes = parseTableXml(raw);
  const groups = new Map();
  for (const node of nodes) {
    const key = `${node.id}\u0000${String(node.field).toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  }
  const edits = [];
  const missed = [];
  const applied = [];
  const seen = new Set();
  for (const update of updates) {
    const translation = String(update?.translation ?? "");
    if (!translation.trim()) continue;
    const field = String(update?.field ?? "");
    const list = groups.get(`${update?.id ?? ""}\u0000${field.toLowerCase()}`) || [];
    let node = null;
    if (Number.isInteger(update?.occurrence) && list[update.occurrence]) node = list[update.occurrence];
    else if (update?.source) node = list.find((n) => n.text === update.source) || null;
    else if (list.length) node = list[0];
    if (!node) {
      missed.push({ id: String(update?.id ?? ""), field, occurrence: update?.occurrence ?? null });
      continue;
    }
    if (seen.has(node.start)) continue;
    seen.add(node.start);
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

const PAIR_TOKEN_RE = /\{[^{}\s]{1,40}\}|%[0-9]*\$?[sdif]|<[a-z/][^<>]*>|\\[nt]|\[[^\[\]]{1,30}\]/gi;

function pairPlaceholdersMismatch(source, translation) {
  const src = String(source ?? "");
  if (!src) return false;
  const tokens = src.match(PAIR_TOKEN_RE) || [];
  if (!tokens.length) return false;
  const tr = String(translation ?? "").match(PAIR_TOKEN_RE) || [];
  if (tokens.length !== tr.length) return true;
  return tokens.some((t, i) => t !== tr[i]);
}

function pairBlockedQa(pair) {
  const translation = String(pair?.translation ?? "");
  if (!translation.trim()) return "empty";
  if (pair?.translate !== false && hasResidualCjk(translation)) return "cjk-residual";
  if (pairPlaceholdersMismatch(pair?.source, translation)) return "placeholder-mismatch";
  return "";
}

/** Escreve as traduções nas tabelas de `tablesDir` (uma passada por arquivo). */
export function syncTranslationsToTables(tablesDir, pairs = []) {
  const report = { tablesDir: tablesDir || "", files: [], updated: 0, missed: [], blocked: 0 };
  if (!tablesDir || !fs.existsSync(tablesDir)) return { ...report, skipped: true, reason: "sem 03_translated/tables" };
  const byFile = new Map();
  for (const pair of pairs || []) {
    const table = String(pair?.table ?? "");
    if (!table || !String(pair?.translation ?? "").trim()) continue;
    if (pairBlockedQa(pair)) { report.blocked++; continue; }
    if (!byFile.has(table)) byFile.set(table, []);
    byFile.get(table).push(pair);
  }
  for (const [table, updates] of byFile) {
    const file = path.join(tablesDir, `${table}.xml`);
    if (!fs.existsSync(file)) {
      report.files.push({ table, file, missingFile: true, updated: 0, missed: updates.length });
      report.missed.push(...updates.map((u) => ({
        table, id: String(u.id ?? ""), field: String(u.field ?? ""), occurrence: u.occurrence ?? null, missingFile: true,
      })));
      continue;
    }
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
  const result = { checked: 0, diverged: [], skipped: false, missingFiles: [], missingNodes: [] };
  if (!tablesDir || !fs.existsSync(tablesDir)) return { ...result, skipped: true, reason: "sem 03_translated/tables" };
  const nodesByTable = new Map();
  const missingFiles = new Set();
  for (const entry of entries) {
    const table = String(entry.table ?? "").replace(/\.xml$/i, "");
    const field = String(entry.field ?? "");
    if (!table || !field) continue;
    if (!nodesByTable.has(table)) {
      const file = path.join(tablesDir, `${table}.xml`);
      if (!fs.existsSync(file)) { nodesByTable.set(table, null); missingFiles.add(table); continue; }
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
    let node = null;
    if (Number.isInteger(entry.occurrence)) node = list[entry.occurrence] || null;
    else if (list.length === 1) node = list[0];
    if (!node) {
      result.missingNodes.push({ table, id: String(entry.id ?? ""), field, occurrence: entry.occurrence ?? null });
      continue;
    }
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
  result.missingFiles = [...missingFiles];
  return result;
}

/** Nós com CJK residual (ideograma, kana, pontuação CJK) dentro de uma tabela. */
export function tableCjkResidual(tablesDir) {
  const out = [];
  if (!tablesDir || !fs.existsSync(tablesDir)) return out;
  for (const name of listTables(tablesDir)) {
    for (const node of parseTableXml(fs.readFileSync(path.join(tablesDir, `${name}.xml`), "utf8"))) {
      if (hasResidualCjk(node.text)) out.push({ table: name, id: node.id, field: node.field, text: node.text.slice(0, 120) });
    }
  }
  return out;
}
