/** Tools de arquivo/exe: extract_archive / analyze_hardcoded_strings / build_translation_patch. Texturas vivem em textures.js (pipeline interno). */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { CONFIG, PROJECT_ROOT } from "./config.js";
import { projectContext, initProject, selectProject, listProjectsDetailed, resolveNeedsReview, readNeedsReview, touchProject, writeProjectStatus, readCredits, registerStageTools, registerProjectTool } from "./project-manager.js";
import { check, preflight } from "./preflight.js";
import { loadQaLimits, reviewPairs } from "./textkit.js";
import { auditTableSync } from "./tables.js";
import { logEvent, CODES } from "./logger.js";
import { applyPatches } from "./patcher.js";

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  return { ok: r.status === 0, code: r.status, stdout: (r.stdout||"").slice(0,4000), stderr: (r.stderr||"").slice(0,4000) };
}

const ZIP_MAX_ENTRIES = 200000;
const ZIP_MAX_ENTRY_BYTES = 512 * 1024 * 1024;

/** Resolve a entrada dentro de outAbs; recusa caminho absoluto/drive e `..` (zip slip). */
function safeZipTarget(outAbs, entryName) {
  const name = String(entryName || "").replace(/\\/g, "/");
  if (!name) return null;
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) {
    throw new Error(`Zip inválido: caminho absoluto na entrada "${name}".`);
  }
  const parts = name.split("/").filter(Boolean);
  if (!parts.length) return null;
  if (parts.some((p) => p === ".." || p.includes(":"))) {
    throw new Error(`Zip inválido: path traversal na entrada "${name}".`);
  }
  const target = path.resolve(outAbs, ...parts);
  if (target !== outAbs && !target.startsWith(outAbs + path.sep)) {
    throw new Error(`Zip inválido: entrada fora da pasta de destino "${name}".`);
  }
  return { target, isDir: name.endsWith("/") };
}

/**
 * Extração ZIP em Node puro (sem PowerShell): evita injeção de comando com
 * aspas no caminho e bloqueia zip slip antes de gravar qualquer arquivo.
 * Suporta entradas stored (0) e deflate (8); CRC não é conferido.
 */
export function extractZipSafe(zipPath, outDir) {
  const buf = fs.readFileSync(zipPath);
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Zip inválido: EOCD não encontrado.");
  const total = buf.readUInt16LE(eocd + 10);
  if (total > ZIP_MAX_ENTRIES) throw new Error(`Zip gigante: ${total} entradas.`);
  let pos = buf.readUInt32LE(eocd + 16);
  const outAbs = path.resolve(outDir);
  fs.mkdirSync(outAbs, { recursive: true });
  let files = 0, bytes = 0;
  for (let n = 0; n < total; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("Zip inválido: diretório central corrompido.");
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    pos += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new Error(`Zip criptografado não suportado: "${name}".`);
    const dest = safeZipTarget(outAbs, name);
    if (!dest) continue;
    if (dest.isDir) { fs.mkdirSync(dest.target, { recursive: true }); continue; }
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Zip inválido: header local ausente para "${name}".`);
    }
    if (uncompSize > ZIP_MAX_ENTRY_BYTES) throw new Error(`Zip: entrada grande demais "${name}" (${uncompSize} bytes).`);
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(dataStart, dataStart + compSize);
    let content;
    if (method === 0) content = data;
    else if (method === 8) content = zlib.inflateRawSync(data);
    else throw new Error(`Zip: método de compressão ${method} não suportado em "${name}".`);
    fs.mkdirSync(path.dirname(dest.target), { recursive: true });
    fs.writeFileSync(dest.target, content);
    files++;
    bytes += content.length;
  }
  return { files, bytes };
}

export function toolExtractArchive(archivePath, outputDir, projectSlug) {
  if (!archivePath || !fs.existsSync(archivePath)) throw new Error(`Arquivo nao encontrado: ${archivePath}`);
  const ctx = projectContext(projectSlug);
  const out = outputDir || ctx.dirs.extracted;
  fs.mkdirSync(out, { recursive: true });
  const ext = path.extname(archivePath).toLowerCase();
  const register = (name) => { if (!ctx.legacy) registerProjectTool(ctx.slug, { name, stage: "01_extract" }); };
  // ZIP começa com PK\x03\x04 (ou PK\x05\x06 vazio / PK\x07\x08): detecta também
  // .pak que na verdade é ZIP (CryEngine e outros) antes de chamar UnrealPakTool.
  let zipMagic = false;
  try {
    const fd = fs.openSync(archivePath, "r");
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    zipMagic = head[0] === 0x50 && head[1] === 0x4b && [0x03, 0x05, 0x07].includes(head[2]);
  } catch { /* decide pela extensão */ }
  const runZip = () => {
    const r = extractZipSafe(archivePath, out);
    register("UnityPy");
    if (!ctx.legacy) writeProjectStatus(ctx.slug);
    return { ok: true, out, project: ctx.slug, files: r.files, bytes: r.bytes, message: `Extraido para ${out} (${r.files} arquivo(s)).` };
  };
  if (ext === ".zip" || (ext === ".pak" && zipMagic)) return runZip();
  // .pak via UnrealPakTool (se configurado)
  if (ext === ".pak") {
    const tool = CONFIG.unrealPakTool;
    const probe = run(tool, ["-Help"], { timeout: 15000 });
    if (!probe.ok && !probe.stdout.includes("UnrealPak")) {
      return { ok: false, out, message: `UnrealPakTool nao encontrado (UNREAL_PAK_TOOL=${tool}). Extraia manualmente o .pak para ${out} ou instale o UnrealPakTool.` };
    }
    const r = run(tool, [archivePath, `-Extract`, out], { timeout: 30*60*1000 });
    if (!r.ok) return { ok: false, out, project: ctx.slug, detail: (r.stdout + r.stderr).slice(0, 2000), message: `UnrealPakTool falhou (exit ${r.code ?? "?"}).` };
    register("UnrealLocres");
    if (!ctx.legacy) writeProjectStatus(ctx.slug);
    return { ok: true, out, project: ctx.slug, detail: (r.stdout+r.stderr).slice(0,2000) };
  }
  const hint = ext === ".pck" ? "Use o GodotPckTool (tools/godot) ou analyze_unknown_format."
    : ext === ".rpa" ? "Use unrpa/unrpyc (tools/renpy) ou analyze_unknown_format."
    : "Use analyze_unknown_format para gerar evidências e receita.";
  throw new Error(`Formato ${ext || "(sem extensão)"} sem extrator automatico. ${hint} Nada foi extraído em ${out}; nenhuma ferramenta foi registrada.`);
}

export function toolAnalyzeHardcodedStrings(exePath, minLen = 4, maxResults = 200) {
  if (!exePath || !fs.existsSync(exePath)) throw new Error(`EXE nao encontrado: ${exePath}`);
  const buf = fs.readFileSync(exePath);
  const results = [];
  const ascii = /[\x20-\x7E]{4,}/g;
  const text = buf.toString("latin1");
  let m;
  while ((m = ascii.exec(text)) !== null && results.length < maxResults) {
    if (m[0].length < minLen) continue;
    if (!/[A-Za-z]{3,}/.test(m[0])) continue;
    results.push({ offset_hex: "0x" + m.index.toString(16).toUpperCase(), length: m[0].length, preview: m[0].slice(0,120) });
  }
  const notes = [];
  if (CONFIG.ghidraPath) notes.push(`Ghidra configurado em ${CONFIG.ghidraPath}: rode analyzeHeadless para xref completas.`);
  else notes.push("Ghidra nao configurado (GHIDRA_PATH vazio): offsets acima sao do scan rapido interno.");
  if (CONFIG.reaMcpUrl) notes.push(`REA MCP configurado em ${CONFIG.reaMcpUrl}.`);
  else notes.push("REA MCP nao configurado (REA_MCP_URL vazio): retorno apenas do scan local.");
  return { ok: true, exe: exePath, size: buf.length, count: results.length, strings: results, notes };
}

// Streaming: o pacote passa de 2 GiB e readFileSync estoura ERR_FS_FILE_TOO_LARGE.
export const md5File = (file) => {
  const hash = crypto.createHash("md5");
  const fd = fs.openSync(file, "r");
  const buf = Buffer.allocUnsafe(8 * 1024 * 1024);
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      hash.update(buf.subarray(0, n));
    }
  } finally { fs.closeSync(fd); }
  return hash.digest("hex");
};
const shortHash = (value) => crypto.createHash("sha1").update(String(value), "utf8").digest("hex").slice(0, 16);

/**
 * Grava de volta no 03_translated o `id` (offset) que o build re-derivou para o
 * rotulo de cena. Sem isso o id do jsonl envelhece a cada build, o `--all-matches`
 * continua achando o texto mas a auditoria perde a leitura direta do slot e o
 * registro entra em `missing`.
 *
 * Reescreve so o token `"id"` da linha que casa `table` + `source`, para o arquivo
 * manter formato e diff minimo (o resto do registro continua identico).
 */
function syncSceneLabelIds(dir, idsByTable) {
  const updated = [];
  if (!idsByTable.size || !dir || !fs.existsSync(dir)) return updated;
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith(".jsonl") || name === "qa_history.jsonl") continue;
    const file = path.join(dir, name);
    let raw = "";
    try { raw = fs.readFileSync(file, "utf8"); } catch { continue; }
    const nl = raw.includes("\r\n") ? "\r\n" : "\n";
    let changed = 0;
    const lines = raw.split(/\r?\n/).map((line) => {
      const s = line.trim();
      if (!s) return line;
      let rec = null;
      try { rec = JSON.parse(s); } catch { return line; }
      const ids = idsByTable.get(String(rec?.table ?? ""));
      if (!ids) return line;
      const novo = ids.get(String(rec?.source ?? ""));
      if (!novo || novo === rec.id) return line;
      const token = `"id": ${JSON.stringify(String(rec.id ?? ""))}`;
      if (!line.includes(token)) return line;
      changed += 1;
      updated.push({ file: name, table: String(rec.table), from: rec.id, to: novo,
        source: String(rec.source).slice(0, 60) });
      return line.replace(token, `"id": ${JSON.stringify(novo)}`);
    });
    if (changed) fs.writeFileSync(file, lines.join(nl), "utf8");
  }
  return updated;
}

function projectMeta(ctx) {
  try { return JSON.parse(fs.readFileSync(ctx.dirs.projectJson, "utf8")); } catch { return {}; }
}

function pickPython() {
  for (const p of [
    path.join(PROJECT_ROOT, "tools", "env", "Scripts", "python.exe"),
    path.join(PROJECT_ROOT, "tools", "env", "bin", "python"),
  ]) if (fs.existsSync(p)) return p;
  return process.platform === "win32" ? "python" : "python3";
}

/** Traduções estruturadas salvas em 03_translated/*.jsonl (table/id/field). */
export function readStructuredTranslations(ctx) {
  const dir = ctx.dirs.translated;
  if (!dir || !fs.existsSync(dir)) return [];
  const latest = new Map();
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".jsonl") || name === "qa_history.jsonl" || name.startsWith("build_")) continue;
    const file = path.join(dir, name);
    let raw = "";
    try { raw = fs.readFileSync(file, "utf8"); } catch { continue; }
    for (const line of raw.split(/\r?\n/)) {
      const s = line.trim();
      if (!s) continue;
      let r = null;
      try { r = JSON.parse(s); } catch { continue; }
      if (!r || !r.table || r.translation == null) continue;
      const field = String(r.field ?? "");
      const id = String(r.id ?? "");
      if (!field && !id) continue;
      latest.set(`${r.table}\u0000${id}\u0000${field}`, {
        table: String(r.table), id, field, kind: String(r.kind ?? ""),
        source: String(r.source ?? r.pivot ?? ""), translation: String(r.translation),
        file: name,
      });
    }
  }
  return [...latest.values()];
}

/** .assets de origem: o que tem mais superficies no mapa de locate_text_surfaces. */
function findSourceAssets(gameDir, textSurfaces, opts = {}) {
  if (opts.sourceAssets && fs.existsSync(opts.sourceAssets)) return opts.sourceAssets;
  if (!gameDir || !fs.existsSync(gameDir)) return "";
  const files = Array.isArray(textSurfaces?.files)
    ? [...textSurfaces.files].sort((a, b) => (b.surfaces || 0) - (a.surfaces || 0))
    : [];
  for (const f of files) {
    if (!f.relative) continue;
    const p = path.join(gameDir, f.relative);
    if (fs.existsSync(p)) return p;
  }
  const walk = (dir, depth = 3, out = []) => {
    if (depth < 0 || out.length > 4000) return out;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth - 1, out);
      else if (e.name === "resources.assets") out.push(p);
    }
    return out;
  };
  const candidates = walk(gameDir).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  return candidates[0] || "";
}

/**
 * build_translation_patch de projeto real: manifesto -> injecao Unity nativa ->
 * arvore pronta para o jogo + backup + MD5 + LEIA-ME. O manifesto e a fonte da
 * verdade do STATUS.md (contagem do que foi realmente empacotado).
 */
function buildStructuredPackage(ctx, values, opts = {}) {
  const meta = projectMeta(ctx);
  const creditos = ctx.legacy ? { translator: "", tools: [] } : readCredits(ctx.slug);
  const buildDir = ctx.dirs.build;
  fs.mkdirSync(buildDir, { recursive: true });
  const uiLang = String(opts.uiLang || meta.uiLang || "en");
  const tablesDir = opts.tablesDir || path.join(ctx.dirs.translated, "tables");
  let hasTables = false;
  try { hasTables = fs.existsSync(tablesDir) && fs.readdirSync(tablesDir).some((f) => f.endsWith(".xml")); } catch { hasTables = false; }
  const sourceAssets = findSourceAssets(meta.gameDir, meta.textSurfaces, opts);

  // 1) QA por registro (severidade) e manifesto table -> id -> field
  const pairs = values.map((v) => ({ source: v.source, translation: v.translation, table: v.table, id: v.id, field: v.field, kind: v.kind }));
  // O teto medido pode ser do PROJETO (Dialog de uma linha, 102 colunas): o
  // slug precisa entrar ou o `review_translation` ignora 05_review/qa_limits.json.
  const review = reviewPairs(pairs, {
    sourceLang: meta.sourceLang || "en",
    qaSlots: loadQaLimits(meta.engine || "", ctx.slug).slots,
  });
  const severityByKey = new Map();
  for (const f of review.flagged) {
    const key = `${values[f.index]?.table}\u0000${values[f.index]?.id}\u0000${values[f.index]?.field}`;
    const worst = (f.issues || []).some((i) => i.severity === "error") ? "error" : "warning";
    if (severityByKey.get(key) !== "error") severityByKey.set(key, worst);
  }
  for (const i of review.structural) {
    const key = `${i.table || ""}\u0000${i.id || ""}\u0000${i.field || ""}`;
    if (i.severity === "error") severityByKey.set(key, "error");
    else if (!severityByKey.has(key)) severityByKey.set(key, "warning");
  }
  const manifest = {
    schema: 1,
    project: ctx.slug,
    builtAt: new Date().toISOString(),
    gameDir: meta.gameDir || "",
    uiLang,
    source: { assets: sourceAssets || null, tablesDir: hasTables ? tablesDir : null },
    counts: { values: values.length, injected: 0, tables: 0 },
    tables: {},
  };
  for (const v of values) {
    manifest.tables[v.table] = manifest.tables[v.table] || {};
    manifest.tables[v.table][v.id || ""] = manifest.tables[v.table][v.id || ""] || {};
    manifest.tables[v.table][v.id || ""][v.field || "value"] = {
      source: v.source,
      translation: v.translation,
      hash: shortHash(`${v.table}\u0000${v.id}\u0000${v.field}\u0000${v.translation}`),
      qa_status: severityByKey.get(`${v.table}\u0000${v.id}\u0000${v.field}`) || "ok",
      injected: false,
      occurrences: 1,
    };
  }
  manifest.counts.tables = Object.keys(manifest.tables).length;

  // 2) injecao nativa (TextAsset XML + tabela MonoBehaviour), preservando tamanho
  const injection = { ran: false, skipped: false, reason: "" };
  let patchedFile = "";
  if (!sourceAssets) {
    injection.skipped = true;
    injection.reason = "sem .assets de origem (rode locate_text_surfaces/init_project com gameDir)";
  } else if (opts.inject === false) {
    injection.skipped = true;
    injection.reason = "inject=false";
  } else if (!values.length && !hasTables) {
    injection.skipped = true;
    injection.reason = "sem traduções estruturadas nem tabelas em 03_translated/tables";
  } else {
    const rel = meta.gameDir && path.resolve(sourceAssets).startsWith(path.resolve(meta.gameDir))
      ? path.relative(meta.gameDir, sourceAssets)
      : path.basename(sourceAssets);
    const patchRoot = path.join(buildDir, "patch");
    patchedFile = path.join(patchRoot, rel);
    fs.mkdirSync(path.dirname(patchedFile), { recursive: true });
    const backup = path.join(buildDir, "_backup_jogo_original", rel);
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    if (!fs.existsSync(backup)) fs.copyFileSync(sourceAssets, backup);
    const valuesFile = path.join(buildDir, "injection_values.json");
    fs.writeFileSync(valuesFile, JSON.stringify(values.map((v) => ({
      table: v.table, id: v.id, field: v.field, kind: v.kind, translation: v.translation,
    })), null, 1), "utf8");
    const reportPath = path.join(buildDir, "injection_report.json");
    const recordsPath = path.join(buildDir, "build_records.jsonl");
    const args = [path.join("scripts", "unity-textasset-patch.py"),
      "--src", sourceAssets, "--out", patchedFile,
      "--values", valuesFile, "--ui-lang", uiLang,
      "--report", reportPath, "--emit-records", recordsPath];
    if (hasTables) args.push("--tables-dir", tablesDir);
    const r = spawnSync(pickPython(), args, { encoding: "utf8", cwd: process.cwd(), timeout: 60 * 60 * 1000 });
    let summary = null;
    try { summary = JSON.parse(((r.stdout || "").trim().split("\n").pop() || "{}")); } catch { summary = null; }
    injection.ran = true;
    injection.exit = r.status;
    injection.report = fs.existsSync(reportPath) ? reportPath : null;
    injection.summary = summary;
    if (r.status !== 0 && !summary) {
      injection.skipped = true;
      injection.reason = `injecao falhou (exit ${r.status}): ${((r.stderr || "") + (r.stdout || "")).slice(-600)}`;
    } else {
      let report = null;
      try { report = JSON.parse(fs.readFileSync(reportPath, "utf8")); } catch { report = null; }
      for (const item of report?.injected || []) {
        const entry = manifest.tables?.[item.table]?.[String(item.id)]?.[item.field];
        if (entry) entry.injected = true;
      }
      // Registros do pacote final: base do manifesto quando nao ha jsonl estruturado.
      if (fs.existsSync(recordsPath)) {
        const lines = fs.readFileSync(recordsPath, "utf8").split(/\r?\n/).filter(Boolean);
        for (const line of lines) {
          let rec = null;
          try { rec = JSON.parse(line); } catch { continue; }
          if (!rec?.table) continue;
          manifest.tables[rec.table] = manifest.tables[rec.table] || {};
          manifest.tables[rec.table][rec.id || ""] = manifest.tables[rec.table][rec.id || ""] || {};
          const field = rec.field || "value";
          const cjk = /[\u3400-\u4dbf\u4e00-\u9fff。，、；：]/.test(String(rec.text || ""));
          const bucket = manifest.tables[rec.table][rec.id || ""];
          const prev = bucket[field];
          if (prev) {
            // Tabela XML repete o mesmo (id,campo) por nó (skill[1], skill[2]...):
            // a chave continua table/id/field e as ocorrências contam o pacote real.
            prev.occurrences = (prev.occurrences || 1) + 1;
            if (String(prev.translation ?? "") !== String(rec.text ?? "")) prev.distinct = (prev.distinct || 1) + 1;
            prev.injected = true;
          } else {
            bucket[field] = {
              translation: rec.text,
              hash: shortHash(`${rec.table}\u0000${rec.id}\u0000${field}\u0000${rec.text}`),
              qa_status: cjk ? "error" : "ok",
              injected: true,
              occurrences: 1,
            };
          }
        }
      }
      injection.overflow = (report?.textAssets?.overflow?.length || 0) + (report?.tables?.overflow?.length || 0);
      injection.missingTables = (report?.textAssets?.missingTable || []).map((m) => m.table);
    }
  }

  // 2b) rotulos serializados de cena (level*): reinjecao in-place com padding
  const scenes = [];
  const sceneTables = [...new Set(values.map((v) => String(v.table || "")))]
    .filter((t) => /^level\d+$/.test(t));
  if (sceneTables.length && meta.gameDir && opts.inject !== false) {
    const dataDir = (() => {
      try {
        const d = fs.readdirSync(meta.gameDir).find((n) => /_Data$/.test(n));
        return d ? path.join(meta.gameDir, d) : meta.gameDir;
      } catch { return meta.gameDir; }
    })();
    const knownScenes = new Map();
    for (const f of (Array.isArray(meta.textSurfaces?.files) ? meta.textSurfaces.files : [])) {
      const base = path.basename(String(f.relative || ""));
      if (/^level\d+$/.test(base)) knownScenes.set(base, path.join(meta.gameDir, String(f.relative)));
    }
    for (const table of sceneTables) {
      const src = knownScenes.get(table) || path.join(dataDir, table);
      if (!fs.existsSync(src)) {
        scenes.push({ table, ok: false, error: "arquivo da cena nao encontrado" });
        continue;
      }
      const rel = meta.gameDir && path.resolve(src).startsWith(path.resolve(meta.gameDir))
        ? path.relative(meta.gameDir, src) : path.basename(src);
      const outFile = path.join(buildDir, "patch", rel);
      const backup = path.join(buildDir, "_backup_jogo_original", rel);
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      if (!fs.existsSync(backup)) fs.copyFileSync(src, backup);
      const valuesFile = path.join(buildDir, `scene_values_${table}.json`);
      fs.writeFileSync(valuesFile, JSON.stringify(values
        .filter((v) => v.table === table)
        .map((v) => ({ id: v.id, source: v.source, translation: v.translation })), null, 1), "utf8");
      const reportPath = path.join(buildDir, `scene_report_${table}.json`);
      const recordsPath = path.join(buildDir, `scene_records_${table}.jsonl`);
      const r = spawnSync(pickPython(), [path.join("scripts", "unity-scene-labels.py"),
        "--src", src, "--out", outFile, "--table", table,
        "--values", valuesFile, "--report", reportPath, "--emit-records", recordsPath,
      ], { encoding: "utf8", cwd: process.cwd(), timeout: 30 * 60 * 1000 });
      let rep = null;
      try { rep = JSON.parse(fs.readFileSync(reportPath, "utf8")); } catch { rep = null; }
      if (!rep) {
        scenes.push({ table, ok: false, error: `scene-labels falhou (exit ${r.status}): ${((r.stderr || "") + (r.stdout || "")).slice(-300)}` });
        continue;
      }
      const touchedIds = new Set([...(rep.appliedIds || []), ...(rep.unchangedIds || [])].map((i) => String(i)));
      for (const id of touchedIds) {
        const bucket = manifest.tables?.[table]?.[id];
        if (!bucket) continue;
        for (const entry of Object.values(bucket)) entry.injected = true;
      }
      if (touchedIds.size && !injection.ran) {
        injection.ran = true;
        injection.skipped = false;
        injection.reason = "";
      }
      const overflow = (rep.overflow || []).length;
      injection.overflow = (injection.overflow || 0) + overflow;
      scenes.push({
        table, ok: rep.ok !== false, file: outFile, md5: rep.md5, bytes: rep.size,
        applied: rep.applied || 0, unchanged: rep.unchanged || 0,
        overflow, missed: (rep.missed || []).length,
        alreadyTranslated: (rep.alreadyTranslated || []).length,
        sizePreserved: rep.sizePreserved,
      });
    }
    injection.scenes = scenes;
  }

  // 3) contagem derivada do manifesto (nao do log)
  let injected = 0, records = 0;
  for (const ids of Object.values(manifest.tables)) {
    for (const fields of Object.values(ids)) {
      for (const metaEntry of Object.values(fields)) {
        const n = metaEntry.occurrences || 1;
        records += n;
        if (metaEntry.injected) injected += n;
      }
    }
  }
  manifest.counts = { values: values.length, records, injected, tables: Object.keys(manifest.tables).length };
  manifest.injection = { ran: injection.ran, skipped: injection.skipped, reason: injection.reason, overflow: injection.overflow || 0, missingTables: injection.missingTables || [], scenes };
  if (injection.overflow > 0) {
    logEvent(ctx.slug, {
      stage: "06_build", severity: "error", code: CODES.INJECT_SIZE_MISMATCH,
      target: { file: patchedFile || "" },
      message: `${injection.overflow} string(s) maior(es) que o slot original — o .assets preserva o tamanho e essas ficariam truncadas.`,
      suggested_action: "Encurtar a tradução (translate_texts) ou promover um normalizer_patch para o padrão problemático.",
    });
  } else if (injection.ran) {
    // Build sem overflow fecha o erro de slot de um build anterior: sem isso o
    // erro fica aberto para sempre e o gate de release (`build_nsis_installer`)
    // exigiria `force: true` mesmo com o pacote atual limpo.
    logEvent(ctx.slug, {
      stage: "06_build", severity: "info", code: CODES.INJECT_SIZE_MISMATCH,
      target: { file: patchedFile || "" },
      message: `nenhuma string maior que o slot no build atual (${injected} registro(s) injetado(s) inteiro(s)) — erro de overflow anterior fechado.`,
      auto_fixed: true,
    });
  }
  fs.writeFileSync(path.join(buildDir, "build_manifest.json"), JSON.stringify(manifest, null, 1), "utf8");

  // 4) LEIA-ME + MD5
  const md5 = patchedFile && fs.existsSync(patchedFile) ? md5File(patchedFile) : null;
  const relGame = meta.gameDir && patchedFile ? path.relative(meta.gameDir, sourceAssets) : path.basename(patchedFile || "");
  const leia = [
    `# ${meta.name || ctx.slug} — Patch PT-BR`,
    "",
    `Gerado em ${manifest.builtAt} por AutoLocalize-MCP.`,
    "",
    "## Como instalar",
    "1. Feche o jogo.",
    `2. Copie o conteúdo de \`patch/\` sobre a pasta do jogo (\`${meta.gameDir || "<pasta do jogo>"}\`), confirmando a substituição.`,
    `3. Os arquivos originais estão em \`_backup_jogo_original/\` (mesma estrutura). Para voltar atrás, copie o backup de volta.`,
    "",
    "## O que foi empacotado",
    `- Tabelas: ${manifest.counts.tables}`,
    `- Registros no manifesto: ${records} (${injected} injetados)`,
    `- Arquivo patchado: \`${relGame}\`${md5 ? ` — MD5 \`${md5}\`` : ""}`,
    ...scenes.filter((s) => s.ok).map((s) => `- Cena com rótulos/dicas traduzidos: \`${path.relative(path.join(buildDir, "patch"), s.file)}\` (${s.applied} aplicado(s), ${s.unchanged} já igual(is), overflow ${s.overflow})`),
    injection.skipped ? `- ATENÇÃO: injeção não rodou (${injection.reason}).` : "",
    md5 ? "" : "- ATENÇÃO: arquivo patchado ausente; o pacote contém apenas o manifesto.",
    "",
    "## Créditos",
    `- Tradução e Revisão: ${creditos.translator}`,
    ...creditos.tools.map((t) => `- ${t.name} — ${t.author}${t.role ? ` (${t.role})` : ""}`),
    "",
    "## Observações",
    "- Escolha o idioma English no jogo: o slot EN recebeu o PT-BR.",
    "- Não renomeie as pastas: o jogo procura os .assets pelo caminho original.",
    "",
  ].filter(Boolean).join("\n");
  fs.writeFileSync(path.join(buildDir, "LEIA-ME_PTBR.txt"), leia, "utf8");

  // 5) zip da árvore pronta para o jogo
  const fmt = opts.format === "auto" || !opts.format ? "zip" : opts.format;
  let out = opts.out || "";
  if (!out && fmt === "zip") out = path.join(buildDir, `${ctx.slug || "patch"}_PTBR_patch.zip`);
  if (!out && fmt === "pak") out = path.join(buildDir, "mod_pt.pak");
  const srcDir = path.join(buildDir, "patch");
  const patchHasFiles = fs.existsSync(srcDir) && fs.readdirSync(srcDir).length > 0;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (fmt === "zip" && patchHasFiles) {
    const r = process.platform === "win32"
      ? run("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${srcDir}\\*' -DestinationPath '${out}' -Force`], { timeout: 60 * 60 * 1000 })
      : run("bash", ["-c", `cd '${srcDir}' && zip -r '${out}' .`], { timeout: 60 * 60 * 1000 });
    if (!r.ok) throw new Error(`Falha ao gerar zip: ${r.stderr || r.stdout}`);
  } else if (!patchHasFiles) {
    out = "";
    injection.reason = injection.reason || "árvore do jogo vazia: nada foi injetado";
  }
  const outMd5 = out && fs.existsSync(out) ? md5File(out) : null;
  manifest.counts.artifactBytes = out && fs.existsSync(out) ? fs.statSync(out).size : 0;
  manifest.counts.artifactMd5 = outMd5;
  fs.writeFileSync(path.join(buildDir, "build_manifest.json"), JSON.stringify(manifest, null, 1), "utf8");
  if (!ctx.legacy) {
    touchProject(ctx.slug);
    logEvent(ctx.slug, {
      stage: "06_build",
      severity: injected === 0 && records > 0 ? "warning" : "info",
      code: injected === 0 && records > 0 ? "W_BUILD_EMPTY" : "I_BUILD_PACKAGED",
      target: { file: patchedFile || "" },
      message: `${injected}/${records} registro(s) em ${manifest.counts.tables} tabela(s)${scenes.length ? ` · ${scenes.length} cena(s) com rótulos` : ""} · injeção ${injection.skipped ? `pulada (${injection.reason})` : "ok"} · overflow ${injection.overflow || 0}`,
      auto_fixed: injected > 0,
      suggested_action: injection.skipped ? "Rodar locate_text_surfaces/com build com o jogo instalado para injetar de verdade." : "validate_patch (auditoria pós-build) + smoke_test_game",
    });
    writeProjectStatus(ctx.slug);
  }
  return {
    ok: injected > 0 || values.length === 0 ? true : false,
    out, outMd5, project: ctx.slug,
    manifestPath: path.join(buildDir, "build_manifest.json"),
    patchedFile: patchedFile || null, md5, backup: path.join(buildDir, "_backup_jogo_original"), leiaMe: path.join(buildDir, "LEIA-ME_PTBR.txt"),
    scenes,
    counts: manifest.counts,
    injection: manifest.injection,
    message: injected === 0
      ? `Manifesto gerado, mas nada foi injetado (${manifest.injection?.reason || "sem árvore do jogo"}). Rode locate_text_surfaces/inject com o jogo instalado.`
      : out
        ? `Pacote ${path.basename(out)} gerado: ${injected}/${records} registro(s) injetado(s) em ${manifest.counts.tables} tabela(s).`
        : `Árvore do jogo pronta em 06_build/patch: ${injected}/${records} registro(s) injetado(s) em ${manifest.counts.tables} tabela(s).`,
  };
}

/**
 * Patch de offsets: só o que muda de verdade (rótulos de cena com offset +
 * trechos alterados do resources.assets) vira manifesto de ~1 MB, em vez de
 * distribuir os ~6,4 GB de cenas inteiras. Requer o build já feito.
 */
export function toolBuildOffsetPatch(projectSlug, opts = {}) {
  const dllExtraReports = [];
  const dllMetadataReports = [];
  const dryRun = opts.dryRun === true;
  const ctx = projectContext(projectSlug ?? opts.project);
  const meta = projectMeta(ctx);
  const buildDir = ctx.dirs.build;
  if (!fs.existsSync(buildDir)) throw new Error(`Sem 06_build para ${ctx.slug}: rode build_translation_patch antes.`);
  const dataDir = (() => {
    try { return fs.readdirSync(meta.gameDir).find((n) => /_Data$/.test(n)) || "BloodySpell_Data"; } catch { return "BloodySpell_Data"; }
  })();
  const origAssets = opts.assetsOrig || path.join(buildDir, "_backup_jogo_original", dataDir, "resources.assets");
  const patchedAssets = opts.assetsPatched || path.join(buildDir, "patch", dataDir, "resources.assets");
  const outDir = path.join(buildDir, "offset_patch");
  const manifestPreview = path.join(outDir, "patch_offsets.jsonl");
  const preflightReport = preflight("build_offset_patch", [
    check("projeto", true, ctx.legacy ? "modo legado (temp/workspace)" : ctx.slug),
    check("06_build presente", true, buildDir),
    check("assets original (backup)", fs.existsSync(origAssets), origAssets),
    check("assets patchado", fs.existsSync(patchedAssets), patchedAssets),
    check("saída planejada", true, manifestPreview),
  ]);
  if (dryRun) {
    const tableAudit = auditTableSync(path.join(ctx.dirs.translated, "tables"), ctx.dirs.translationMemory);
    const diverged = tableAudit.skipped ? 0 : tableAudit.diverged.length;
    return {
      ok: preflightReport.ok && diverged === 0, dryRun: true, slug: ctx.slug, preflight: preflightReport,
      planned: { outDir, manifest: manifestPreview, origAssets, patchedAssets, dataDir, tableSyncDiverged: diverged },
      message: `dry-run: pré-voo ${preflightReport.ok ? "ok" : "com pendências"}; patch de offsets seria gerado em ${manifestPreview}; nada foi escrito.`
        + (diverged ? ` Atenção: ${diverged} divergência(s) memória x tabela XML.` : ""),
      nextReminder: "Rode sem dryRun para gerar o patch de offsets; depois validate_patch(projectSlug, syncManifest: false).",
    };
  }
  if (!ctx.legacy) registerStageTools(ctx.slug, "06_build");
  const creditosOffsets = ctx.legacy ? { translator: "", tools: [] } : readCredits(ctx.slug);
  fs.mkdirSync(outDir, { recursive: true });
  // Antes de empacotar (v0.28.0): memória e tabela XML têm de contar a mesma
  // história — o build injeta o XML inteiro, nunca o texto que só vive na memória.
  const tableAudit = auditTableSync(path.join(ctx.dirs.translated, "tables"), ctx.dirs.translationMemory);
  if (!tableAudit.skipped) {
    fs.writeFileSync(path.join(outDir, "table_sync_report.json"), JSON.stringify(tableAudit, null, 1), "utf8");
    if (tableAudit.diverged.length) {
      logEvent(ctx.slug, {
        stage: "06_build", severity: "warning", code: CODES.TABLE_SYNC_DIVERGENCE,
        target: { file: path.join(ctx.dirs.translated, "tables") },
        message: `${tableAudit.diverged.length} de ${tableAudit.checked} registro(s) do XML divergem da memória aprovada — o pacote levaria texto pré-revisão.`,
        suggested_action: "Retraduzir/reexecutar translate_texts (writeTables) antes do build, ou corrigir a tabela XML.",
      });
    }
  }
  const manifestPath = path.join(outDir, "patch_offsets.jsonl");
  const reportPath = path.join(outDir, "patch_offsets_report.json");
  const args = [path.join(PROJECT_ROOT, "scripts", "unity-offset-patch.py"), "emit",
    "--project", ctx.dirs.baseDir, "--out", manifestPath, "--report", reportPath, "--rel", dataDir];
  // Rótulos serializados de cena (level*): o emit só faz diff da árvore, então a
  // injeção acontece aqui — e o slot é re-derivado do texto de origem a cada build
  // (`--all-matches`), nunca do offset salvo no jsonl (que envelhece).
  const sceneLabels = [];
  const sceneDialogs = [];
  const assetsLabels = [];
  const conflitos = [];
  let idsSynced = [];
  let assetsManifestSynced = 0;
  let uiTextures = [];
  let uiWidth = null;
  const hasAssets = fs.existsSync(origAssets) && fs.existsSync(patchedAssets);
  if (hasAssets) args.push("--assets-orig", origAssets, "--assets-patched", patchedAssets);
  // Diff direto contra a arvore empacotada: garante resultado byte-exato.
  const patchTree = path.join(ctx.dirs.baseDir, "06_build", "patch");
  const backupTree = path.join(ctx.dirs.baseDir, "06_build", "_backup_jogo_original");
  const origTree = fs.existsSync(backupTree) ? backupTree : meta.gameDir;
  if (hasAssets && origTree && fs.existsSync(patchTree)) {
    // Fontes SEMPRE a partir do pristino (v0.27.2): o `patch_font` roda numa
    // cópia do resources.assets do `_backup_jogo_original` e o resultado é a
    // BASE do arquivo do build — nunca em cima do .assets já patchado. O patch
    // tree sobrevive entre builds e reinjetava os mesmos acentos, dobrando o
    // atlas (2048x2048 -> 2048x4096, imagem original nas duas metades) e
    // deixando invisível todo texto daquelas fontes (painel do Modo Foto em
    // branco). Também não se reescreve Font/Texture2D dentro do mesmo
    // SerializedFile: o typetree do UnityPy lê do buffer do arquivo, então
    // `set_raw_data` não aparece na leitura seguinte.
    const fontOutDir = path.join(buildDir, "font_out");
    const resSForFont = fs.existsSync(origAssets + ".resS")
      ? origAssets + ".resS"
      : (meta.gameDir ? path.join(meta.gameDir, dataDir, "resources.assets.resS") : "");
    if (opts.font !== false && fs.existsSync(origAssets) && resSForFont && fs.existsSync(resSForFont)) {
      const fontSrcDir = path.join(buildDir, "font_src");
      const baseFile = path.join(fontSrcDir, path.basename(origAssets));
      fs.mkdirSync(fontSrcDir, { recursive: true });
      if (!fs.existsSync(baseFile) || fs.statSync(baseFile).size !== fs.statSync(origAssets).size) {
        fs.copyFileSync(origAssets, baseFile);
      }
      if (!fs.existsSync(baseFile + ".resS")) fs.copyFileSync(resSForFont, baseFile + ".resS");
      const fontJson = path.join(outDir, "font_report.json");
      const fontArgs = [path.join(PROJECT_ROOT, "scripts", "unity-patch-font.py"),
        "--project-slug", ctx.slug, "--game-dir", origTree, "--assets", baseFile,
        "--out-dir", fontOutDir, "--apply", "--json", fontJson, "--quiet"];
      if (meta.fontRebuildAccents === true) fontArgs.push("--rebuild-accents");
      const font = spawnSync(pickPython(), fontArgs,
      { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
      const fontOut = path.join(fontOutDir, path.basename(origAssets));
      // O .resS acompanha a cópia só para leitura do atlas (3,8 GB): o resultado
      // fica inline, então o companheiro e os .bak saem antes de seguir.
      for (const ext of [".resS", ".bak", ".resS.bak"]) fs.rmSync(fontOut + ext, { force: true });
      if (font.status !== 0 || !fs.existsSync(fontOut)) {
        const detail = ((font.stderr || "") + (font.stdout || "")).slice(-400);
        throw new Error(`patch de fonte falhou (exit ${font.status}): ${detail}`);
      }
      // A base já tem fonte pristina + glifos; os TextAssets/tabela traduzidos
      // voltam por cima dela, com o mesmo insumo do build_translation_patch.
      const valuesFile = path.join(buildDir, "injection_values.json");
      const tablesDir = path.join(ctx.dirs.baseDir, "03_translated", "tables");
      const hasTablesDir = fs.existsSync(tablesDir) && fs.readdirSync(tablesDir).some((f) => f.endsWith(".xml"));
      fs.mkdirSync(path.dirname(patchedAssets), { recursive: true });
      if (fs.existsSync(valuesFile)) {
        // Só TextAsset entram aqui: a tabela de UI (UITable) tem etapa própria
        // logo abaixo (`unity-l10n-table.py`), e reaplicá-la sobre a base
        // pristina reabria o overflow de slot que a tabela do projeto resolve.
        const reinjectValues = path.join(buildDir, "reinject_values.json");
        try {
          const todas = JSON.parse(fs.readFileSync(valuesFile, "utf8"));
          const soTextos = (Array.isArray(todas) ? todas : []).filter((v) => String(v.table || "") !== "UITable");
          fs.writeFileSync(reinjectValues, JSON.stringify(soTextos, null, 1), "utf8");
        } catch {
          fs.copyFileSync(valuesFile, reinjectValues);
        }
        const reArgs = [path.join(PROJECT_ROOT, "scripts", "unity-textasset-patch.py"),
          "--src", fontOut, "--out", patchedAssets, "--values", reinjectValues,
          "--ui-lang", String(meta.uiLang || "en"),
          "--report", path.join(outDir, "reinject_report.json"),
          "--emit-records", path.join(buildDir, "build_records.jsonl")];
        if (hasTablesDir) reArgs.push("--tables-dir", tablesDir);
        const re = spawnSync(pickPython(), reArgs,
        { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
        if (re.status !== 0) {
          const detail = ((re.stderr || "") + (re.stdout || "")).slice(-400);
          throw new Error(`reinjecao de texto sobre a base pristina falhou (exit ${re.status}): ${detail}`);
        }
      } else {
        fs.copyFileSync(fontOut, patchedAssets);
      }
    }
    // Menu/opções/minigames vêm de uma tabela zh/en/ja no próprio .assets: sem
    // esta etapa o jogo em inglês continua em inglês mesmo com tudo traduzido.
    const uiMap = path.join(ctx.dirs.baseDir, "05_review", "ui_table_pt.json");
    if (fs.existsSync(uiMap) && fs.existsSync(patchedAssets)) {
      const ui = spawnSync(pickPython(), [path.join(PROJECT_ROOT, "scripts", "unity-l10n-table.py"),
        "apply", "--assets", patchedAssets, "--map", uiMap, "--column", "1"],
      { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 10 * 60 * 1000 });
      if (ui.status !== 0) throw new Error(`tabela de UI falhou (exit ${ui.status}): ${((ui.stderr || "") + (ui.stdout || "")).slice(-400)}`);
      // Largura das chaves da tabela: o rótulo é desenhado numa caixa fixa do
      // prefab, então PT mais largo que o original aparece cortado na tela
      // (`Teclado` saindo `Tecado`). O relatório fica ao lado do patch de offsets,
      // vira erro aberto (o gate do instalador recusa) e a auditoria reprova;
      // `opts.uiWidth.fail` transforma em falha dura do próprio build.
      const uiWidthFile = path.join(outDir, "ui_width_report.json");
      const limitesLargura = opts.uiWidth || {};
      // Orçamento medido por chave (`05_review/ui_width_allow.json`): rótulo cujo
      // original en é mais curto que a caixa real do menu (ex.: `Hard` → `Difícil`
      // na lista de dificuldade) não tem o original como régua. Só essas chaves
      // mudam de orçamento; as demais seguem contra o original.
      const uiAllowFile = path.join(ctx.dirs.baseDir, "05_review", "ui_width_allow.json");
      const scanArgs = [path.join(PROJECT_ROOT, "scripts", "unity-ui-width-scan.py"),
        "--orig", origAssets, "--build", patchedAssets, "--column", "1",
        "--max-ratio", String(limitesLargura.maxRatio ?? 1.6),
        "--max-delta", String(limitesLargura.maxDelta ?? 3),
        "--json", uiWidthFile, "--no-fail"];
      if (fs.existsSync(uiAllowFile)) scanArgs.push("--allow", uiAllowFile);
      const scan = spawnSync(pickPython(), scanArgs,
      { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 10 * 60 * 1000 });
      try { uiWidth = JSON.parse(fs.readFileSync(uiWidthFile, "utf8")); } catch { uiWidth = null; }
      if (!uiWidth) throw new Error(`scanner de largura da tabela de UI falhou (exit ${scan.status}): ${((scan.stderr || "") + (scan.stdout || "")).slice(-400)}`);
      if (uiWidth.ok === false) {
        const piores = (uiWidth.worst || []).slice(0, 3)
          .map((v) => `${v.key} '${v.source}'->'${v.target}' (${v.columns_source}->${v.columns_target} col)`).join("; ");
        const msg = `tabela de UI: ${uiWidth.violations} chave(s) mais larga(s) que o original (${piores})`;
        logEvent(ctx.slug, {
          stage: "06_build", severity: "error", code: CODES.UI_TABLE_WIDTH,
          target: { file: "resources.assets" }, message: msg, auto_fixed: false,
          suggested_action: "encurte o valor em 05_review/ui_table_pt.json (o slot do prefab nao cresce) e rode build_offset_patch de novo",
        });
        if (limitesLargura.fail === true) throw new Error(msg);
      }
    }
    // Literais C# do assembly: as dicas de carregamento, o popup de sincroniza-
    // ção e os atalhos do tutorial (' Next / ' End) estão em UTF-16 no heap #US
    // do Assembly-CSharp.dll, fora de TextAsset/tabela/rótulo de cena.
    const dllMap = path.join(ctx.dirs.baseDir, "05_review", "dll_strings_pt.json");
    const dllRel = path.join(dataDir, "Managed", "Assembly-CSharp.dll");
    let dllApplied = 0;
    if (fs.existsSync(dllMap) && meta.gameDir) {
      const pristineDll = path.join(backupTree, dllRel);
      const targetDll = path.join(patchTree, dllRel);
      if (!fs.existsSync(pristineDll)) {
        const fromGame = path.join(meta.gameDir, dllRel);
        if (fs.existsSync(fromGame)) {
          fs.mkdirSync(path.dirname(pristineDll), { recursive: true });
          fs.copyFileSync(fromGame, pristineDll);
        }
      }
      if (fs.existsSync(pristineDll)) {
        fs.mkdirSync(path.dirname(targetDll), { recursive: true });
        fs.copyFileSync(pristineDll, targetDll);
        const dllJson = path.join(outDir, "dll_report.json");
        const dll = spawnSync(pickPython(), [path.join(PROJECT_ROOT, "scripts", "unity-dll-strings.py"),
          "apply", "--dll", pristineDll, "--out", targetDll, "--map", dllMap],
        { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 5 * 60 * 1000 });
        if (dll.status !== 0) throw new Error(`literais do DLL falharam (exit ${dll.status}): ${((dll.stdout || "") + (dll.stderr || "")).slice(-400)}`);
        try {
          const parsed = JSON.parse((dll.stdout || "").trim().split("\n").pop());
          fs.writeFileSync(dllJson, JSON.stringify(parsed, null, 1), "utf8");
          dllApplied = parsed.applied || 0;
        } catch { dllApplied = 0; }
      }
    }
    // DLLs extras (`project.json -> dllExtra`): o editor da Oficina roda
    // GameServer_Data/Assembly-CSharp.dll, que tem os próprios literais. Mesmo
    // tratamento do assembly principal, com mapa próprio; o `.pat` de VPatch só
    // inclui o arquivo se ele realmente mudar.
    const dllExtraMap = path.join(ctx.dirs.baseDir, "05_review", "dll_strings_extra_pt.json");
    const dllExtras = Array.isArray(meta.dllExtra) ? meta.dllExtra.filter(Boolean) : [];
    if (dllExtras.length && fs.existsSync(dllExtraMap)) {
      for (const rel of dllExtras) {
        const relDll = String(rel).replace(/\//g, path.sep);
        const pristineExtra = path.join(backupTree, relDll);
        const targetExtra = path.join(patchTree, relDll);
        if (!fs.existsSync(pristineExtra) && meta.gameDir) {
          const fromGame = path.join(meta.gameDir, relDll);
          if (fs.existsSync(fromGame)) {
            fs.mkdirSync(path.dirname(pristineExtra), { recursive: true });
            fs.copyFileSync(fromGame, pristineExtra);
          }
        }
        if (!fs.existsSync(pristineExtra)) continue;
        fs.mkdirSync(path.dirname(targetExtra), { recursive: true });
        fs.copyFileSync(pristineExtra, targetExtra);
        const run = spawnSync(pickPython(), [path.join(PROJECT_ROOT, "scripts", "unity-dll-strings.py"),
          "apply", "--dll", pristineExtra, "--out", targetExtra, "--map", dllExtraMap],
        { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 5 * 60 * 1000 });
        if (run.status !== 0) {
          throw new Error(`literais do DLL extra ${rel} falharam (exit ${run.status}): ${((run.stdout || "") + (run.stderr || "")).slice(-400)}`);
        }
        let parsed = {};
        try { parsed = JSON.parse((run.stdout || "").trim().split("\n").pop()); } catch { parsed = {}; }
        dllExtraReports.push({
          file: String(rel).replace(/\\/g, "/"),
          applied: parsed.applied || 0,
          relocated: (parsed.relocated || []).length,
          missing: parsed.missing || [],
          tooLong: parsed.tooLong || [],
          bytes: parsed.bytesAfter || 0,
        });
      }
    }
    // Nomes de enum do METADADO (heap #Strings): a UI chama ToString() em
    // `InputControlType` e o rótulo sai em inglês mesmo com todo o #US traduzido
    // ("Ataque leve: LeftButton (tecla Action3)"). `project.json -> dllMetadata`
    // lista os assemblies e `05_review/dll_metadata_pt.json` traz os renomes,
    // sempre do MESMO tamanho em bytes (a heap é referenciada por offset). A
    // etapa parte do pristino do backup, então rebuild limpo não volta ao inglês.
    const dllMetaMap = path.join(ctx.dirs.baseDir, "05_review", "dll_metadata_pt.json");
    const dllMetadata = Array.isArray(meta.dllMetadata) ? meta.dllMetadata.filter(Boolean) : [];
    if (dllMetadata.length && fs.existsSync(dllMetaMap)) {
      for (const rel of dllMetadata) {
        const relMeta = String(rel).replace(/\//g, path.sep);
        const pristineMeta = path.join(backupTree, relMeta);
        const targetMeta = path.join(patchTree, relMeta);
        if (!fs.existsSync(pristineMeta) && meta.gameDir) {
          const fromGame = path.join(meta.gameDir, relMeta);
          if (fs.existsSync(fromGame)) {
            fs.mkdirSync(path.dirname(pristineMeta), { recursive: true });
            fs.copyFileSync(fromGame, pristineMeta);
          }
        }
        if (!fs.existsSync(pristineMeta)) continue;
        fs.mkdirSync(path.dirname(targetMeta), { recursive: true });
        const metaJson = path.join(outDir, `dll_metadata_${path.basename(relMeta)}.json`);
        const run = spawnSync(pickPython(), [path.join(PROJECT_ROOT, "scripts", "unity-dll-metadata.py"),
          "apply", "--dll", pristineMeta, "--out", targetMeta, "--map", dllMetaMap,
          "--rel", String(rel).replace(/\\/g, "/"), "--json", metaJson],
        { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 5 * 60 * 1000 });
        if (run.status !== 0) {
          throw new Error(`metadado do DLL ${rel} falhou (exit ${run.status}): ${((run.stdout || "") + (run.stderr || "")).slice(-400)}`);
        }
        let parsed = {};
        try { parsed = JSON.parse((run.stdout || "").trim().split("\n").pop()); } catch { parsed = {}; }
        dllMetadataReports.push({
          file: String(rel).replace(/\\/g, "/"),
          applied: parsed.applied || 0,
          unchanged: parsed.unchanged || 0,
          renames: (parsed.renames || []).map((r) => `${r.old}->${r.new}`),
          bytes: parsed.bytesAfter || 0,
        });
        if (parsed.applied) {
          logEvent(ctx.slug, {
            stage: "06_build", severity: "info", code: CODES.DLL_METADATA,
            target: { file: String(rel).replace(/\\/g, "/") },
            message: `${parsed.applied} nome(s) de enum do metadado em PT: `
              + (parsed.renames || []).map((r) => `${r.old}->${r.new}`).join(", "),
            auto_fixed: true,
          });
        }
      }
    }
    // Fontes: o atlas bitmap não cobre â/ã/ç/ô/õ e os acentos existentes usam a
    // célula CJK ("Essê ncia"). O patch injeta os glifos e realinha as métricas;
    // como o atlas passa a ser inline, o resources.assets cresce e vai inteiro
    // no pacote (replace_file), em vez de virar um diff de centenas de MB.
    const resRel = path.join(dataDir, "resources.assets");
    const resPatched = path.join(patchTree, resRel);
    const resOrig = path.join(origTree, resRel);
    // O backup não guarda o .resS (3,8 GB): o atlas vem da instalação do jogo,
    // que neste ponto ainda é a pristina.
    const resS = fs.existsSync(resOrig + ".resS")
      ? resOrig + ".resS"
      : (meta.gameDir ? path.join(meta.gameDir, resRel + ".resS") : "");
    // A injeção de glifos acontece no topo do build, sobre a cópia pristina
    // (`06_build/font_src` -> `06_build/font_out`), e o resultado vira a base do
    // arquivo; aqui só se referencia o caminho para o resto do pipeline.
    if (fs.existsSync(resPatched + ".resS")) fs.rmSync(resPatched + ".resS", { force: true });
    // Texto que está DENTRO de imagem não tem string para traduzir: prompts
    // "Hold down [E] to pick up", "[Q] End", "to sell/revive" são texturas.
    // `04_textures/ui/<NomeDaTexture2D>.png` substitui a textura no build com a
    // mesma resolução e o ícone da tecla preservado.
    const uiTexDir = path.join(ctx.dirs.baseDir, "04_textures", "ui");
    if (fs.existsSync(uiTexDir) && fs.existsSync(resPatched) && opts.font !== false) {
      const texJson = path.join(outDir, "ui_texture_report.json");
      const texArgs = [path.join(PROJECT_ROOT, "scripts", "unity-texture-override.py"),
        "--assets", resPatched, "--dir", uiTexDir, "--apply", "--json", texJson];
      const texRun = spawnSync(pickPython(), texArgs,
        { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 20 * 60 * 1000 });
      for (const ext of [".bak"]) fs.rmSync(resPatched + ext, { force: true });
      if (texRun.status !== 0) {
        const detail = ((texRun.stderr || "") + (texRun.stdout || "")).slice(-400);
        throw new Error(`override de textura falhou (exit ${texRun.status}): ${detail}`);
      }
      try {
        const parsed = JSON.parse(fs.readFileSync(texJson, "utf8"));
        uiTextures = (parsed.applied || []).map((t) => t.name);
      } catch {
        uiTextures = [];
      }
    }
    // A tabela de UI cresce (tradução maior que o original) e a fonte injeta
    // atlas inline: os offsets do .assets andam, então ele sempre viaja inteiro
    // (`replace_file`) — um diff por trecho não representaria a mudança.
    if (fs.existsSync(resPatched)) args.push("--full-file", resRel.split(path.sep).join("/"));
    // Nem toda fonte do jogo mora no resources.assets: sharedassets1/2 carregam
    // Font bitmap usadas nos menus e na tela de carregamento (LUBIANJIANTI_big26,
    // `load`) e sofrem o mesmo defeito de célula CJK (á com avanço 26 vs 14, ã
    // inexistente). project.json: `fontExtraAssets` lista esses arquivos.
    const extraFontFiles = [];
    const extraFontAssets = Array.isArray(meta.fontExtraAssets) ? meta.fontExtraAssets : [];
    for (const nome of extraFontAssets) {
      const rel = path.join(dataDir, String(nome));
      const patchedFile = path.join(patchTree, rel);
      const origFile = path.join(origTree, rel);
      const gameFile = meta.gameDir ? path.join(meta.gameDir, rel) : "";
      if (!fs.existsSync(origFile) && gameFile && fs.existsSync(gameFile)) {
        fs.mkdirSync(path.dirname(origFile), { recursive: true });
        fs.copyFileSync(gameFile, origFile);
      }
      if (!fs.existsSync(origFile)) continue;
      fs.mkdirSync(path.dirname(patchedFile), { recursive: true });
      // Cada build parte do backup: patchear o arquivo já patchado reinjetava os
      // acentos e dobrava o atlas, o mesmo defeito do resources.assets.
      fs.copyFileSync(origFile, patchedFile);
      fs.rmSync(patchedFile + ".resS", { force: true });
      const sideS = fs.existsSync(origFile + ".resS") ? origFile + ".resS"
        : (gameFile && fs.existsSync(gameFile + ".resS") ? gameFile + ".resS" : "");
      const copiedS = sideS && !fs.existsSync(patchedFile + ".resS");
      if (copiedS) fs.copyFileSync(sideS, patchedFile + ".resS");
      const extraArgs = [path.join(PROJECT_ROOT, "scripts", "unity-patch-font.py"),
        "--assets", patchedFile, "--out-dir", path.dirname(patchedFile), "--apply", "--quiet"];
      if (meta.fontRebuildAccents === true) extraArgs.push("--rebuild-accents");
      // fontDonors: doador por arquivo extra (project.json, caminho relativo a
      // projects/<slug>/). Um TTF do próprio jogo deixa o glifo mesclado com o
      // estilo certo — Arial dentro de um menu caligráfico fica evidente — e
      // evita trocar o doador dos .assets de fonte bitmap. O resources.assets
      // continua com o doador padrão.
      const donorRel = (meta.fontDonors || {})[String(nome)] || "";
      if (donorRel) {
        const donorAbs = path.isAbsolute(donorRel)
          ? donorRel
          : path.join(PROJECT_ROOT, "projects", ctx.slug, donorRel);
        if (fs.existsSync(donorAbs)) extraArgs.push("--donor-font", donorAbs);
      }
      const extraRun = spawnSync(pickPython(), extraArgs,
      { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
      if (copiedS) fs.rmSync(patchedFile + ".resS", { force: true });
      for (const ext of [".bak", ".resS.bak"]) fs.rmSync(patchedFile + ext, { force: true });
      if (extraRun.status !== 0) {
        const detail = ((extraRun.stderr || "") + (extraRun.stdout || "")).slice(-300);
        throw new Error(`patch de fonte falhou em ${rel} (exit ${extraRun.status}): ${detail}`);
      }
      args.push("--full-file", rel.split(path.sep).join("/"));
      extraFontFiles.push(String(nome));
    }
    // Tela que é imagem inteira (créditos, por exemplo) mora fora do
    // resources.assets: `textureExtraAssets` lista os .assets varridos por
    // `04_textures/ui/<NomeDaTexture2D>.png` **depois** do patch de fonte (a
    // fonte inline muda o arquivo; sobrescrever antes perderia a troca).
    const extraTexAssets = Array.isArray(meta.textureExtraAssets) ? meta.textureExtraAssets : [];
    for (const nome of extraTexAssets) {
      const rel = path.join(dataDir, String(nome));
      const patchedFile = path.join(patchTree, rel);
      if (!fs.existsSync(patchedFile) || !fs.existsSync(uiTexDir)) continue;
      const texJson = path.join(outDir, `ui_texture_report_${String(nome).replace(/\.assets$/, "")}.json`);
      const texArgs = [path.join(PROJECT_ROOT, "scripts", "unity-texture-override.py"),
        "--assets", patchedFile, "--dir", uiTexDir, "--apply", "--json", texJson];
      const texRun = spawnSync(pickPython(), texArgs,
        { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 20 * 60 * 1000 });
      for (const ext of [".bak"]) fs.rmSync(patchedFile + ext, { force: true });
      if (texRun.status !== 0) {
        const detail = ((texRun.stderr || "") + (texRun.stdout || "")).slice(-300);
        throw new Error(`override de textura falhou em ${rel} (exit ${texRun.status}): ${detail}`);
      }
      let aplicadas = [];
      try {
        aplicadas = JSON.parse(fs.readFileSync(texJson, "utf8")).applied || [];
      } catch { aplicadas = []; }
      if (!aplicadas.length) continue;
      uiTextures.push(...aplicadas.map((t) => `${t.name} (${String(nome)})`));
      // o mesmo .assets pode já ter entrado como full-file pelo patch de fonte
      if (!extraFontFiles.includes(String(nome))) args.push("--full-file", rel.split(path.sep).join("/"));
    }
    // Rótulos UILabel de PREFAB dentro dos .assets (kind=assets-ui): mesmo layout
    // `u32 + UTF-8` dos rótulos de cena, mas fora dos `level*`. Ficavam
    // `injected: false` no manifesto (106 no Bloody Spell, Modo Foto) e a auditoria
    // os reportava como pendência. A injeção roda depois do patch de fonte e das
    // texturas extras: esses passos reescrevem o `.assets` inteiro e apagavam os
    // rótulos já injetados em `sharedassets0.assets` (fontExtraAssets). O `id` do
    // jsonl (offset da extração) pode envelhecer; o injetor cai para a busca pelo
    // texto de origem no arquivo final do build.
    const idsPorAssets = new Map();
    const porTabelaAsset = new Map();
    {
      const dir = path.join(ctx.dirs.baseDir, "03_translated");
      if (fs.existsSync(dir)) {
        for (const nome of fs.readdirSync(dir).sort()) {
          if (!nome.endsWith(".jsonl") || nome === "qa_history.jsonl") continue;
          const linhas = fs.readFileSync(path.join(dir, nome), "utf8").split(/\r?\n/).filter(Boolean);
          for (const linha of linhas) {
            let rec = null;
            try { rec = JSON.parse(linha); } catch { continue; }
            const tabela = String(rec?.table ?? "");
            if (!/\.assets$/.test(tabela)) continue;
            if (rec.source == null || rec.translation == null || rec.id == null) continue;
            if (String(rec.translation) === String(rec.source)) continue;
            const mapa = porTabelaAsset.get(tabela) || new Map();
            porTabelaAsset.set(tabela, mapa);
            const chave = String(rec.id);
            const anterior = mapa.get(chave);
            if (!anterior) {
              mapa.set(chave, { id: rec.id, source: rec.source, translation: rec.translation, origin: nome });
            } else if (String(anterior.translation) !== String(rec.translation)) {
              conflitos.push({ table: tabela, source: String(rec.source).slice(0, 80),
                kept: String(anterior.translation).slice(0, 80), keptFrom: anterior.origin,
                ignored: String(rec.translation).slice(0, 80), ignoredFrom: nome });
            }
          }
        }
      }
    }
    for (const [tabela, mapa] of [...porTabelaAsset.entries()].sort()) {
      const rel = path.join(dataDir, tabela);
      const alvo = path.join(patchTree, rel);
      // Rótulo de prefab num `.assets` que não é gerado pelas etapas de fonte/
      // textura/textos deste build (ex.: `sharedassets24.assets`): ele entra no
      // backup e na árvore do build, e cada build parte do pristino do backup.
      // Só aceita o candidato (backup ou jogo) que ainda tem o texto de origem de
      // TODOS os registros — senão o backup guardaria um arquivo já traduzido. O
      // injetor continua exigindo `sizePreserved`, e o diff do offset patch
      // carrega só os bytes do rótulo.
      const geradosNoBuild = new Set(["resources.assets",
        ...(Array.isArray(meta.fontExtraAssets) ? meta.fontExtraAssets : []),
        ...(Array.isArray(meta.textureExtraAssets) ? meta.textureExtraAssets : [])].map(String));
      if (!geradosNoBuild.has(tabela) && /^[A-Za-z0-9_.-]+\.assets$/.test(tabela) && meta.gameDir) {
        const bk = path.join(backupTree, rel);
        const candidatos = [bk, path.join(meta.gameDir, rel)];
        let origem = "";
        for (const cand of candidatos) {
          if (!fs.existsSync(cand)) continue;
          const bytes = fs.readFileSync(cand);
          const temTodas = [...mapa.values()].every((v) => bytes.includes(Buffer.from(String(v.source), "utf8")));
          if (temTodas) { origem = cand; break; }
        }
        if (origem) {
          if (!fs.existsSync(bk)) {
            fs.mkdirSync(path.dirname(bk), { recursive: true });
            fs.copyFileSync(origem, bk);
          }
          fs.mkdirSync(path.dirname(alvo), { recursive: true });
          fs.copyFileSync(bk, alvo);
        }
      }
      if (!fs.existsSync(alvo)) {
        assetsLabels.push({ table: tabela, ok: false, error: "assets nao encontrado no build" });
        continue;
      }
      const slug = tabela.replace(/[^A-Za-z0-9_.-]+/g, "_");
      const valuesFile = path.join(outDir, `assets_values_${slug}.json`);
      fs.writeFileSync(valuesFile, JSON.stringify([...mapa.values()].map((v) => ({
        id: v.id, source: v.source, translation: v.translation,
      })), null, 1), "utf8");
      const repFile = path.join(outDir, `assets_report_${slug}.json`);
      const tmp = path.join(outDir, `assets_patched_${slug}`);
      fs.rmSync(repFile, { force: true });
      const runAssets = spawnSync(pickPython(), [path.join(PROJECT_ROOT, "scripts", "unity-scene-labels.py"),
        "--src", alvo, "--out", tmp, "--table", tabela,
        "--values", valuesFile, "--report", repFile,
      ], { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
      let rep = null;
      try { rep = JSON.parse(fs.readFileSync(repFile, "utf8")); } catch { rep = null; }
      if (!rep) {
        fs.rmSync(tmp, { force: true });
        const detalhe = ((runAssets.stderr || "") + (runAssets.stdout || "")).slice(-400);
        throw new Error(`rotulos de ${tabela} falharam (exit ${runAssets.status}): ${detalhe}`);
      }
      const overflow = (rep.overflow || []).length;
      if (overflow || rep.sizePreserved === false) {
        fs.rmSync(tmp, { force: true });
        assetsLabels.push({ table: tabela, ok: false, records: mapa.size, overflow,
          error: overflow ? `${overflow} rotulo(s) maior(es) que o slot` : "tamanho do .assets mudou" });
        continue;
      }
      fs.copyFileSync(tmp, alvo);
      fs.rmSync(tmp, { force: true });
      const ids = new Set([...(rep.appliedIds || []), ...(rep.unchangedIds || [])].map((i) => String(i)));
      if (ids.size) idsPorAssets.set(tabela, ids);
      assetsLabels.push({ table: tabela, ok: true, records: mapa.size,
        applied: rep.applied || 0, unchanged: rep.unchanged || 0,
        alreadyTranslated: (rep.alreadyTranslated || []).length,
        missed: (rep.missed || []).length, ids: ids.size });
    }
    // Manifesto: o que o build acabou de pôr no .assets deixa de ser pendência.
    if (idsPorAssets.size) {
      const manifestFile = path.join(buildDir, "build_manifest.json");
      let bm = null;
      try { bm = JSON.parse(fs.readFileSync(manifestFile, "utf8")); } catch { bm = null; }
      if (bm?.tables) {
        for (const [tabela, ids] of idsPorAssets) {
          const bucket = bm.tables[tabela];
          if (!bucket) continue;
          for (const id of ids) {
            for (const entry of Object.values(bucket[id] || {})) {
              if (!entry || entry.injected === true) continue;
              entry.injected = true;
              entry.injectedBy = "offset_patch";
              assetsManifestSynced += 1;
            }
          }
        }
        if (assetsManifestSynced) {
          let inj = 0;
          for (const porId of Object.values(bm.tables)) {
            for (const fields of Object.values(porId)) {
              for (const e of Object.values(fields)) if (e?.injected) inj += (e.occurrences || 1);
            }
          }
          bm.counts = { ...(bm.counts || {}), injected: inj };
          fs.writeFileSync(manifestFile, JSON.stringify(bm, null, 1), "utf8");
        }
      }
    }
    if (assetsLabels.length) {
      const inj = assetsLabels.reduce((s, a) => s + (a.applied || 0), 0);
      logEvent(ctx.slug, {
        stage: "06_build", severity: assetsLabels.every((a) => a.ok) ? "info" : "warning",
        code: assetsLabels.every((a) => a.ok) ? CODES.ASSETS_LABELS : CODES.INJECT_SIZE_MISMATCH,
        target: { file: patchTree },
        message: `rótulos UILabel de prefab no .assets: ${inj} aplicado(s) em ${assetsLabels.length} arquivo(s)`
          + ` · manifesto sincronizado em ${assetsManifestSynced} registro(s)`
          + `${assetsLabels.some((a) => !a.ok) ? ` · falhas: ${assetsLabels.filter((a) => !a.ok).map((a) => `${a.table} (${a.error})`).join(", ")}` : ""}`,
        auto_fixed: inj > 0,
      });
    }
    // Propriedades de prefab/cena que nao sao texto (posicao/tamanho de um
    // RectTransform, etc.) vivem em 05_review/prefab_props.json, por arquivo
    // (resources.assets, level0, level191...). A gravacao e in-place: so os
    // bytes dos campos mudam, entao tamanho/offsets ficam intactos e os `id`
    // de rotulo (offsets) continuam validos. As cenas (`level*`) sao aplicadas
    // depois dos rotulos e das falas, que partem do pristino e sobrescrevem o
    // arquivo do build.
    const aplicarPrefabProps = (tabela, props) => {
      const alvo = path.join(patchTree, dataDir, tabela);
      if (!fs.existsSync(alvo)) throw new Error(`propriedades de prefab: ${tabela} nao esta no build`);
      const slug = tabela.replace(/[^A-Za-z0-9_.-]+/g, "_");
      const valuesFile = path.join(outDir, `props_values_${slug}.json`);
      const repFile = path.join(outDir, `props_report_${slug}.json`);
      const outFile = path.join(outDir, `props_patched_${slug}`);
      fs.writeFileSync(valuesFile, JSON.stringify(props, null, 1), "utf8");
      fs.rmSync(repFile, { force: true });
      const runProps = spawnSync(pickPython(), [path.join(PROJECT_ROOT, "scripts", "unity-prefab-props.py"),
        "--src", alvo, "--out", outFile, "--values", valuesFile, "--report", repFile, "--quiet"],
      { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
      let rep = null;
      try { rep = JSON.parse(fs.readFileSync(repFile, "utf8")); } catch { rep = null; }
      if (runProps.status !== 0 || !rep || !rep.ok) {
        fs.rmSync(outFile, { force: true });
        const detalhe = rep
          ? JSON.stringify(rep.missed || rep.error).slice(0, 300)
          : ((runProps.stderr || "") + (runProps.stdout || "")).slice(-400);
        throw new Error(`propriedade de prefab em ${tabela} falhou: ${detalhe}`);
      }
      fs.copyFileSync(outFile, alvo);
      fs.rmSync(outFile, { force: true });
      logEvent(ctx.slug, {
        stage: "06_build", severity: "info", code: CODES.ASSETS_LABELS,
        target: { file: alvo },
        message: `propriedades de prefab em ${tabela}: ${(rep.applied || []).length} aplicada(s)`
          + ` (${(rep.applied || []).map((x) => `${x.field} ${x.from}->${x.to}`).join(", ")})`,
        auto_fixed: true,
      });
    };
    const scenePropsCfg = {};
    const propsCfgPath = path.join(ctx.dirs.baseDir, "05_review", "prefab_props.json");
    if (fs.existsSync(propsCfgPath)) {
      let cfg = null;
      try { cfg = JSON.parse(fs.readFileSync(propsCfgPath, "utf8")); }
      catch (e) { throw new Error(`prefab_props.json invalido: ${e.message}`); }
      for (const [tabela, props] of Object.entries(cfg || {})) {
        if (!Array.isArray(props) || !props.length) continue;
        if (/^level\d+$/.test(tabela)) { scenePropsCfg[tabela] = props; continue; }
        aplicarPrefabProps(tabela, props);
      }
    }
    // Rótulos de cena de TODOS os 03_translated/*.jsonl (scene_ui_labels,
    // scene_labels_extra, loading_tips…): planilha fora do pipeline virava
    // tradução perdida no próximo build.
    const translDir = path.join(ctx.dirs.baseDir, "03_translated");
    // Fonte unica por (cena, texto de origem): o mesmo rotulo em dois jsonl
    // (tutorial_labels x scene_labels_extra) era aplicado duas vezes pelo
    // `--all-matches` — a segunda nao achava mais o EN e virava `missed`.
    const grupos = new Map();
    if (fs.existsSync(translDir)) {
      for (const nome of fs.readdirSync(translDir).sort()) {
        if (!nome.endsWith(".jsonl")) continue;
        const linhas = fs.readFileSync(path.join(translDir, nome), "utf8").split(/\r?\n/).filter(Boolean);
        for (const linha of linhas) {
          let rec = null;
          try { rec = JSON.parse(linha); } catch { continue; }
          const tabela = String(rec?.table || "");
          if (!/^level\d+$/.test(tabela)) continue;
          if (rec.source == null || rec.translation == null) continue;
          if (String(rec.translation) === String(rec.source)) continue;
          // Falas de cena tem passo proprio (padding NUL, nao espaco): se
          // entrarem aqui, o rotulo consome o slot e o injetor de falas da
          // `missed` — a legenda ficaria com padding de espaco e descentralizada.
          if (rec.kind === "scene-dialog" || rec.field === "dialogue") continue;
          const porTexto = grupos.get(tabela) || new Map();
          grupos.set(tabela, porTexto);
          const chave = String(rec.source);
          const anterior = porTexto.get(chave);
          if (anterior) {
            // Duplicata identica e ruido; com traducao diferente e conflito: vale
            // a primeira (arquivos em ordem alfabetica) e o build avisa.
            if (String(anterior.translation) !== String(rec.translation)) {
              conflitos.push({ table: tabela, source: chave.slice(0, 80),
                kept: String(anterior.translation).slice(0, 80), keptFrom: anterior.origin,
                ignored: String(rec.translation).slice(0, 80), ignoredFrom: nome });
            }
            continue;
          }
          porTexto.set(chave, { id: rec.id, source: rec.source, translation: rec.translation, origin: nome });
        }
      }
    }
    for (const [tabela, porTexto] of [...grupos.entries()].sort()) {
      const valores = [...porTexto.values()];
      const rel = path.join(dataDir, tabela);
      const srcFile = path.join(origTree, rel);
      const outFile = path.join(patchTree, rel);
      if (!fs.existsSync(srcFile)) {
        sceneLabels.push({ table: tabela, ok: false, error: "cena nao encontrada na origem" });
        continue;
      }
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      const valuesFile = path.join(outDir, `scene_values_${tabela}.json`);
      fs.writeFileSync(valuesFile, JSON.stringify(valores.map((v) => ({
        id: v.id, source: v.source, translation: v.translation,
      })), null, 1), "utf8");
      const sceneReportPath = path.join(outDir, `scene_report_${tabela}.json`);
      fs.rmSync(sceneReportPath, { force: true });
      const scene = spawnSync(pickPython(), [path.join(PROJECT_ROOT, "scripts", "unity-scene-labels.py"),
        "--src", srcFile, "--out", outFile, "--table", tabela,
        "--values", valuesFile, "--all-matches", "--report", sceneReportPath,
      ], { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
      let rep = null;
      try { rep = JSON.parse(fs.readFileSync(sceneReportPath, "utf8")); } catch { rep = null; }
      if (!rep) {
        const detalhe = ((scene.stderr || "") + (scene.stdout || "")).slice(-400);
        throw new Error(`rotulos de cena de ${tabela} falharam (exit ${scene.status}): ${detalhe}`);
      }
      const ids = new Map();
      for (const item of rep.offsets || []) {
        const off = Number(item?.offset);
        if (!Number.isInteger(off) || off < 0) continue;
        const chave = String(item.source ?? "");
        if (!chave || ids.has(chave)) continue;
        ids.set(chave, `0x${off.toString(16).padStart(8, "0")}`);
      }
      sceneLabels.push({
        table: tabela, ok: rep.ok !== false, records: valores.length,
        applied: rep.applied || 0, unchanged: rep.unchanged || 0,
        overflow: (rep.overflow || []).length, missed: (rep.missed || []).length,
        alreadyTranslated: (rep.alreadyTranslated || []).length,
        sizePreserved: rep.sizePreserved, sources: [...new Set(valores.map((v) => v.origin))],
        ids,
      });
    }
    // ids re-derivados: o offset aplicado no build volta para o 03_translated.
    const idsPorTabela = new Map();
    for (const s of sceneLabels) if (s.ids?.size) idsPorTabela.set(s.table, s.ids);
    idsSynced = syncSceneLabelIds(translDir, idsPorTabela);
    for (const s of sceneLabels) delete s.ids;
    if (idsSynced.length) {
      logEvent(ctx.slug, {
        stage: "06_build", severity: "info", code: CODES.SCENE_IDS_SYNCED,
        target: { file: translDir },
        message: `${idsSynced.length} id(s) de rótulo de cena re-derivado(s) gravado(s) de volta no 03_translated`
          + ` (ex.: ${idsSynced[0].table} ${idsSynced[0].from} → ${idsSynced[0].to}).`,
        auto_fixed: true,
      });
    }
    if (conflitos.length) {
      logEvent(ctx.slug, {
        stage: "06_build", severity: "warning", code: CODES.SCENE_LABEL_CONFLICT,
        target: { file: translDir },
        message: `${conflitos.length} rótulo(s) de cena com duas traduções para o mesmo texto de origem —`
          + ` vale ${conflitos[0].keptFrom}, ignorado ${[...new Set(conflitos.map((c) => c.ignoredFrom))].join(", ")}`
          + ` (ex.: ${conflitos[0].table} \"${conflitos[0].source.substring(0, 40)}\").`,
        suggested_action: "Deixar uma fonte única por (cena, texto de origem) no 03_translated.",
      });
    }
    // Falas de cena (legendas do tutorial/eventos): cada fala e um
    // `u32 + utf-8 + NUL` dentro do proprio `level*`, fora de TextAsset/tabela.
    // `03_translated/scene_dialogs.jsonl` traz {table: levelNN, id, source,
    // translation}; o injetor grava `u32` novo e preenche o resto com NUL, no
    // MESMO numero de bytes (o objeto nao muda de tamanho). Overflow aqui = a
    // traducao nao cabe no slot: encurtar, nunca gravar pela metade.
    const dialogsFile = path.join(ctx.dirs.baseDir, "03_translated", "scene_dialogs.jsonl");
    if (fs.existsSync(dialogsFile)) {
      const porCena = new Map();
      for (const linha of fs.readFileSync(dialogsFile, "utf8").split(/\r?\n/)) {
        if (!linha.trim()) continue;
        let rec = null;
        try { rec = JSON.parse(linha); } catch { continue; }
        const tabela = String(rec?.table || "");
        if (!/^level\d+$/.test(tabela)) continue;
        if (rec.source == null || rec.translation == null) continue;
        if (String(rec.translation) === String(rec.source)) continue;
        const mapa = porCena.get(tabela) || new Map();
        porCena.set(tabela, mapa);
        if (!mapa.has(String(rec.source))) mapa.set(String(rec.source), rec);
      }
      for (const [tabela, mapa] of [...porCena.entries()].sort()) {
        const rel = path.join(dataDir, tabela);
        const alvo = path.join(patchTree, rel);
        if (!fs.existsSync(alvo)) {
          sceneDialogs.push({ table: tabela, ok: false, error: "cena nao encontrada no build" });
          continue;
        }
        // A arvore do build pode trazer o pacote ANTERIOR (falas ja em PT):
        // injetar sobre ela da `missed` e a fala antiga fica. Parte sempre do
        // pristino e reaplica os rotulos de cena daquela tabela antes das falas
        // (o passo de rotulos roda antes e usa o mesmo pristino).
        const baseOrig = path.join(origTree, rel);
        if (fs.existsSync(baseOrig)) {
          fs.copyFileSync(baseOrig, alvo);
          const sideS = baseOrig + ".resS";
          if (fs.existsSync(sideS)) fs.copyFileSync(sideS, alvo + ".resS");
          const valoresRotulos = path.join(outDir, `scene_values_${tabela}.json`);
          if (fs.existsSync(valoresRotulos)) {
            spawnSync(pickPython(), [path.join(PROJECT_ROOT, "scripts", "unity-scene-labels.py"),
              "--src", alvo, "--out", alvo, "--table", tabela, "--values", valoresRotulos,
              "--all-matches", "--report", path.join(outDir, `scene_report_${tabela}.json`),
            ], { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
          }
        }
        const valores = [...mapa.values()].map((r) => ({
          id: r.id, source: r.source, translation: r.translation,
        }));
        const valuesFile = path.join(outDir, `dialogs_values_${tabela}.json`);
        fs.writeFileSync(valuesFile, JSON.stringify(valores, null, 1), "utf8");
        const repPath = path.join(outDir, `dialogs_report_${tabela}.json`);
        fs.rmSync(repPath, { force: true });
        const tamanhoAntes = fs.statSync(alvo).size;
        const exec = spawnSync(pickPython(), [path.join(PROJECT_ROOT, "scripts", "unity-scene-dialogs.py"),
          "apply", "--src", alvo, "--out", alvo, "--values", valuesFile, "--report", repPath,
        ], { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
        let rep = null;
        try { rep = JSON.parse(fs.readFileSync(repPath, "utf8")); } catch { rep = null; }
        if (!rep) {
          const detalhe = ((exec.stderr || "") + (exec.stdout || "")).slice(-400);
          throw new Error(`falas de cena de ${tabela} falharam (exit ${exec.status}): ${detalhe}`);
        }
        sceneDialogs.push({
          table: tabela, ok: rep.ok !== false, records: valores.length,
          applied: rep.applied || 0, unchanged: rep.unchanged || 0,
          overflow: (rep.overflow || []).length, missed: (rep.missed || []).length,
          sizePreserved: tamanhoAntes === fs.statSync(alvo).size,
          overflowSamples: (rep.overflow || []).slice(0, 3),
        });
      }
      const estouros = sceneDialogs.filter((s) => s.overflow > 0 || s.ok === false);
      if (estouros.length) {
        logEvent(ctx.slug, {
          stage: "06_build", severity: "error", code: CODES.INJECT_SIZE_MISMATCH,
          target: { file: dialogsFile },
          message: `${estouros.reduce((n, s) => n + (s.overflow || 0), 0)} fala(s) de cena nao cabem no slot`
            + ` (${estouros.map((s) => s.table).slice(0, 6).join(", ")})`
            + ` — ex.: \"${estouros[0].overflowSamples?.[0]?.translation || ""}\" precisa <= ${estouros[0].overflowSamples?.[0]?.slot || "?"} bytes.`,
          suggested_action: "Encurtar a traducao em 03_translated/scene_dialogs.jsonl (o slot do level* nao cresce).",
        });
      }
    }
    for (const [tabela, props] of Object.entries(scenePropsCfg).sort()) {
      aplicarPrefabProps(tabela, props);
    }
    // Vídeos traduzidos (`04_textures/videos/` espelha a árvore do jogo, ex.:
    // `BloodySpell_Data/Movies/intro.mp4`): entram no pacote como `replace_file`
    // porque o diff de bytes não representa um arquivo recodificado.
    const videoRel = [];
    const videosDir = path.join(ctx.dirs.baseDir, "04_textures", "videos");
    if (fs.existsSync(videosDir) && fs.existsSync(origTree)) {
      const andar = (dir) => {
        for (const nome of fs.readdirSync(dir)) {
          const full = path.join(dir, nome);
          if (fs.statSync(full).isDirectory()) { andar(full); continue; }
          const rel = path.relative(videosDir, full);
          if (!fs.existsSync(path.join(origTree, rel))) continue;
          fs.mkdirSync(path.dirname(path.join(patchTree, rel)), { recursive: true });
          fs.copyFileSync(full, path.join(patchTree, rel));
          videoRel.push(rel.split(path.sep).join("/"));
        }
      };
      andar(videosDir);
      for (const rel of videoRel) args.push("--full-file", rel);
      if (videoRel.length) {
        logEvent(ctx.slug, {
          stage: "06_build", severity: "info", code: CODES.VIDEO_TRANSLATED,
          target: { file: videosDir },
          message: `${videoRel.length} vídeo(s) traduzido(s) no pacote (replace_file):`
            + ` ${videoRel.slice(0, 3).join(", ")}${videoRel.length > 3 ? "…" : ""}.`,
        });
      }
    }
    args.push("--build-dir", patchTree, "--orig-dir", origTree);
  }
  const fullFiles = args.reduce((acc, v, i) => (v === "--full-file" ? acc.concat(args[i + 1]) : acc), [])
    .filter((v) => v && !/^--/.test(v));
  fs.rmSync(reportPath, { force: true });
  const r = spawnSync(pickPython(), args, { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 30 * 60 * 1000 });
  let report = null;
  try { report = JSON.parse(fs.readFileSync(reportPath, "utf8")); } catch { report = null; }
  // Relatório velho não pode mascarar falha do emit (exit != 0 e nada escrito).
  if (!report && r.status !== 0) {
    throw new Error(`offset patch falhou (exit ${r.status}): ${((r.stderr || "") + (r.stdout || "")).slice(-600)}`);
  }
  if (report && report.ok === false && report.reason === "origem-nao-pristina") {
    // Sem isso o pacote sairia inutil: o "original" seria um jogo ja traduzido.
    const err = new Error(report.message || "origem nao pristina: patch nao serviria para a comunidade");
    err.code = "ORIGIN_NOT_PRISTINE";
    err.probe = report.probe;
    throw err;
  }
  if (!report) throw new Error(`offset patch falhou (exit ${r.status}): ${((r.stderr || "") + (r.stdout || "")).slice(-400)}`);
  if (sceneLabels.length) {
    report.scene_labels = sceneLabels;
  }
  if (typeof videoRel !== "undefined" && videoRel.length) report.videos = videoRel;
  if (sceneDialogs.length) {
    report.scene_dialogs = sceneDialogs;
    try { fs.writeFileSync(reportPath, JSON.stringify(report, null, 1), "utf8"); } catch { /* relatorio opcional */ }
  }
  // Arquivos que o diff nao representa viajam no pacote (files/<caminho>).
  for (const rel of report.full_files || fullFiles) {
    const src = path.join(patchTree, rel.split("/").join(path.sep));
    const dst = path.join(outDir, "files", rel.split("/").join(path.sep));
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }

  // Applier autocontido (o usuário só roda o .bat).
  const gameFolder = meta.gameDir ? path.basename(meta.gameDir) : "";
  fs.copyFileSync(path.join(PROJECT_ROOT, "scripts", "unity-offset-patch.py"), path.join(outDir, "aplicar_patch.py"));
  fs.writeFileSync(path.join(outDir, "aplicar_patch.bat"), [
    "@echo off",
    "setlocal",
    "set GAME=%~1",
    "set GAMEARG=",
    "if not \"%GAME%\"==\"\" set GAMEARG=--game-dir \"%GAME%\"",
    "echo Localizando o jogo na Steam...",
    "where py >nul 2>nul && (py -3 \"%~dp0aplicar_patch.py\" apply --manifest \"%~dp0patch_offsets.jsonl\" --game \"" + gameFolder + "\" %GAMEARG% & goto :done)",
    "python \"%~dp0aplicar_patch.py\" apply --manifest \"%~dp0patch_offsets.jsonl\" --game \"" + gameFolder + "\" %GAMEARG%",
    ":done",
    "echo.",
    "pause",
  ].join("\r\n"), "utf8");
  const leia = [
    `# ${ctx.slug} — patch PT-BR (offsets)`,
    "",
    `Gerado em ${new Date().toISOString()} por AutoLocalize-MCP.`,
    "",
    "Este pacote não substitui arquivos: ele reescreve apenas os trechos de",
    "texto dentro dos arquivos originais do jogo (rótulos de cena e tabelas).",
    "",
    `- entradas: ${report.entries} (${report.scenes} rótulos + ${report.assets} trechos de .assets)`,
    `- payload: ${(report.payload_bytes / 1024).toFixed(0)} KB`,
    ...(report.full_files || []).map((f) => `- arquivo completo: \`${f}\` (fonte com os acentos PT-BR)`),
    `- MD5 do manifesto: ${report.md5}`,
    "",
    "Além dos trechos, o pacote traz em `files/` o `resources.assets` já com os",
    "acentos injetados nas fontes (â ã ç ô õ e métrica da letra base). Ele precisa",
    "ser copiado inteiro porque o atlas da fonte é reescrito.",
    "",
    "## Como aplicar",
    "1. Feche o jogo.",
    "2. Rode `aplicar_patch.bat` — ele acha o jogo sozinho na Steam.",
    "   (Instalação fora do padrão: arraste a pasta do jogo sobre o .bat ou rode",
    "   `python aplicar_patch.py apply --manifest patch_offsets.jsonl --game-dir \"C:\\...\\BloodySpell\"`.)",
    "3. O applier confere o texto de origem de cada trecho antes de escrever; se a",
    "   instalação for de outra versão, ele aborta sem alterar nada.",
    "4. Conferir sem escrever: `python aplicar_patch.py apply --manifest",
    "   patch_offsets.jsonl --game-dir <pasta do jogo> --dry-run`.",
    "",
    "",
    "## Créditos",
    `- Tradução e Revisão: ${creditosOffsets.translator}`,
    ...creditosOffsets.tools.map((t) => `- ${t.name} — ${t.author}${t.role ? ` (${t.role})` : ""}`),
    "",
    "Desfazer: Steam → Propriedades → Arquivos instalados → Verificar integridade.",
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "LEIA-ME_PTBR_offsets.txt"), leia, "utf8");

  let zip = path.join(buildDir, `${ctx.slug}_PTBR_offsets.zip`);
  fs.rmSync(zip, { force: true });
  const z = process.platform === "win32"
    ? run("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${outDir}\\*' -DestinationPath '${zip}' -Force`], { timeout: 10 * 60 * 1000 })
    : run("bash", ["-c", `cd '${outDir}' && zip -r '${zip}' .`], { timeout: 10 * 60 * 1000 });
  if (!z.ok) zip = "";
  const zipBytes = zip && fs.existsSync(zip) ? fs.statSync(zip).size : 0;
  const zipMd5 = zipBytes ? md5File(zip) : null;
  if (!ctx.legacy) {
    touchProject(ctx.slug);
    logEvent(ctx.slug, {
      stage: "06_build", severity: "info", code: CODES.OFFSET_PATCH,
      target: { file: manifestPath },
      message: `Patch de offsets: ${report.entries} entrada(s), ${(report.payload_bytes / 1024).toFixed(0)} KB de payload.`,
      auto_fixed: true,
    });
  }
  return {
    ok: Boolean(report.entries), dryRun: false, slug: ctx.slug, preflight: preflightReport,
    manifest: manifestPath, leiaMe: path.join(outDir, "LEIA-ME_PTBR_offsets.txt"),
    applier: path.join(outDir, "aplicar_patch.py"), bat: path.join(outDir, "aplicar_patch.bat"),
    zip: zip || null, zipBytes, zipMd5,
    entries: report.entries, scenes: report.scenes, assets: report.assets,
    sceneLabels: sceneLabels.map((s) => ({ table: s.table, ok: s.ok, applied: s.applied,
      unchanged: s.unchanged, overflow: s.overflow, missed: s.missed,
      alreadyTranslated: s.alreadyTranslated || 0, records: s.records })),
    sceneLabelsConflicts: conflitos.length,
    sceneLabelIdsSynced: idsSynced.length,
    assetsLabels: assetsLabels.map((a) => ({ table: a.table, ok: a.ok, records: a.records,
      applied: a.applied || 0, unchanged: a.unchanged || 0, missed: a.missed || 0,
      alreadyTranslated: a.alreadyTranslated || 0, ids: a.ids || 0, error: a.error })),
    assetsLabelsManifestSynced: assetsManifestSynced,
    dllExtra: dllExtraReports,
    dllMetadata: dllMetadataReports,
    uiTextures,
    uiWidth: uiWidth && { ok: uiWidth.ok, column: uiWidth.column, compared: uiWidth.compared,
      violations: uiWidth.violations, limits: uiWidth.limits,
      allowedKeys: uiWidth.allowed_keys || [],
      worst: (uiWidth.worst || []).slice(0, 8).map((v) => ({ key: v.key, source: v.source,
        target: v.target, columns_source: v.columns_source, columns_target: v.columns_target,
        delta: v.delta, ratio: v.ratio, reason: v.reason })) },
    payloadBytes: report.payload_bytes, files: (report.files || []).length, assetsDiff: hasAssets,
    fullFiles: report.full_files || [],
    message: `Patch de offsets: ${report.entries} entrada(s) em ${(report.files || []).length} arquivo(s), payload ${(report.payload_bytes / 1024).toFixed(0)} KB${(report.full_files || []).length ? ` + ${(report.full_bytes / 1048576).toFixed(0)} MB de arquivo completo (fonte)` : ""}.`,
    nextReminder: "Rode validate_patch(projectSlug, syncManifest: false); só gere build_nsis_installer após confirmação explícita do usuário (playbook build_e_release).",
  };
}

export function toolBuildPatch(workDir, outputPath, format = "auto", projectSlug, opts = {}) {
  const dryRun = opts.dryRun === true;
  const ctx = projectContext(projectSlug);
  const dir = workDir || ctx.dirs.translated;
  if (!fs.existsSync(dir)) throw new Error(`Pasta de trabalho nao encontrada: ${dir}`);
  let fmt = format;
  if (fmt === "auto") fmt = (outputPath || "").toLowerCase().endsWith(".pak") ? "pak" : "zip";
  const meta = ctx.legacy ? {} : projectMeta(ctx);
  // Projeto real com tradução estruturada: manifesto + injecao nativa + árvore do jogo.
  // Com `workDir` explícito (fora de 03_translated do projeto) mantém o empacotamento
  // legado da pasta pedida (ex.: build de uma pasta avulsa em temp/).
  const workDirExplicito = Boolean(workDir) && path.resolve(workDir) !== path.resolve(ctx.dirs.translated);
  const structuredPath = !ctx.legacy && !workDirExplicito;
  const gameDir = meta.gameDir || CONFIG.gameDir || "";
  const structuredPreview = structuredPath ? readStructuredTranslations(ctx) : [];
  const hasTablesPreview = structuredPath && fs.existsSync(path.join(ctx.dirs.translated, "tables"));
  const preflightReport = preflight("build_translation_patch", [
    check("pasta de trabalho", true, dir),
    check("formato", ["zip", "pak"].includes(fmt), fmt),
    check("projeto", true, ctx.legacy ? "modo legado (temp/workspace)" : ctx.slug),
    check("traduções para empacotar",
      !structuredPath || structuredPreview.length > 0 || hasTablesPreview || opts.inject === true || opts.manifest === true,
      structuredPath
        ? `${structuredPreview.length} registro(s)${hasTablesPreview ? " + tables/*.xml" : ""}`
        : `${fs.readdirSync(dir).length} arquivo(s) em ${dir}`),
    check("gameDir", true, gameDir && fs.existsSync(gameDir)
      ? gameDir : "ausente: injeção nativa será pulada (manifesto/árvore sem cópia do jogo)"),
  ]);
  const outPreview = outputPath || opts.out || (structuredPath
    ? path.join(ctx.dirs.build, fmt === "pak" ? "mod_pt.pak" : `${ctx.slug || "patch"}_PTBR_patch.zip`)
    : path.join(ctx.dirs.build, fmt === "pak" ? "mod_pt.pak" : "mod_pt.zip"));
  if (dryRun) {
    return {
      ok: preflightReport.ok, dryRun: true, project: ctx.slug, preflight: preflightReport,
      planned: {
        workDir: dir, format: fmt, out: outPreview, structured: structuredPath,
        records: structuredPreview.length, tablesXml: hasTablesPreview, inject: opts.inject !== false, gameDir,
      },
      message: `dry-run: pré-voo ${preflightReport.ok ? "ok" : "com pendências"}; ${fmt} seria gerado em ${outPreview}; nada foi gravado.`,
      nextReminder: "Rode sem dryRun para gerar o build; depois build_offset_patch e validate_patch(syncManifest: false).",
    };
  }
  if (!ctx.legacy) registerStageTools(ctx.slug, "06_build");
  const creditos = ctx.legacy ? { translator: "", tools: [] } : readCredits(ctx.slug);
  if (structuredPath) {
    // Patches declarativos (global -> engine -> projeto) antes de empacotar.
    const patched = applyPatches(ctx.slug);
    const structured = readStructuredTranslations(ctx);
    const hasTables = fs.existsSync(path.join(ctx.dirs.translated, "tables"));
    if (structured.length || hasTables || opts.inject === true || opts.manifest === true) {
      return {
        ...buildStructuredPackage(ctx, structured, { ...opts, format: fmt, out: outputPath || opts.out }),
        preflight: preflightReport,
        patches: { applied: patched.applied, hits: patched.hits, stale: patched.stale },
      };
    }
  }
  const out = outputPath || path.join(ctx.dirs.build, fmt === "pak" ? "mod_pt.pak" : "mod_pt.zip");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (fmt === "pak") {
    const r = run(CONFIG.unrealPakTool, [`${dir}/*.*`, `-Create=${out}`], { timeout: 30*60*1000 });
    if (!r.ok) return { ok: false, out, project: ctx.slug, preflight: preflightReport, message: `UnrealPakTool falhou ou ausente. Compacte ${dir} manualmente. Detalhe: ${(r.stderr||r.stdout).slice(0,1000)}` };
    if (!ctx.legacy) writeProjectStatus(ctx.slug);
    return { ok: true, dryRun: false, out, project: ctx.slug, preflight: preflightReport, message: `Patch PAK gerado: ${out}` };
  }
  let r;
  if (process.platform === "win32") r = run("powershell", ["-NoProfile","-Command", `Compress-Archive -Path '${dir}\\*' -DestinationPath '${out}' -Force`], { timeout: 10*60*1000 });
  else r = run("bash", ["-c", `cd '${dir}' && zip -r '${out}' .`], { timeout: 10*60*1000 });
  if (!r.ok) throw new Error(`Falha ao reempacotar: ${r.stderr||r.stdout}`);
  if (!ctx.legacy) writeProjectStatus(ctx.slug);
  return { ok: true, dryRun: false, out, project: ctx.slug, preflight: preflightReport, message: `Patch ZIP gerado: ${out}` };
}

// ---- Fontes: injeção de glifos PT-BR (patch_font) ----

/**
 * patch_font: injeta acentos PT-BR nas fontes do jogo com scripts/unity-patch-font.py.
 * Nunca escreve no gameDir: o .assets patchado espelha a estrutura do jogo em 06_build/.
 */
export function toolPatchFont(input = {}) {
  const ctx = projectContext(input.projectSlug ?? input.project);
  if (!ctx.legacy) registerProjectTool(ctx.slug, { name: "fontTools", stage: "06_build" });
  const meta = ctx.legacy ? {} : projectMeta(ctx);
  const gameDir = input.gameDir || meta.gameDir || CONFIG.gameDir || "";
  if (!gameDir || !fs.existsSync(gameDir)) {
    return { ok: false, project: ctx.slug ?? null, message: `gameDir não encontrado: ${gameDir || "(vazio)"}` };
  }
  const dryRun = input.dryRun === true;
  const outDir = input.outDir || ctx.dirs.build;
  const reportPath = path.join(outDir, "font_patch.json");
  const args = [path.join(PROJECT_ROOT, "scripts", "unity-patch-font.py"),
    "--game-dir", gameDir, "--out-dir", outDir, "--json", reportPath, "--quiet"];
  if (!ctx.legacy && ctx.slug) args.push("--project-slug", ctx.slug);
  if (input.charset) args.push("--charset", String(input.charset));
  if (input.donorFont) args.push("--donor-font", input.donorFont);
  if (Array.isArray(input.fontNames) && input.fontNames.length) args.push("--font-names", ...input.fontNames.map(String));
  if (input.includeTmp === true) args.push("--include-tmp");
  if (input.scan === true) args.push("--scan");
  if (input.allowResize === true) args.push("--allow-resize");
  if (input.rebuildAccents === true) args.push("--rebuild-accents");
  if (dryRun) args.push("--dry-run"); else args.push("--apply");
  fs.mkdirSync(outDir, { recursive: true });
  const r = run(pickPython(), args, { timeout: 60 * 60 * 1000 });
  let report = null;
  try { report = JSON.parse(fs.readFileSync(reportPath, "utf8")); } catch { /* script falhou antes de gravar */ }
  if (!report) {
    return {
      ok: false, project: ctx.slug ?? null, gameDir, dryRun,
      message: `unity-patch-font.py falhou (exit ${r.code}): ${(r.stderr || r.stdout || "sem saída").slice(-800)}`,
    };
  }
  const fonts = (report.assets || []).flatMap((a) => (a.fonts || []).map((f) => ({ ...f })));
  const injected = report.injected || 0;
  const fixedMetrics = report.fixedMetrics || 0;
  const touched = injected + fixedMetrics;
  const stillMissing = report.stillMissing || [];
  if (!ctx.legacy) {
    touchProject(ctx.slug);
    logEvent(ctx.slug, {
      stage: "06_build",
      severity: touched > 0 ? "info" : "warning",
      code: touched > 0 ? "I_FONT_PATCHED" : CODES.FONT_MISSING_GLYPH,
      target: { file: (report.files || []).map((f) => f.path).join(",") },
      message: `${fonts.length} fonte(s) inspecionada(s) · ${injected} glifo(s) injetado(s)`
        + `${fixedMetrics ? ` · ${fixedMetrics} acento(s) realinhado(s) com a letra base` : ""}`
        + `${stillMissing.length ? ` · ainda faltam: ${stillMissing.join("")}` : ""}${dryRun ? " (dry-run)" : ""}`,
      auto_fixed: touched > 0 && !dryRun,
      suggested_action: stillMissing.length
        ? "Ajustar --donor-font (fonte com os glifos) ou revisar a fonte manualmente e repetir patch_font."
        : "validate_patch para confirmar cobertura completa de glifos.",
    });
    writeProjectStatus(ctx.slug);
  }
  const missing = stillMissing.join("");
  return {
    ok: report.ok === true && (!missing || dryRun),
    project: ctx.slug ?? null, gameDir, outDir, dryRun,
    donor: report.donor || null, fontTools: report.fontTools, charsetCount: report.charsetCount,
    inspected: fonts.length,
    fonts: fonts.map((f) => ({
      name: f.name, pathId: f.pathId, type: f.type, strategy: f.strategy,
      glyphs: f.glyphs, injected: f.injected, fixedMetrics: f.fixedMetrics || 0,
      stillMissing: (f.stillMissing || []).join(""),
      resized: f.resized, atlas: f.atlas, error: f.error,
    })),
    injected, fixedMetrics, stillMissing: missing,
    files: (report.files || []).map((f) => ({ path: f.path, bytes: f.bytes, md5: f.md5, backup: f.backup })),
    reportPath,
    warnings: (report.warnings || []).slice(0, 10),
    message: missing
      ? `${injected} glifo(s) injetado(s), mas ainda faltam: ${missing}. Passe --donor-font com uma fonte que os tenha.`
      : dryRun
        ? `Dry-run: ${fonts.length} fonte(s), ${fonts.reduce((s, f) => s + (f.missing || []).length, 0)} glifo(s) a injetar`
          + `${fixedMetrics ? `, ${fixedMetrics} acento(s) com métrica a corrigir` : ""}. Rode sem dryRun para aplicar.`
        : `${injected} glifo(s) injetado(s) e ${fixedMetrics} acento(s) realinhado(s) em ${fonts.length} fonte(s). Rode validate_patch para confirmar.`,
  };
}

// ---- Fila de revisão: limpa o que já foi aprovado ----

/** resolve_review: remove da fila os itens aprovados (ids ou filtros). */
export function toolResolveReview(input = {}) {
  const ctx = projectContext(input.projectSlug ?? input.project);
  if (ctx.legacy) throw new Error("resolve_review precisa de um projeto (projectSlug).");
  const dryRun = input.dryRun === true;
  const selector = {
    ids: input.ids, all: input.all === true, reason: input.reason, path: input.path, type: input.type, original: input.original,
  };
  const hasFilter = selector.all || (Array.isArray(selector.ids) && selector.ids.length > 0)
    || Boolean(selector.reason || selector.path || selector.type || selector.original);
  const before = readNeedsReview(ctx.slug);
  const r = resolveNeedsReview(ctx.slug, selector, { dryRun });
  const report = preflight("resolve_review", [
    check("projeto", true, ctx.slug),
    check("filtro informado", hasFilter, hasFilter ? "ids/all/reason/path/type/original" : "nenhum filtro: nada será removido (use all:true ou ids)"),
    check("fila legível", true, `${before.items.length} item(ns) na fila · ${r.removed} casam`),
  ]);
  if (!dryRun) {
    logEvent(ctx.slug, {
      stage: "05_review", severity: "info", code: "I_REVIEW_RESOLVED",
      target: { file: ctx.dirs.needsReview },
      message: `${r.removed ?? 0} item(ns) aprovado(s) removido(s) da fila · ${r.remaining ?? 0} restante(s)`,
      auto_fixed: (r.removed || 0) > 0,
    });
    writeProjectStatus(ctx.slug);
  }
  return {
    ...r, dryRun, preflight: report, itemsBefore: before.items.length,
    message: dryRun
      ? `dry-run: ${r.removed} item(ns) seriam removidos; ${r.remaining} restantes; nada foi gravado.`
      : `${r.removed} item(ns) removido(s) da fila; ${r.remaining} restante(s).`,
  };
}

// ---- Tools de projeto (contam no total de 21) ----

/** init_project: cria/atualiza a árvore do jogo e o define como ativo. */
export function toolInitProject(input = {}) {
  return initProject(input);
}

/** select_project: troca o ativo e devolve project.json + resumo do STATUS.md. */
export function toolSelectProject(projectSlug) {
  return selectProject(projectSlug);
}

/** list_projects: ativo + engine + strings extraídas/traduzidas + texturas + fila. */
export function toolListProjects() {
  return listProjectsDetailed();
}
