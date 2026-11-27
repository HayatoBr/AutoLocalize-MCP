/** P0 — detect_engine: identifica a engine pelos arquivos do jogo. */
import fs from "node:fs";
import path from "node:path";
import { registerProjectForGame } from "./project-manager.js";

const walk = (dir, depth = 3, out = []) => {
  if (depth < 0) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries.slice(0, 400)) {
    const p = path.join(dir, e.name);
    out.push(p);
    if (e.isDirectory() && depth > 0) walk(p, depth - 1, out);
    if (out.length > 3000) break;
  }
  return out;
};

function withProject(result, gameDir, projectSlug) {
  const reg = registerProjectForGame(gameDir, { projectSlug, engine: result.engine });
  return reg ? { ...result, project: reg } : result;
}

export function toolDetectEngine(gameDir, projectSlug) {
  if (!gameDir || !fs.existsSync(gameDir)) throw new Error(`Pasta do jogo nao encontrada: ${gameDir}`);
  const files = walk(gameDir, 3).map((f) => f.toLowerCase());
  const has = (...subs) => files.some((f) => subs.some((s) => f.includes(s)));
  const ev = [];
  let engine = "unknown", confidence = "low", textHints = [], extractor = "";

  if (has(".uasset", ".umap", ".locres") || has("pakchunk", ".pak") && has("ue4", "unreal", "engine\\binaries")) {
    engine = "unreal"; confidence = "high";
    textHints = [".locres (tabelas)", ".uasset/.umap (TextData)", ".pak (container)"];
    extractor = "tools/unreal — FModel / UnrealPakTool / UnrealLocresEditor (ver tools/README.md)";
    ev.push("achados: " + files.filter((f) => [".uasset", ".locres", "pakchunk"].some((s) => f.includes(s))).slice(0, 5).join("; "));
  } else if (has("sharedassets", "level0", "globalgamemanagers", ".assets", ".assetbundle") || has("unityplayer.dll")) {
    engine = "unity"; confidence = "high";
    textHints = ["TextAsset / MonoBehaviour (I2 LanguageSource)", "sharedassets / AssetBundle"];
    extractor = "tools/unity — AssetRipper / AssetStudioMod / UnityPy";
    ev.push("achados: unityplayer/sharedassets/assets");
    // Licao do Gedonia: superfícies de texto Unity vao alem de MonoBehaviour.
    // Retorna checklist para o agente nao repetir a cobertura parcial.
    const dataDir = files.find((f) => f.endsWith("_data")) || gameDir;
    return withProject({
      ok: true, gameDir, engine, confidence, evidence: ev, textHints, extractor,
      unityCoverage: {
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
      },
    }, gameDir, projectSlug);
  } else if (has("project.godot", "data.pck", ".pck", "godot")) {
    engine = "godot"; confidence = "high";
    textHints = [".translation / .csv / .pck"];
    extractor = "tools/godot — GodotPckTool";
  } else if (has("www/data/system.json", "game.rpgproject", ".rgssad", ".rgss3a")) {
    engine = "rpgmaker"; confidence = "high";
    textHints = ["www/data/*.json (MapXXX.json, System.json)", "RGSSAD/RGSS3A (criptografado)"];
    extractor = "tools/rpgmaker — RPG Maker Decrypter";
  } else if (has("renpy", ".rpa", ".rpyc", "scripts.rpa")) {
    engine = "renpy"; confidence = "high";
    textHints = [".rpa (arquivos)", ".rpyc -> .rpy (scripts, dialogue)"];
    extractor = "tools/renpy — unrpa + unrpyc";
  } else if (has(".pak") && has("cryengine", "crysis", "far cry")) {
    engine = "cryengine"; confidence = "medium";
    textHints = [".pak (ZIP) + .xml de localizacao"];
    extractor = "tools/cryengine — 7zip/QuickBMS (.pak costuma ser ZIP)";
  } else if (has(".pak")) {
    engine = "unknown-pak"; confidence = "medium";
    textHints = ["container .pak generico — tentar como ZIP; se falhar, usar bridge REA"];
    extractor = "analyze_unknown_format (REA) — gera evidencias e receita de parsing";
  }
  return withProject({ ok: true, gameDir, engine, confidence, evidence: ev, textHints, extractor }, gameDir, projectSlug);
}
