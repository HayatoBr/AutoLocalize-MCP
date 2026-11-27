/**
 * Extração sem perda: inventário (plan_extraction) + reconciliação (extraction_coverage).
 *
 * Regra: NENHUM arquivo com potencial de texto pode passar sem ao menos uma
 * passada (estruturada ou raw sweep). O coverage aponta órfãos para o agente.
 */
import fs from "node:fs";
import path from "node:path";
import { projectContext, writeProjectStatus } from "./project-manager.js";

const walk = (dir, depth = 5, out = [], cap = 20000) => {
  if (depth < 0 || out.length >= cap) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (out.length >= cap) break;
    const p = path.join(dir, e.name);
    out.push(p);
    if (e.isDirectory() && depth > 0) walk(p, depth - 1, out, cap);
  }
  return out;
};

const L = (s) => String(s || "").toLowerCase();

/** Classifica um arquivo em superfície de extração. */
export function classifyFile(p) {
  const l = L(p);
  const base = l.split(/[\\/]/).pop();
  if (/sharedassets.*\.assets$/.test(l) || /globalgamemanagers/.test(l)) return "unity-data";
  if (/resources\.assets$/.test(l)) return "unity-resources";
  if (/level\d+/.test(l)) return "unity-level";
  if (/\.(assets|bundle|resource)$/.test(l)) return "unity-asset";
  if (/\.dll$/i.test(base)) return "managed-dll";
  if (/\.exe$/i.test(base)) return "exe";
  if (/\.(csv|tsv)$/.test(l)) return "table";
  if (/\.(json|txt|xml|po|srt|yaml|yml)$/.test(l)) return "text-file";
  if (/\.(locres|uasset|umap|pak|pck|rpa|rpyc|rgssad|rgss3a)$/.test(l)) return "engine-container";
  return "other";
}

/**
 * plan_extraction(gameDir): inventário completo + plano ordenado.
 * O agente executa passo a passo; cada passo tem resume (não recomeça do zero).
 */
export function toolPlanExtraction(gameDir, project) {
  if (!gameDir || !fs.existsSync(gameDir)) throw new Error(`Pasta do jogo nao encontrada: ${gameDir}`);
  const ctx = projectContext(project);
  const all = walk(gameDir).filter((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  const bySurface = {};
  for (const f of all) {
    const s = classifyFile(f);
    (bySurface[s] = bySurface[s] || []).push(f);
  }
  const count = (s) => (bySurface[s] || []).length;
  // Com projeto ativo, todo o plano escreve em projects/<slug>/01_extracted/.
  const ws = (n) => path.join(ctx.dirs.extracted, n);
  const steps = [];
  if (count("unity-data") + count("unity-resources") + count("unity-asset")) {
    steps.push({
      n: 1, tool: "extract (unity-extract-all.py)",
      what: `${count("unity-data")} unity-data + ${count("unity-resources")} resources + ${count("unity-asset")} assets`,
      cmd: `lista.txt com esses arquivos -> tools/env/Scripts/python.exe scripts/unity-extract-all.py lista.txt ${ws("u.jsonl")} --types MonoBehaviour,TextAsset`,
      resume: `${ws("u.jsonl")}.done`, out: ws("u.jsonl"),
    });
  }
  if (count("unity-level")) {
    steps.push({
      n: steps.length + 1, tool: "extract levels (unity-extract-all.py, SEM filtro de tipo)",
      what: `${count("unity-level")} arquivos level* (UI das fases — Gedonia provou que aqui mora options/menu)`,
      cmd: `lista-levels.txt -> .../unity-extract-all.py lista-levels.txt ${ws("levels.jsonl")} --types ""`,
      resume: `${ws("levels.jsonl")}.done`, out: ws("levels.jsonl"),
    });
  }
  if (count("table") + count("text-file")) {
    steps.push({
      n: steps.length + 1, tool: "extract direto (tabelas/texto já legíveis)",
      what: `${count("table")} tabelas + ${count("text-file")} arquivos de texto`,
      cmd: `copiar para ${ws("tables/")} e traduzir via translate_texts (lang detectado por arquivo)`,
      out: ws("tables/"),
    });
  }
  // Raw sweep SEMPRE: pega o que o UnityPy não abriu + managed-dll + exe.
  const sweepTargets = ["unity-level", "unity-asset", "managed-dll", "exe", "engine-container"]
    .flatMap((s) => bySurface[s] || []);
  if (sweepTargets.length) {
    steps.push({
      n: steps.length + 1, tool: "sweep_raw_strings (raw-strings-sweep.py, fallback)",
      what: `${sweepTargets.length} arquivos (levels+assets+dll+exe+containers) — reconciliação, nada passa sem 1 passada`,
      cmd: `<python> scripts/raw-strings-sweep.py [arquivos...] --out ${ws("sweep.jsonl")}`,
      out: ws("sweep.jsonl"),
    });
  }
  steps.push({
    n: steps.length + 1, tool: "extraction_coverage",
    what: "cruza inventário x JSONLs e lista órfãos (arquivos nunca varridos)",
    cmd: `extraction_coverage(gameDir, [u.jsonl, levels.jsonl, sweep.jsonl])`,
  });
  const textBearing = all.filter((f) => classifyFile(f) !== "other").length;
  return {
    ok: true, project: ctx.slug, gameDir, totalFiles: all.length, textBearing,
    bySurface: Object.fromEntries(Object.entries(bySurface).map(([k, v]) => [k, v.length])),
    steps,
    guards: [
      "Ordem: dados -> levels -> tabelas -> sweep -> coverage. Só traduza com coverage sem órfãos.",
      "clean_map antes de traduzir (identificadores quebram o jogo) + build_glossary antes de translate_texts.",
    ],
  };
}

/**
 * extraction_coverage(gameDir, jsonlPaths): reconcilia inventário x extraído.
 * Aponta arquivos com potencial de texto que NENHUMA passada cobriu.
 */
export function toolExtractionCoverage(gameDir, jsonlPaths = [], project) {
  if (!gameDir || !fs.existsSync(gameDir)) throw new Error(`Pasta do jogo nao encontrada: ${gameDir}`);
  const ctx = projectContext(project);
  const all = walk(gameDir).filter((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  const scanned = new Set();
  const byLang = {}, bySurface = {};
  let strings = 0;
  const perFile = {};
  for (const j of jsonlPaths) {
    if (!j || !fs.existsSync(j)) continue;
    for (const line of fs.readFileSync(j, "utf8").split("\n")) {
      const s = line.trim();
      if (!s) continue;
      try {
        const r = JSON.parse(s);
        strings++;
        if (r.file) {
          scanned.add(L(r.file));
          perFile[L(r.file)] = (perFile[L(r.file)] || 0) + 1;
        }
        if (r.lang) byLang[r.lang] = (byLang[r.lang] || 0) + 1;
      } catch { /* linha parcial de resume: ignora */ }
    }
  }
  const orphans = all
    .filter((f) => { const s = classifyFile(f); return s !== "other" && !scanned.has(L(f)) && !scanned.has(L(path.resolve(f))); })
    .slice(0, 100);
  for (const f of scanned) {
    const s = classifyFile(f);
    bySurface[s] = (bySurface[s] || 0) + 1;
  }
  const scannedTextBearing = all.filter((f) => classifyFile(f) !== "other" && (scanned.has(L(f)) || scanned.has(L(path.resolve(f))))).length;
  const textBearing = all.filter((f) => classifyFile(f) !== "other").length;
  const result = {
    ok: orphans.length === 0, project: ctx.slug, gameDir,
    files: all.length, textBearing, scannedTextBearing,
    coverage: textBearing ? `${Math.round((scannedTextBearing / textBearing) * 100)}%` : "n/a",
    strings, stringsByLang: byLang, scannedFilesBySurface: bySurface,
    orphans: orphans.slice(0, 50), orphansTotal: orphans.length,
    message: orphans.length
      ? `${orphans.length} arquivo(s) com potencial de texto NUNCA varridos — rode o sweep neles antes de traduzir.`
      : `Cobertura total: ${scannedTextBearing}/${textBearing} arquivos com ${strings} strings.`,
  };
  if (!ctx.legacy) {
    fs.mkdirSync(ctx.dirs.extracted, { recursive: true });
    fs.writeFileSync(ctx.dirs.coverage, JSON.stringify(result, null, 1), "utf8");
    writeProjectStatus(ctx.slug);
    result.coverageFile = ctx.dirs.coverage;
  }
  return result;
}
