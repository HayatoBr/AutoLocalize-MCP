#!/usr/bin/env node
/**
 * Flexi 3.0 — extração de texto para 01_extracted/*.jsonl.
 *
 * Lê os `.package` PCK0 do jogo (índice em texto claro), extrai:
 *  - `.idres` da pasta ativa `res/text/chineses` e `res/text/chinesesyy` (chave=valor);
 *  - atributos exibidos (allowlist `XML_RULES` em flexi-text.mjs) de XML em
 *    `res/skin`, `res/share`, `res/ini`;
 *  - valores não-comentário de `.ini` em `res/ini` (hoje 0).
 *
 * Registro: {pkg, file, table, id, field, node, kind, source, start, end, encoding, translate}
 * `start`/`end` = offsets em caracteres do texto decodificado (build reextrai do original).
 *
 * Uso: node scripts/flexi-extract.mjs --project wushu-chronicles-2 [--res <resDir>] [--limit N]
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parsePackage, readEntry, normName } from "./flexi-package.mjs";
import { decodeText, extractIdres, extractXml, extractIni, XML_RULES } from "./flexi-text.mjs";

export const PROJECTS_ROOT = process.env.AUTOLOCALIZE_PROJECTS || path.join(process.cwd(), "projects");

export function gamePaths(gameDir) {
  return {
    gameDir,
    resDir: path.join(gameDir, "wlz2", "01_client", "res"),
    clientDir: path.join(gameDir, "wlz2", "01_client"),
  };
}

/** `/01_client/res/text/x.idres` -> `res/text/x.idres`; mantém outros prefixos. */
export function relFileOf(entryName) {
  const n = normName(entryName);
  const m = n.match(/^01_client\/(.*)$/i);
  return m ? m[1] : n;
}

export function tableOf(kind, relFile) {
  const clean = relFile.replace(/^res\//, "").replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `${kind}_${clean}`;
}

/** Lista os pacotes do jogo na ordem de `packages.ini` (fallback: *.package). */
export function listPackages(clientDir) {
  const resDir = path.join(clientDir, "res");
  const all = fs.readdirSync(resDir).filter((f) => f.toLowerCase().endsWith(".package"));
  const order = [];
  const ini = path.join(clientDir, "res", "packages.ini");
  if (fs.existsSync(ini)) {
    for (const line of fs.readFileSync(ini, "utf8").split(/\r?\n/)) {
      const m = line.match(/([A-Za-z0-9_.-]+\.package)/i);
      if (m && !order.includes(m[1])) order.push(m[1]);
    }
  }
  for (const f of all.sort()) if (!order.includes(f)) order.push(f);
  return order.map((f) => path.join(resDir, f));
}

/** Decide que superfícies de texto extrair de um caminho relativo a 01_client. */
export function surfaceKind(relFile) {
  const f = relFile.replace(/\\/g, "/");
  if (/^res\/text\/chineses\/[^/]+\.idres$/i.test(f)) return "idres";
  if (/^res\/text\/chinesesyy\/[^/]+\.idres$/i.test(f)) return "idres";
  if (/\.xml$/i.test(f) && XML_RULES.some((r) => r.re.test(f))) return "xml";
  // `.ini` desta instalação só tem CJK em comentários/observações (fight_word,
  // quality_level etc.) — nada exibido; a varredura confirma e não gera registros.
  return "";
}

export function extractRecordsFromFile(relFile, text) {
  const kind = surfaceKind(relFile);
  let records = [];
  if (kind === "idres") records = extractIdres(text);
  else if (kind === "xml") records = extractXml(text, relFile);
  else if (kind === "ini") records = extractIni(text, relFile);
  return { kind, records };
}

export function extractProject({ projectSlug, resDir, limit = 0 }) {
  const projDir = path.join(PROJECTS_ROOT, projectSlug);
  const project = JSON.parse(fs.readFileSync(path.join(projDir, "project.json"), "utf8"));
  const paths = gamePaths(project.gameDir);
  const res = resDir || paths.resDir;
  const outDir = path.join(projDir, "01_extracted");
  fs.mkdirSync(outDir, { recursive: true });

  const outByGroup = new Map(); // arquivo de saída -> linhas
  const stats = { packages: 0, entries: 0, surfaces: 0, filesWithText: 0, records: 0, byKind: {}, byTable: {}, skippedFiles: [], errors: [] };
  const groupFor = (relFile) => {
    if (/^res\/text\/chineses\//i.test(relFile)) return "text_chineses";
    if (/^res\/text\/chinesesyy\//i.test(relFile)) return "text_chinesesyy";
    if (/\.xml$/i.test(relFile)) return "xml_ui";
    return "ini_ui";
  };
  let count = 0;
  for (const f of fs.readdirSync(res).filter((x) => x.toLowerCase().endsWith(".package")).sort()) {
    const pkgPath = path.join(res, f);
    let parsed;
    try { parsed = parsePackage(pkgPath); } catch (e) { stats.errors.push({ pkg: f, error: e.message }); continue; }
    stats.packages++;
    for (const entry of parsed.entries) {
      stats.entries++;
      const relFile = relFileOf(entry.name);
      if (!surfaceKind(relFile)) continue;
      let data;
      try { data = readEntry(pkgPath, entry); } catch (e) { stats.errors.push({ pkg: f, entry: normName(entry.name), error: e.message }); continue; }
      const dec = decodeText(data);
      const { kind, records } = extractRecordsFromFile(relFile, dec.text);
      stats.surfaces++;
      if (!records.length) continue;
      stats.filesWithText++;
      const table = tableOf(kind, relFile);
      const group = groupFor(relFile);
      if (!outByGroup.has(group)) outByGroup.set(group, []);
      for (const r of records) {
        if (limit && count >= limit) break;
        const rec = {
          pkg: f, file: relFile, table, id: r.id, field: r.field, node: r.node, kind: r.kind || kind,
          source: r.source, start: r.start, end: r.end, encoding: dec.encoding, bom: dec.bom,
          translate: true,
        };
        outByGroup.get(group).push(JSON.stringify(rec));
        stats.records++;
        stats.byKind[kind] = (stats.byKind[kind] || 0) + 1;
        stats.byTable[table] = (stats.byTable[table] || 0) + 1;
        count++;
      }
    }
  }
  for (const [group, lines] of outByGroup) {
    fs.writeFileSync(path.join(outDir, `${group}.jsonl`), lines.join("\n") + "\n", "utf8");
  }
  const coverage = {
    generatedAt: new Date().toISOString(),
    project: projectSlug,
    engine: "flexi",
    container: "PCK0 v16",
    resDir: res,
    ...stats,
    files: [...outByGroup.entries()].map(([group, lines]) => ({ group, lines: lines.length })),
    notes: [
      "idres: res/text/chineses/*.idres + res/text/chinesesyy/chinesesyy.idres (valores com CJK).",
      "xml: allowlist XML_RULES em scripts/flexi-text.mjs (atributos exibidos em res/skin, res/share, res/ini).",
      "Excluídos: res/text/chineset (tradicional inativo), res/text/english (pivô legado), res/text/chineses/nickname e chinesesyy/nickname (pools CSV de nomes aleatórios), res/default/text/zh_cn (texto do editor/engine).",
      "GBK: arquivos XML/ini decodificados em gbk; ao traduzir com acentos o build converte o arquivo para UTF-8 (declaração atualizada).",
    ],
  };
  fs.writeFileSync(path.join(outDir, "coverage.json"), JSON.stringify(coverage, null, 1), "utf8");
  return coverage;
}

function main() {
  const args = process.argv.slice(2);
  const get = (name, def = "") => {
    const i = args.indexOf(name);
    return i >= 0 ? (args[i + 1] ?? def) : def;
  };
  const projectSlug = get("--project", "wushu-chronicles-2");
  const limit = Number(get("--limit", "0")) || 0;
  const cov = extractProject({ projectSlug, resDir: get("--res") || undefined, limit });
  console.log(JSON.stringify({
    ok: true, project: projectSlug, packages: cov.packages, entries: cov.entries,
    surfaces: cov.surfaces, filesWithText: cov.filesWithText, records: cov.records,
    byKind: cov.byKind, files: cov.files, errors: cov.errors.length,
  }, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
