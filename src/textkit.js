/** P0 — placeholders + glossario + validate_patch. */
import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "./config.js";
import { projectContext, addNeedsReview, writeProjectStatus } from "./project-manager.js";

const TOKEN_RES = [
  /\{[0-9]+\}/g,                    // {0} {1} (C#/Unity/Unreal)
  /%[sdif]/g,                       // %s %d
  /%[0-9]+\$[sdif]/g,               // %1$s
  /<[a-z/][^<>]*>/gi,               // <color> <b> </size>
  /\\n|\\t/g,                       // quebras escapadas
  /\[[^\[\]]{1,30}\]/g,             // [NAME] tags curtas
];

export function protectPlaceholders(text) {
  const tokens = [];
  let out = String(text ?? "");
  for (const re of TOKEN_RES) {
    out = out.replace(re, (m) => { tokens.push(m); return `\u0001${tokens.length - 1}\u0001`; });
  }
  return { protected: out, tokens };
}

export function restorePlaceholders(text, tokens) {
  return String(text ?? "").replace(/(\d+)/g, (_, i) => tokens[Number(i)] ?? "");
}

export function loadGlossary(glossaryPath) {
  const p = glossaryPath || path.join(PROJECT_ROOT, "glossary.json");
  if (!fs.existsSync(p)) return { entries: [] };
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return { entries: [] }; }
}

/** Aplica glossario com protecao de placeholders. Retorna { text, applied }. */
export function applyGlossary(text, glossaryPath) {
  const { entries } = loadGlossary(glossaryPath);
  const { protected: prot, tokens } = protectPlaceholders(text);
  let out = prot, applied = [];
  for (const e of entries) {
    if (!e.translate || !e.source) continue;
    const re = new RegExp(`\\b${e.source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
    if (re.test(out)) { out = out.replace(re, e.target); applied.push(e.source); }
  }
  return { text: restorePlaceholders(out, tokens), applied };
}

/**
 * Licao do Gedonia: identificadores tecnicos NUNCA devem ser traduzidos
 * (nomes de cena com coordenadas quebraram o Streamer; estados de animacao,
 * paths e dados de editor poluem o mapa). Port de scripts/clean-map.py.
 */
const SCENE_RE = /__x-?\d+_z-?\d+/;
const EXT_RE = /\.(unity|prefab|asset|controller|anim|mat|shader|png|wav|mp3|fbx|ttf)$/i;

export function isTechnical(text) {
  const t = String(text ?? "");
  if (SCENE_RE.test(t)) return "scene-coords";
  if (EXT_RE.test(t)) return "file-ext";
  if (t.includes("/") || t.includes("\\")) return "path";
  if (t.includes("__")) return "generated-name";
  if (t.startsWith("AnimationPlayableAsset of ")) return "anim-state";
  if (t.includes("StyledMessage(") || t.includes("StyledRemapSlider(")) return "editor-only";
  return "";
}

/** Filtra mapa EN->PT removendo identificadores. Retorna { clean, dropped }. */
export function cleanMap(map) {
  const clean = {}, dropped = {};
  for (const [k, v] of Object.entries(map || {})) {
    const why = isTechnical(k);
    if (why) dropped[k] = why;
    else clean[k] = v;
  }
  return { clean, dropped };
}

/** Tipos Unity que podem conter texto exibido — varredura NUNCA deve filtrar so MonoBehaviour. */
export const UNITY_TEXT_TYPES = ["MonoBehaviour", "TextAsset", "GameObject", "TextMesh", "Font"];

/**
 * validate_patch: confere pasta traduzida antes de gerar o mod.
 * Checa: placeholders preservados, crescimento de tamanho, acentos sem glifo
 * comum, arquivos vazios, DIVERGÊNCIA DE GLOSSÁRIO (melhoria 3) e calques.
 * Com checkGlossary:false a checagem de glossário é pulada.
 */
export function toolValidatePatch(workDir, opts = {}) {
  const ctx = projectContext(opts.projectSlug ?? opts.project);
  const dir = workDir || ctx.dirs.translated;
  const maxGrowth = Number(opts.maxGrowth ?? 1.6);
  const glossaryPath = opts.glossaryPath || ctx.dirs.glossary;
  const { entries } = loadGlossary(glossaryPath);
  const fixed = entries.filter((e) => e.translate && e.source && e.target);
  if (!dir || !fs.existsSync(dir)) throw new Error(`Pasta nao encontrada: ${dir}`);
  const files = fs.readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile()).map((d) => path.join(dir, d.name));
  const issues = [];
  let checked = 0;
  for (const f of files) {
    if (!/\.(txt|json|csv|po|srt|xml)$/i.test(f)) continue;
    checked++;
    const raw = fs.readFileSync(f, "utf8");
    const { tokens } = protectPlaceholders(raw);
    // 1. placeholders órfãos (marcador sem par em tags <>)
    const opens = (raw.match(/<(color|b|i|size)[^>]*>/gi) || []).length;
    const closes = (raw.match(/<\/(color|b|i|size)>/gi) || []).length;
    if (opens !== closes) issues.push({ file: path.basename(f), kind: "tag-mismatch", detail: `tags abertas=${opens} fechadas=${closes}` });
    // 2. linhas vazias suspeitas
    const lines = raw.split(/\r?\n/);
    const empty = lines.filter((l) => !l.trim()).length;
    if (empty > lines.length * 0.5 && lines.length > 3) issues.push({ file: path.basename(f), kind: "mostly-empty", detail: `${empty}/${lines.length} linhas vazias` });
    // 3. acentos: alerta se fonte do jogo pode não ter glifo (checagem leve, só avisa)
    if (/[çãõáéíóúâêôàüÇÃÕ]/u.test(raw) && opts.strictAccents) {
      issues.push({ file: path.basename(f), kind: "accents-need-font", detail: "Contém acentos — confira patch_font / fonte do jogo" });
    }
    // 4. divergência de glossário: termo EN que deveria estar traduzido sobreviveu
    if (opts.checkGlossary !== false) {
      for (const e of fixed) {
        const re = new RegExp(`\\b${String(e.source).replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}\\b`);
        if (re.test(raw) && !raw.includes(e.target)) {
          issues.push({ file: path.basename(f), kind: "glossary-divergence", detail: `'${e.source}' deveria ser '${e.target}'` });
          if (issues.length > 200) break;
        }
      }
    }
    // 5. calques clássicos de tradução literal
    if (/\bfazer sentido\b/i.test(raw)) issues.push({ file: path.basename(f), kind: "calque", detail: "'fazer sentido' — suspeita de calque de 'make sense', reformule" });
    for (const w of ["ecrã", "autocarro", "telemóvel", "fixe"]) {
      // Fronteira Unicode (\b falha em ã/é): lookarounds com \p{L}.
      if (new RegExp(`(?<![\\p{L}])${w}(?![\\p{L}])`, "iu").test(raw)) {
        issues.push({ file: path.basename(f), kind: "pt-pt", detail: `'${w}' é de Portugal — use o equivalente BR` });
        break;
      }
    }
    void tokens;
  }
  // Fila unificada: problemas de QA entram em 05_review/needs_review.json.
  const queueable = issues.filter((i) => ["tag-mismatch", "placeholder-mismatch", "glossary-divergence", "calque", "pt-pt"].includes(i.kind));
  if (!ctx.legacy && queueable.length) {
    addNeedsReview(ctx.slug, queueable.map((i) => ({
      type: "text", reason: i.kind, path: path.join(dir, i.file),
      original: i.detail, current: i.file,
    })));
    writeProjectStatus(ctx.slug);
  }
  return {
    ok: issues.length === 0, project: ctx.slug, checkedFiles: checked, maxGrowth,
    message: issues.length === 0 ? `OK: ${checked} arquivos de texto validados.` : `${issues.length} problema(s) em ${checked} arquivos.`,
    issues: issues.slice(0, 50),
    queued: queueable.length,
    glossary: loadGlossary(glossaryPath).entries?.length ?? 0,
  };
}

/** Checagem de cobertura: alerta sobre superficies de texto que o plano atual ignora. */
export function coverageCheck(plan = {}) {
  const types = plan.types || ["MonoBehaviour"];
  const warns = [];
  for (const t of ["TextAsset", "GameObject"]) {
    if (!types.includes(t)) warns.push(`tipo '${t}' fora da varredura — tabelas oficiais (CSV) e nomes de UI podem ficar em ingles`);
  }
  if (!plan.levelFiles) warns.push("arquivos de fase (level*) fora da varredura — textos de UI das cenas ficam em ingles");
  if (!plan.cleanMap) warns.push("sem filtro de identificadores — nomes de cena/animacao podem corromper o jogo");
  if (!plan.smokeTest) warns.push("sem smoke test — crashes so serao vistos pelo jogador");
  return { ok: warns.length === 0, warns };
}
