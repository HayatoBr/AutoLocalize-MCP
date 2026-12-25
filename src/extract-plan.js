/**
 * Extração sem perda: inventário (plan_extraction) + reconciliação (extraction_coverage).
 *
 * Regra: NENHUM arquivo com potencial de texto pode passar sem ao menos uma
 * passada (estruturada ou raw sweep). O coverage aponta órfãos para o agente.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PROJECT_ROOT } from "./config.js";
import { projectContext, projectSummary, readProject, updateProject, writeProjectStatus } from "./project-manager.js";
import { logEvent, CODES } from "./logger.js";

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

const NON_TEXT_CLASSES = new Set(["other", "exe", "managed-dll"]);
/** Arquivo com potencial de texto (para cobertura): ignora executáveis e DLLs. */
export function isTextBearingFile(p) {
  return !NON_TEXT_CLASSES.has(classifyFile(p));
}

const normPath = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+/g, "/").toLowerCase();

function pickPython() {
  for (const p of [
    path.join(PROJECT_ROOT, "tools", "env", "Scripts", "python.exe"),
    path.join(PROJECT_ROOT, "tools", "env", "bin", "python"),
  ]) if (fs.existsSync(p)) return p;
  return process.platform === "win32" ? "python" : "python3";
}

/**
 * A UI do jogo vive em tabela textual (TextAsset/MonoBehaviour/TextMeshPro)?
 * Se sim e não há textura de menu candidata, OCR em lote é dispensável.
 */
export function assessTextUiSurfaces(textSurfaces, opts = {}) {
  const ui = textSurfaces?.ui || {};
  const candidateTextures = Number(opts.candidateTextures ?? 0);
  const textual = Boolean(ui.textual || (ui.records || 0) > 0 || (ui.tables || 0) > 0);
  const ocrRecommended = !(textual && candidateTextures === 0);
  return {
    textual,
    tables: ui.tables || 0,
    records: ui.records || 0,
    slots: ui.slots || [],
    candidateTextures,
    ocrRecommended,
    reason: textual && candidateTextures === 0
      ? "UI 100% textual (tabelas de string) e nenhuma textura de menu candidata: etapa de OCR em lote dispensável"
      : textual
        ? "UI textual, mas há textura(s) candidata(s): rodar OCR só nelas"
        : "UI não textual: manter OCR em lote",
  };
}

/**
 * Pareamento automático (v0.28.0): `<Tabela>.xml` (origem ZH) + `<Tabela>_<uiLang>.xml`
 * (pivô EN). O `unity-locate-surfaces.py` já descobre os grupos paralelos; aqui o
 * papel de cada um vira regra explícita do projeto — o ZH manda no sentido mesmo
 * em projeto criado com `sourceLang: "en"`, e o EN só apoia a estrutura.
 */
export function detectParallelPairing(tables = [], uiLang = "en") {
  const pairs = (tables || []).filter((g) => g.parallel).map((g) => ({
    base: g.base,
    primary: g.primary?.table || null,
    primaryLang: g.primary?.lang || "",
    pivot: g.pivot?.table || null,
    pivotLang: g.pivot?.lang || uiLang,
    records: (g.surfaces || []).reduce((n, s) => n + (s.records || 0), 0),
  }));
  const primaryLang = pairs.find((p) => p.primaryLang && p.primaryLang !== uiLang)?.primaryLang || "";
  return {
    primaryLang,
    pivotLang: uiLang,
    groups: pairs.length,
    tables: pairs,
    rule: primaryLang
      ? `${primaryLang} é primário (sentido) e ${uiLang} é pivô (estrutura): translate_texts(sourceLang:"${primaryLang}", pivotLang:"${uiLang}", pairTables:true)`
      : "nenhum par primário+pivô com idiomas distintos",
  };
}

/**
 * locate_text_surfaces: descobre TextAssets + tabelas MonoBehaviour, classifica
 * formato/idioma/path_id/slot e grava o mapa em project.json (chave textSurfaces).
 * O plan_extraction passa a usar esse mapa (pareamento primário + pivô, UI textual).
 */
export function toolLocateTextSurfaces(gameDir, projectSlug, opts = {}) {
  if (!gameDir || !fs.existsSync(gameDir)) throw new Error(`Pasta do jogo nao encontrada: ${gameDir}`);
  const ctx = projectContext(projectSlug);
  const outJson = path.join(ctx.dirs.extracted, "text_surfaces.json");
  fs.mkdirSync(ctx.dirs.extracted, { recursive: true });
  const args = [path.join(PROJECT_ROOT, "scripts", "unity-locate-surfaces.py"), gameDir,
    "--json", outJson, "--ui-lang", String(opts.uiLang || "en")];
  if (opts.includeLevels) args.push("--include-levels");
  if (opts.fast) args.push("--no-records");
  if (opts.only) for (const f of (Array.isArray(opts.only) ? opts.only : [opts.only])) args.push("--only", String(f));
  const r = spawnSync(pickPython(), args, { encoding: "utf8", cwd: PROJECT_ROOT, timeout: 60 * 60 * 1000 });
  let summary = null;
  try { summary = JSON.parse(((r.stdout || "").trim().split("\n").pop() || "{}")); } catch { /* saída fora de JSON */ }
  if (!summary || summary.ok !== true || !fs.existsSync(outJson)) {
    throw new Error(`locate_text_surfaces falhou (exit ${r.status ?? "?"}): ${((r.stderr || "") + (r.stdout || "")).slice(-800)}`);
  }
  const doc = JSON.parse(fs.readFileSync(outJson, "utf8"));
  const compact = {
    generatedAt: doc.generatedAt,
    gameDir: doc.gameDir,
    activeLang: doc.activeLang,
    counts: doc.counts,
    ui: doc.ui,
    tables: (doc.tables || []).map((g) => ({
      base: g.base,
      parallel: g.parallel,
      primary: g.primary ? { table: g.primary.table, lang: g.primary.lang, path_id: g.primary.path_id, records: g.primary.records } : null,
      pivot: g.pivot ? { table: g.pivot.table, lang: g.pivot.lang, path_id: g.pivot.path_id, records: g.pivot.records } : null,
      surfaces: (g.surfaces || []).map((s) => ({ table: s.table, kind: s.kind, format: s.format, lang: s.lang, role: s.role, path_id: s.path_id, records: s.records })),
    })),
    files: doc.files,
    json: outJson,
    recordsFile: doc.recordsFile || null,
  };
  const pairing = detectParallelPairing(compact.tables, String(opts.uiLang || compact.activeLang || "en"));
  if (!ctx.legacy) {
    updateProject(ctx.slug, {
      textSurfaces: compact,
      uiLang: String(opts.uiLang || "en"),
      primaryLang: pairing.primaryLang || undefined,
      pivotLang: pairing.pivotLang || undefined,
    });
    logEvent(ctx.slug, {
      stage: "01_extract",
      severity: doc.errors?.length ? "warning" : "info",
      code: doc.errors?.length ? "W_LOCATE_ERRORS" : "I_SURFACES_LOCATED",
      target: { file: outJson },
      message: `${doc.counts?.surfaces ?? 0} superfície(s) em ${doc.scannedFiles ?? 0} arquivo(s) · ${doc.counts?.records ?? 0} registro(s) · UI ${doc.ui?.records ?? 0} · ${doc.counts?.parallelGroups ?? 0} par(es) primário+pivô`,
      suggested_action: doc.errors?.length ? "Revisar scripts/unity-locate-surfaces.py --json: arquivos que falharam na leitura." : "plan_extraction com o mapa gravado em project.json",
    });
    writeProjectStatus(ctx.slug);
  }
  const textures = ctx.legacy ? 0 : projectSummary(ctx.slug).texturesOriginal;
  return {
    ok: true,
    project: ctx.slug,
    gameDir,
    scannedFiles: doc.scannedFiles,
    counts: doc.counts,
    ui: doc.ui,
    tables: compact.tables.map((g) => ({
      base: g.base, parallel: g.parallel,
      primary: g.primary?.table || null, pivot: g.pivot?.table || null,
      records: g.surfaces.reduce((n, s) => n + (s.records || 0), 0),
    })),
    pairing,
    textureAssessment: assessTextUiSurfaces(compact, { candidateTextures: textures }),
    json: outJson,
    recordsFile: compact.recordsFile,
    errors: doc.errors,
  };
}

/**
 * plan_extraction(gameDir): inventário completo + plano ordenado.
 * O agente executa passo a passo; cada passo tem resume (não recomeça do zero).
 * Com `textSurfaces` no projeto, o plano usa o mapa descoberto (pareamento,
 * UI textual, etapa de textura dispensável).
 */
export function toolPlanExtraction(gameDir, project) {
  if (!gameDir || !fs.existsSync(gameDir)) throw new Error(`Pasta do jogo nao encontrada: ${gameDir}`);
  const ctx = projectContext(project);
  let surfaces = null;
  if (!ctx.legacy) {
    try { surfaces = readProject(ctx.slug).textSurfaces || null; } catch { surfaces = null; }
  }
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
  if (!surfaces) {
    steps.push({
      n: 1, tool: "locate_text_surfaces (recomendado antes de extrair)",
      what: "descobre TextAssets + tabelas MonoBehaviour, formato, idioma, path_id e slot ativo -> project.json.textSurfaces",
      cmd: `locate_text_surfaces("${gameDir}"${ctx.slug ? `, "${ctx.slug}"` : ""})`,
      out: ws("text_surfaces.json"),
    });
  }
  if (count("unity-data") + count("unity-resources") + count("unity-asset")) {
    const pairCount = surfaces?.counts?.parallelGroups ?? 0;
    const uiRecords = surfaces?.counts?.uiRecords ?? 0;
    const extra = surfaces
      ? ` · ${surfaces.counts?.textAssets ?? 0} TextAsset + ${surfaces.counts?.monobehaviourTables ?? 0} tabela(s) MonoBehaviour (${uiRecords} rótulos de UI) · ${pairCount} par(es) primário+pivô`
      : "";
    steps.push({
      n: steps.length + 1, tool: "extract (unity-extract-all.py)",
      what: `${count("unity-data")} unity-data + ${count("unity-resources")} resources + ${count("unity-asset")} assets (TextAsset XML/CSV/JSON + MonoBehaviour tabular, por campo: table/id/node/field)${extra}`,
      cmd: `lista.txt com esses arquivos -> tools/env/Scripts/python.exe scripts/unity-extract-all.py lista.txt ${ws("u.jsonl")} --types MonoBehaviour,TextAsset --ui-lang ${surfaces?.activeLang || "en"}`,
      resume: `${ws("u.jsonl")}.done`, out: ws("u.jsonl"),
    });
  }
  if (count("unity-level")) {
    steps.push({
      n: steps.length + 1, tool: "extract levels (unity-extract-all.py, SEM filtro de tipo, com --scene-labels)",
      what: `${count("unity-level")} arquivos level* (UI das fases — Gedonia provou que aqui mora options/menu) + rotulos de UILabel serializados na cena (kind=scene-label) + dicas de carregamento gravadas no mesmo slot (kind=loading-tip), todos table=<cena>, id=0x<offset>, field=label`,
      cmd: `lista-levels.txt -> .../unity-extract-all.py lista-levels.txt ${ws("levels.jsonl")} --types "" --scene-labels`,
      resume: `${ws("levels.jsonl")}.done`, out: ws("levels.jsonl"),
    });
  }
  if (count("table") + count("text-file")) {
    steps.push({
      n: steps.length + 1, tool: "extract direto (tabelas/texto fora de assets)",
      what: `${count("table")} tabelas + ${count("text-file")} arquivos de texto (TextAsset dentro de .assets já sai estruturado no passo 1)`,
      cmd: `copiar para ${ws("tables/")} preservando id/campo por linha; traduzir por campo, não o arquivo inteiro`,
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
  // Pareamento primário + pivô: com `<Tabela>.xml` e `<Tabela>_en.xml` extraídos,
  // a tradução parte do ZH (sentido) apoiada no EN (estrutura).
  const parallelGroups = surfaces?.counts?.parallelGroups ?? 0;
  if (parallelGroups) {
    const pairing = detectParallelPairing(surfaces?.tables || [], surfaces?.activeLang || "en");
    steps.push({
      n: steps.length + 1, tool: "traduzir pelo par primário+pivô (automático)",
      what: `${parallelGroups} grupo(s) <Tabela>.xml + <Tabela>_${pairing.pivotLang}.xml extraídos — ${pairing.rule}`,
      cmd: `translate_texts(sourceLang:"${pairing.primaryLang || "zh"}", pivotLang:"${pairing.pivotLang}", pairTables:true${pairing.tables[0] ? `, tableFilter:["${pairing.tables[0].base}"]` : ""})`,
      out: ws("tables/"),
    });
  }
  // Texturas: se a UI é 100% textual e não há textura de menu candidata, marca o
  // OCR em lote como dispensável (evita processar 2.000 texturas sem motivo).
  const candidateTextures = ctx.legacy ? 0 : projectSummary(ctx.slug).texturesOriginal;
  const texture = assessTextUiSurfaces(surfaces, { candidateTextures });
  steps.push({
    n: steps.length + 1, tool: "translate_textures_batch (OCR)",
    what: texture.reason,
    cmd: texture.ocrRecommended
      ? `translate_textures_batch(manifest) — ${candidateTextures} textura(s) candidata(s)`
      : "PULAR: strings de UI vivem em tabela textual; nada a recortar/renderizar",
    skip: !texture.ocrRecommended,
    reason: texture.reason,
  });
  steps.push({
    n: steps.length + 1, tool: "extraction_coverage",
    what: "cruza inventário x JSONLs e lista órfãos (arquivos nunca varridos)",
    cmd: `extraction_coverage(gameDir, [u.jsonl, levels.jsonl, sweep.jsonl])`,
  });
  const textBearing = all.filter((f) => classifyFile(f) !== "other").length;
  if (!ctx.legacy) {
    logEvent(ctx.slug, {
      stage: "01_extract",
      severity: "info",
      code: "I_EXTRACTION_PLAN",
      target: { file: ws("text_surfaces.json") },
      message: `${steps.length} passo(s): ${steps.map((s) => s.tool.split(" ")[0]).join(" -> ")}${texture.ocrRecommended ? "" : " (OCR pulado: UI textual)"}`,
      suggested_action: "Executar os passos na ordem e rodar extraction_coverage antes de traduzir.",
    });
    writeProjectStatus(ctx.slug);
  }
  return {
    ok: true, project: ctx.slug, gameDir, totalFiles: all.length, textBearing,
    bySurface: Object.fromEntries(Object.entries(bySurface).map(([k, v]) => [k, v.length])),
    textSurfaces: surfaces
      ? {
        activeLang: surfaces.activeLang,
        counts: surfaces.counts,
        ui: surfaces.ui,
        tables: (surfaces.tables || []).map((g) => ({ base: g.base, parallel: g.parallel, primary: g.primary?.table || null, pivot: g.pivot?.table || null })),
        generatedAt: surfaces.generatedAt,
      }
      : null,
    pairing: parallelGroups ? detectParallelPairing(surfaces?.tables || [], surfaces?.activeLang || "en") : null,
    texture,
    steps,
    guards: [
      "Ordem: locate -> dados -> levels -> tabelas -> sweep -> coverage. Só traduza com coverage sem órfãos.",
      "clean_map antes de traduzir (identificadores quebram o jogo) + build_glossary antes de translate_texts.",
      "TextAsset/MonoBehaviour tabular: traduza só registros com translatable=true; id/número/campo vazio ficam intactos.",
      "Com par primário+pivô, envie sourceLang do primário e pivotLang='en' (o inglês só apoia a estrutura); pairTables:true pareia os `<Tabela>.xml` extraídos por (id, campo) e faz write-back em 03_translated/tables.",
      "validate_patch audita o 06_build: contagem, CJK residual, estrutura e glifos acentuados da fonte.",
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
  const scannedKeys = new Set();
  const scannedSuffixes = new Set();
  const scannedOriginal = new Set();
  const byLang = {}, bySurface = {};
  let strings = 0;
  const perFile = {};
  const addScanned = (raw) => {
    const key = normPath(raw);
    if (!key) return;
    scannedOriginal.add(key);
    scannedKeys.add(key);
    let absKey = key;
    if (!path.isAbsolute(String(raw))) {
      absKey = normPath(path.resolve(gameDir, String(raw)));
      scannedKeys.add(absKey);
    }
    // Extratores variam entre caminho absoluto, relativo e só o nome: guarda
    // sufixos de caminho para casar sem esconder órfão real.
    const segs = absKey.split("/");
    for (let i = Math.max(0, segs.length - 12); i < segs.length; i++) {
      const suffix = segs.slice(i).join("/");
      if (suffix) scannedSuffixes.add(suffix);
    }
  };
  for (const j of jsonlPaths) {
    if (!j || !fs.existsSync(j)) continue;
    for (const line of fs.readFileSync(j, "utf8").split("\n")) {
      const s = line.trim();
      if (!s) continue;
      try {
        const r = JSON.parse(s);
        strings++;
        if (r.file) {
          addScanned(r.file);
          perFile[L(r.file)] = (perFile[L(r.file)] || 0) + 1;
        }
        if (r.lang) byLang[r.lang] = (byLang[r.lang] || 0) + 1;
      } catch { /* linha parcial de resume: ignora */ }
    }
  }
  const isScanned = (f) => {
    const abs = normPath(path.resolve(f));
    if (scannedKeys.has(abs)) return true;
    const rel = normPath(path.relative(gameDir, f));
    return Boolean(rel) && !rel.startsWith("../") && (scannedKeys.has(rel) || scannedSuffixes.has(rel));
  };
  const textFiles = all.filter(isTextBearingFile);
  const orphanFiles = textFiles.filter((f) => !isScanned(f));
  const orphansTotal = orphanFiles.length;
  const orphans = orphanFiles.slice(0, 100);
  for (const f of scannedOriginal) {
    const s = classifyFile(f);
    bySurface[s] = (bySurface[s] || 0) + 1;
  }
  const scannedTextBearing = textFiles.filter(isScanned).length;
  const textBearing = textFiles.length;
  const result = {
    ok: orphansTotal === 0, project: ctx.slug, gameDir,
    files: all.length, textBearing, scannedTextBearing,
    coverage: textBearing ? `${Math.round((scannedTextBearing / textBearing) * 100)}%` : "n/a",
    strings, stringsByLang: byLang, scannedFilesBySurface: bySurface,
    orphans: orphans.slice(0, 50), orphansTotal, orphansTruncated: orphansTotal > 50,
    ignoredNonText: all.length - textBearing,
    message: orphansTotal
      ? `${orphansTotal} arquivo(s) com potencial de texto NUNCA varridos — rode o sweep neles antes de traduzir.`
      : `Cobertura total: ${scannedTextBearing}/${textBearing} arquivos com ${strings} strings.`,
  };
  if (!ctx.legacy) {
    fs.mkdirSync(ctx.dirs.extracted, { recursive: true });
    fs.writeFileSync(ctx.dirs.coverage, JSON.stringify(result, null, 1), "utf8");
    writeProjectStatus(ctx.slug);
    result.coverageFile = ctx.dirs.coverage;
    logEvent(ctx.slug, {
      stage: "01_extract",
      severity: orphansTotal ? "error" : "info",
      code: orphansTotal ? CODES.EXTRACT_TRUNCATED : "I_COVERAGE_OK",
      target: { file: ctx.dirs.coverage },
      message: orphansTotal
        ? `${orphansTotal} arquivo(s) com texto nunca varrido(s) — extração incompleta.`
        : `Cobertura total: ${scannedTextBearing}/${textBearing} arquivos, ${strings} string(s).`,
      suggested_action: orphansTotal ? "Rodar raw-strings-sweep.py nos órfãos e repetir extraction_coverage." : "",
    });
  }
  return result;
}
