/** P0 — detect_engine: identifica a engine pelos arquivos do jogo. */
import fs from "node:fs";
import path from "node:path";
import { registerProjectForGame } from "./project-manager.js";

function walk(dir, depth, out, cap) {
  if (depth < 0 || out.length >= cap) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries.slice(0, 400)) {
    if (out.length >= cap) break;
    const p = path.join(dir, e.name);
    out.push(p);
    if (e.isDirectory() && depth > 0) walk(p, depth - 1, out, cap);
  }
  return out;
}

function withProject(result, gameDir, projectSlug) {
  const explicit = projectSlug !== undefined && String(projectSlug).trim() !== "";
  if (result.engine === "unknown" && !explicit) {
    return {
      ...result, project: null,
      note: "Engine não identificada: nenhum projeto foi criado (passe projectSlug explícito ou instale um extrator em tools/).",
    };
  }
  const reg = registerProjectForGame(gameDir, { projectSlug, engine: result.engine });
  return reg ? { ...result, project: reg } : result;
}

const normPath = (p) => String(p).replace(/\\/g, "/").toLowerCase();

export function toolDetectEngine(gameDir, projectSlug, opts = {}) {
  if (!gameDir || !fs.existsSync(gameDir)) throw new Error(`Pasta do jogo nao encontrada: ${gameDir}`);
  const depth = Number.isInteger(opts.depth) ? opts.depth : 3;
  const cap = Number(opts.maxFiles) > 0 ? Number(opts.maxFiles) : 3000;
  const raw = walk(gameDir, depth, [], cap);
  const files = raw.map((f) => ({ raw: f, n: normPath(f), base: normPath(f).split("/").pop() || "" }));
  const texts = files.map((f) => f.n);
  const has = (...subs) => files.some((x) => subs.some((s) => x.n.includes(s) || x.base === s));
  const hasExt = (...exts) => files.some((x) => exts.some((e) => x.base.endsWith(e)));
  const hasPath = (re) => files.some((x) => re.test(x.n));
  const matchedFiles = (pred) => files.filter((x) => pred(x.base, x.n))
    .map((x) => path.relative(gameDir, x.raw) || path.basename(x.raw)).slice(0, 5);
  const ev = [];
  let engine = "unknown", confidence = "low", textHints = [], extractor = "", matched = [];
  let unityCoverage = null;

  // Caminhos normalizados para `/`: no Windows o readdir devolve `\`, então
  // padrões como `www/data/system.json` falhavam antes.
  const unrealHit = hasExt(".uasset", ".umap", ".locres")
    || ((has("pakchunk") || hasExt(".pak"))
      && (has("ue4", "unreal") || has("/engine/binaries/") || has("/content/paks/") || has("engine/binaries")));
  const unityHit = has("unityplayer.dll") || has("globalgamemanagers") || has("sharedassets")
    || hasExt(".assets", ".assetbundle")
    || hasPath(/(^|\/)(level\d+|globalgamemanagers(\.assets)?)$/);
  const godotHit = has("project.godot", "data.pck", "godot") || hasExt(".pck");
  const rpgmakerHit = hasPath(/\/www\/data\/system\.json$/) || hasExt(".rpgproject", ".rgssad", ".rgss3a");
  const renpyHit = has("/renpy/") || hasExt(".rpa", ".rpyc");
  const cryengineHit = hasExt(".pak") && has("cryengine", "crysis", "far cry");
  const pakHit = hasExt(".pak");

  if (unrealHit) {
    engine = "unreal"; confidence = "high";
    textHints = [".locres (tabelas)", ".uasset/.umap (TextData)", ".pak (container)"];
    extractor = "tools/unreal — FModel / UnrealPakTool / UnrealLocresEditor (ver tools/README.md)";
    matched = matchedFiles((base) => [".uasset", ".umap", ".locres"].some((e) => base.endsWith(e)) || base.includes("pakchunk"));
  } else if (unityHit) {
    engine = "unity"; confidence = "high";
    textHints = ["TextAsset / MonoBehaviour (I2 LanguageSource)", "sharedassets / AssetBundle"];
    extractor = "tools/unity — AssetRipper / AssetStudioMod / UnityPy";
    matched = matchedFiles((base, n) => base.includes("sharedassets") || base.includes("globalgamemanagers")
      || base.endsWith(".assets") || base.endsWith(".assetbundle") || /(^|\/)(level\d+)$/.test(n));
    ev.push("achados: unityplayer/sharedassets/assets");
    // Licao do Gedonia: superfícies de texto Unity vao alem de MonoBehaviour.
    // Retorna checklist para o agente nao repetir a cobertura parcial.
    const dataDir = files.find((x) => x.base.endsWith("_data"))?.raw || gameDir;
    unityCoverage = {
      note: "Varra TODAS estas superficies (Gedonia provou que filtrar so MonoBehaviour deixa UI em ingles)",
      surfaces: [
        { where: "sharedassets*.assets + globalgamemanagers + resources.assets", types: ["MonoBehaviour", "TextAsset"], why: "dados do jogo + tabelas oficiais (ex: CSV KEY,English,Russian)" },
        { where: "level* (cenas)", types: ["MonoBehaviour"], why: "textos de UI das fases (TextMeshPro)" },
      ],
      dataDir,
      guards: [
        "NUNCA traduza identificadores (ver clean_map): nomes de cena com coordenadas quebram o Streamer",
        "TextAsset 'Localization' em CSV: troque so a coluna do idioma, preservando KEY",
        "Rode smoke_test_game apos instalar: ele detecta 'corrupted', FormatException e Crash no Player.log",
      ],
    };
  } else if (godotHit) {
    engine = "godot"; confidence = "high";
    textHints = [".translation / .csv / .pck"];
    extractor = "tools/godot — GodotPckTool";
    matched = matchedFiles((base) => base === "project.godot" || base === "data.pck" || base.endsWith(".pck"));
  } else if (rpgmakerHit) {
    engine = "rpgmaker"; confidence = "high";
    textHints = ["www/data/*.json (MapXXX.json, System.json)", "RGSSAD/RGSS3A (criptografado)"];
    extractor = "tools/rpgmaker — RPG Maker Decrypter";
    matched = matchedFiles((base, n) => n.endsWith("/www/data/system.json") || [".rpgproject", ".rgssad", ".rgss3a"].some((e) => base.endsWith(e)));
  } else if (renpyHit) {
    engine = "renpy"; confidence = "high";
    textHints = [".rpa (arquivos)", ".rpyc -> .rpy (scripts, dialogue)"];
    extractor = "tools/renpy — unrpa + unrpyc";
    matched = matchedFiles((base, n) => n.includes("/renpy/") || base.endsWith(".rpa") || base.endsWith(".rpyc"));
  } else if (cryengineHit) {
    engine = "cryengine"; confidence = "medium";
    textHints = [".pak (ZIP) + .xml de localizacao"];
    extractor = "tools/cryengine — 7zip/QuickBMS (.pak costuma ser ZIP)";
    matched = matchedFiles((base) => base.endsWith(".pak"));
  } else if (pakHit) {
    engine = "unknown-pak"; confidence = "medium";
    textHints = ["container .pak generico — tentar como ZIP; se falhar, usar bridge REA"];
    extractor = "analyze_unknown_format (REA) — gera evidencias e receita de parsing";
    matched = matchedFiles((base) => base.endsWith(".pak"));
  }
  if (ev.length === 0 && matched.length) ev.push("achados: " + matched.join("; "));
  const result = {
    ok: true, gameDir, engine, confidence, evidence: ev, textHints, extractor, matched,
    scannedFiles: texts.length, truncated: raw.length >= cap,
  };
  if (unityCoverage) result.unityCoverage = unityCoverage;
  return withProject(result, gameDir, projectSlug);
}
